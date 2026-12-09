<#
.SYNOPSIS
  One-shot deployment of Yeo Inventory changes to the AWS server.

.DESCRIPTION
  The standard flow for every change is:

      local change  ->  git commit  ->  GitHub (git push)  ->  server deployment (this script)

  The server never receives files from this PC. It pulls the commit from GitHub, so the commit must be pushed first
  (or let this script push it with -Push).

  What the script does:
    1. checks the AWS login, finds the app server and the public URL by tag (no IDs to maintain)
    2. checks that the commit is on GitHub and runs a quick local typecheck
    3. tells the server (AWS SSM Run Command, no SSH) to: fetch the commit, refresh its settings from SSM Parameter
       Store (/yeo/*), npm ci, npm run build, run an optional SQL file, restart the service and health-check it
    4. rolls the server back to the previous commit by itself if any of that fails
    5. runs deploy/check.mjs against the public https URL

  Needs: AWS CLI (logged in: aws login), Git, Node.js. Run it with:  npm run deploy  (arguments after --)

.PARAMETER Ref
  Commit, branch or tag to deploy. Default: the current local HEAD. Use an older commit to roll back.
.PARAMETER Push
  Push the current branch to GitHub first when the commit is not there yet.
.PARAMETER Sql
  A local .sql file to run on the database, as the app's DB user, before the service restarts. Write it to run once.
.PARAMETER DryRun
  Show what would happen and change nothing.
.PARAMETER Status
  Show the server's running commit, service state and recent logs. Deploys nothing.
.PARAMETER SkipChecks
  Skip the local typecheck.
.PARAMETER RehearseRollback
  Deploy, pretend the health check failed, and roll back. Proves that the safety net works.

.EXAMPLE
  npm run deploy                          # deploy the current commit (must be on GitHub)
  npm run deploy -- -Push                 # push the current branch first, then deploy
  npm run deploy -- -DryRun               # preview
  npm run deploy -- -Ref 1a2b3c4          # deploy, or roll back to, another commit
  npm run deploy -- -Sql migration.sql    # run a SQL file before the restart
  npm run deploy -- -Status               # what is running on the server?
#>
[CmdletBinding()]
param(
  [string]$Ref,
  [switch]$Push,
  [string]$Sql,
  [switch]$DryRun,
  [switch]$Status,
  [switch]$SkipChecks,
  [switch]$RehearseRollback,
  [string]$InstanceId,
  [string]$Region = 'ap-southeast-2'
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$env:AWS_DEFAULT_REGION = $Region
$env:PYTHONUTF8 = '1'   # otherwise the AWS CLI cannot print non-ASCII output (for example build logs) on a Windows console
if ($env:OS -eq 'Windows_NT') {   # a terminal opened before a tool was installed has a stale PATH
  $env:Path = $env:Path + ';' + [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
}

function Say([string]$Text, [string]$Color = 'Gray') { Write-Host $Text -ForegroundColor $Color }
function Fail([string]$Text) { Write-Host ('ERROR: ' + $Text) -ForegroundColor Red; exit 1 }

function Invoke-Aws {   # runs the AWS CLI, returns its text output, throws a readable error when it fails
  $previous = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { $text = (& aws @args 2>&1 | Out-String).Trim(); $code = $LASTEXITCODE } finally { $ErrorActionPreference = $previous }
  if ($code -ne 0) { throw ('aws ' + (($args | Select-Object -First 2) -join ' ') + ' failed: ' + $text) }
  return $text
}

function Invoke-Git {   # runs git inside the project, returns the text output; the exit code stays in $script:GitExit
  $previous = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { $text = (& git -C $Root @args 2>$null | Out-String).Trim(); $script:GitExit = $LASTEXITCODE } finally { $ErrorActionPreference = $previous }
  return $text
}

# ---------------------------------------------------------------------------------------------------------------------
# Scripts that run ON THE SERVER (as root, through SSM Run Command)
# ---------------------------------------------------------------------------------------------------------------------

$RemoteStatus = @'
APP=/opt/yeo
echo "service : $(systemctl is-active yeo-inventory 2>&1)"
echo "commit  : $(sudo -u yeo git -C $APP log -1 --format='%h %ad %s' --date=short 2>&1 | cut -c1-100)"
echo "health  : HTTP $(curl -s -m 5 -o /dev/null -w '%{http_code}' http://localhost:4000/api/auth/google/config)"
echo "uptime  : $(uptime -p)"
echo "--- service log (last 12 lines) ---"
journalctl -u yeo-inventory -n 12 --no-pager 2>&1 | cut -c1-180
echo "--- deploy log (last 8 lines) ---"
tail -n 8 /var/log/yeo-deploy.log 2>/dev/null | cut -c1-180
exit 0
'@

$RemoteDeploy = @'
set -uo pipefail
REF='__REF__'
SIMULATE_FAIL='__SIMULATE__'
SQL_B64='__SQLB64__'
APP=/opt/yeo
LOG=/var/log/yeo-deploy.log
REGION=ap-southeast-2

run_as_yeo() { sudo -u yeo env HOME=/home/yeo PATH=/usr/local/bin:/usr/bin:/bin "$@"; }
val() { grep -m1 "^$1=" /etc/yeo-inventory.env | cut -d= -f2-; }

cd "$APP" || { echo "ERROR: $APP not found (is this the app server?)"; exit 2; }
PREV=$(run_as_yeo git rev-parse HEAD) || { echo "ERROR: $APP is not a git checkout"; exit 2; }
echo "== $(date -u +%FT%TZ) deploy ${REF:0:7} (currently ${PREV:0:7})" >> "$LOG"

# up to ~36 seconds for the service to answer
healthy() {
  local i
  for i in 1 2 3 4 5 6 7 8 9 10 11 12; do
    curl -fsS -m 5 http://localhost:4000/api/auth/google/config > /dev/null 2>&1 && return 0
    sleep 3
  done
  return 1
}

# settings: every /yeo/NAME in SSM Parameter Store becomes NAME=value in the root-only env file that systemd reads
refresh_env() {
  local tmp=/etc/yeo-inventory.env.new k
  {
    echo "NODE_ENV=production"; echo "PORT=4000"; echo "TZ=Asia/Kuala_Lumpur"; echo "DB_PORT=3306"; echo "DB_SSL=true"
    aws ssm get-parameters-by-path --path /yeo --with-decryption --region "$REGION" \
      --query 'Parameters[].[Name,Value]' --output text | awk -F'\t' '{ n = $1; sub("^/yeo/", "", n); print n "=" $2 }'
  } > "$tmp" 2>> "$LOG" || return 1
  for k in DB_HOST DB_USER DB_NAME DB_PASSWORD SESSION_SECRET; do
    grep -q "^${k}=" "$tmp" || { echo "settings check failed: ${k} is missing under /yeo in SSM Parameter Store"; rm -f "$tmp"; return 1; }
  done
  chmod 600 "$tmp" && mv "$tmp" /etc/yeo-inventory.env
}

# optional migration, run with the app's own DB user through the project's db:import tool
run_sql() {
  [ -n "$SQL_B64" ] || return 0
  local f=/tmp/yeo-migration.sql rc
  echo "$SQL_B64" | base64 -d > "$f" || return 1
  chmod 644 "$f"
  run_as_yeo npm run db:import -- "mysql://$(val DB_USER):$(val DB_PASSWORD)@$(val DB_HOST):3306/$(val DB_NAME)" "$f" >> "$LOG" 2>&1
  rc=$?
  rm -f "$f"
  return $rc
}

# check out a commit, build it, (optionally migrate,) restart and wait until the service answers
deploy_ref() {
  run_as_yeo git checkout --detach -f "$1" >> "$LOG" 2>&1 || return 1
  { run_as_yeo npm ci --no-fund --no-audit && run_as_yeo npm run build; } >> "$LOG" 2>&1 || return 1
  if [ "$2" = "1" ]; then run_sql || return 1; fi
  systemctl restart yeo-inventory >> "$LOG" 2>&1 || return 1
  healthy
}

run_as_yeo git fetch --tags --prune origin >> "$LOG" 2>&1 || { echo "ERROR: git fetch from GitHub failed (see $LOG)"; exit 3; }
run_as_yeo git cat-file -e "${REF}^{commit}" 2>/dev/null || { echo "ERROR: commit ${REF:0:7} is not on GitHub (push it first)"; exit 4; }
cp -p /etc/yeo-inventory.env /etc/yeo-inventory.env.prev
refresh_env || { echo "ERROR: could not refresh the settings from SSM Parameter Store"; exit 5; }

if deploy_ref "$REF" 1; then
  if [ "$SIMULATE_FAIL" != "1" ]; then
    echo "DEPLOYED ${REF:0:7} (previous ${PREV:0:7})"
    exit 0
  fi
  echo "(rehearsal: the new version is healthy, but we pretend it is not)"
fi

echo "DEPLOY FAILED: rolling back to ${PREV:0:7}. Last log lines:"
tail -n 20 "$LOG" | cut -c1-200
cp -p /etc/yeo-inventory.env.prev /etc/yeo-inventory.env
if deploy_ref "$PREV" 0; then
  echo "ROLLED BACK to ${PREV:0:7}: the site is healthy on the previous version"
  exit 20
fi
echo "ROLLBACK FAILED: the service is not healthy. Run:  npm run deploy -- -Status"
exit 21
'@

function Invoke-OnServer([string]$Script, [string]$Comment) {   # runs a bash script on the server through SSM and waits for it
  $body = @{ commands = @($Script -split '\r?\n'); executionTimeout = @('900') } | ConvertTo-Json -Compress
  $file = Join-Path ([IO.Path]::GetTempPath()) ('yeo-ssm-' + [Guid]::NewGuid().ToString('N') + '.json')
  [IO.File]::WriteAllText($file, $body, (New-Object System.Text.UTF8Encoding($false)))
  try {
    $id = Invoke-Aws ssm send-command --document-name AWS-RunShellScript --instance-ids $InstanceId --comment $Comment --parameters ('file://' + ($file -replace '\\', '/')) --query 'Command.CommandId' --output text
  } finally { Remove-Item $file -ErrorAction SilentlyContinue }
  $deadline = (Get-Date).AddMinutes(16)
  while ($true) {
    Start-Sleep -Seconds 3
    try { $state = Invoke-Aws ssm get-command-invocation --command-id $id --instance-id $InstanceId --query 'Status' --output text } catch { $state = 'Pending' }   # not visible for a moment right after sending
    if ($state -in 'Success', 'Failed', 'Cancelled', 'TimedOut', 'Cancelling') { break }
    if ((Get-Date) -gt $deadline) { Fail ('Timed out waiting for the server (SSM command ' + $id + ').') }
  }
  $r = Invoke-Aws ssm get-command-invocation --command-id $id --instance-id $InstanceId --query '{code:ResponseCode,out:StandardOutputContent,err:StandardErrorContent}' --output json | ConvertFrom-Json
  return [pscustomobject]@{ State = $state; Code = [int]$r.code; Out = [string]$r.out; Err = [string]$r.err }
}

# ---------------------------------------------------------------------------------------------------------------------
# 1. tools, AWS login, server and public URL
# ---------------------------------------------------------------------------------------------------------------------

foreach ($tool in 'aws', 'git', 'node') {
  if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { Fail ("'" + $tool + "' was not found on PATH. Install it and reopen the terminal.") }
}
try { $null = Invoke-Aws sts get-caller-identity --query Account --output text }
catch { Fail ('The AWS CLI is not logged in. Run:  aws login   and try again.' + [Environment]::NewLine + $_.Exception.Message) }

if (-not $InstanceId) {
  $found = @((Invoke-Aws ec2 describe-instances --filters 'Name=tag:Name,Values=yeo-app' 'Name=instance-state-name,Values=running' --query 'Reservations[].Instances[].InstanceId' --output text) -split '\s+' | Where-Object { $_ })
  if ($found.Count -eq 0) { Fail 'No running EC2 instance is tagged Name=yeo-app. If it is stopped, start it first: aws ec2 start-instances --instance-ids <id>  (and the database: aws rds start-db-instance --db-instance-identifier yeo-inventory-db)' }
  if ($found.Count -gt 1) { Fail ('More than one running instance is tagged Name=yeo-app (' + ($found -join ', ') + '). Pass -InstanceId.') }
  $InstanceId = $found[0]
}
$ping = Invoke-Aws ssm describe-instance-information --filters ('Key=InstanceIds,Values=' + $InstanceId) --query 'InstanceInformationList[0].PingStatus' --output text
if ($ping -ne 'Online') { Fail ('The server ' + $InstanceId + ' is not reachable through SSM (status: ' + $ping + '). If it was just started, wait a minute and retry.') }

$cfHost = Invoke-Aws cloudfront list-distributions --query "DistributionList.Items[?Comment=='Yeo Inventory - HTTPS front door for the EC2 app'].DomainName | [0]" --output text
$Url = if ($cfHost -and $cfHost -ne 'None') { 'https://' + $cfHost } else { '' }

if ($Status) {
  Say ('Server ' + $InstanceId + '   site ' + $Url) 'Cyan'
  $s = Invoke-OnServer $RemoteStatus 'yeo status'
  Write-Host $s.Out
  if ($s.Err.Trim()) { Say $s.Err 'Yellow' }
  exit 0
}

# ---------------------------------------------------------------------------------------------------------------------
# 2. what to deploy: it must be on GitHub, because the server pulls from there
# ---------------------------------------------------------------------------------------------------------------------

if (-not $Ref) { $Ref = 'HEAD' }
$sha = Invoke-Git rev-parse --verify --quiet ($Ref + '^{commit}')
$onGitHubOnly = $false
if ($script:GitExit -ne 0 -or $sha -notmatch '^[0-9a-f]{40}$') {   # maybe a branch or tag that exists only on GitHub
  $sha = (((Invoke-Git ls-remote origin $Ref) -split '\s+') | Select-Object -First 1)
  if ($sha -notmatch '^[0-9a-f]{40}$') { Fail ("Cannot find '" + $Ref + "' locally or on GitHub.") }
  $onGitHubOnly = $true
}
$short = $sha.Substring(0, 7)

if (-not $onGitHubOnly) {
  $null = Invoke-Git fetch origin --quiet
  $onRemote = Invoke-Git branch -r --contains $sha
  if (-not $onRemote -and $Push) {
    Say 'The commit is not on GitHub yet: pushing the current branch (-Push)...' 'Yellow'
    & git -C $Root push origin HEAD
    if ($LASTEXITCODE -ne 0) { Fail 'git push failed. Push it yourself (git push origin <branch>) and run this again.' }
    $null = Invoke-Git fetch origin --quiet
    $onRemote = Invoke-Git branch -r --contains $sha
  }
  if (-not $onRemote) { Fail ('Commit ' + $short + ' is not on GitHub yet, and the server pulls from GitHub. Push it first (git push origin <branch>) or add -Push.') }
}

$dirty = @((Invoke-Git status --porcelain) -split '\r?\n' | Where-Object { $_.Trim() })
if ($dirty.Count -gt 0) { Say ('Note: ' + $dirty.Count + ' uncommitted or untracked file(s) are NOT part of this deployment (only the commit is).') 'Yellow' }

if (-not $SkipChecks -and (Test-Path (Join-Path $Root 'node_modules'))) {
  Say 'Local typecheck...'
  $previous = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  Push-Location $Root
  try { $npm = if (Get-Command npm.cmd -ErrorAction SilentlyContinue) { 'npm.cmd' } else { 'npm' }; & $npm run typecheck --silent *> $null; $tc = $LASTEXITCODE }
  finally { Pop-Location; $ErrorActionPreference = $previous }
  if ($tc -ne 0) { Fail 'Typecheck failed (run: npm run typecheck). Fix the errors, or skip this check with -SkipChecks.' }
}

$sqlB64 = ''
if ($Sql) {
  if (-not (Test-Path -LiteralPath $Sql)) { Fail ('SQL file not found: ' + $Sql) }
  $bytes = [IO.File]::ReadAllBytes((Resolve-Path -LiteralPath $Sql).Path)
  if ($bytes.Length -gt 60000) { Fail 'The SQL file is larger than 60 KB. Split it into smaller files.' }
  $sqlB64 = [Convert]::ToBase64String($bytes)
}

Say ''
Say ('Server    : ' + $InstanceId + ' (tag Name=yeo-app)') 'Cyan'
Say ('Site      : ' + $(if ($Url) { $Url } else { '(CloudFront URL not found)' })) 'Cyan'
Say ('Deploying : ' + $short + '  ' + (Invoke-Git log -1 '--format=%s' $sha)) 'Cyan'
Say ('Database  : ' + $(if ($Sql) { 'run ' + $Sql + ' first' } else { 'no SQL to run' })) 'Cyan'
if ($DryRun) { Say 'Dry run: nothing was changed.' 'Yellow'; exit 0 }

# ---------------------------------------------------------------------------------------------------------------------
# 3. deploy
# ---------------------------------------------------------------------------------------------------------------------

$simulate = if ($RehearseRollback) { '1' } else { '0' }
$remote = $RemoteDeploy.Replace('__REF__', $sha).Replace('__SIMULATE__', $simulate).Replace('__SQLB64__', $sqlB64)
Say ''
Say 'Deploying on the server (about a minute; the site restarts for a few seconds)...' 'Cyan'
$started = Get-Date
$result = Invoke-OnServer $remote ('yeo deploy ' + $short)
foreach ($line in ($result.Out -split '\r?\n')) { if ($line.Trim()) { Say ('  [server] ' + $line) } }
$noise = '^failed to run commands: exit status \d+'   # SSM's own wording for any non-zero exit code of the script
$serverErr = @($result.Err -split '\r?\n' | Where-Object { $_.Trim() -and $_ -notmatch $noise }) -join ' '
if ($serverErr) { Say ('  [server stderr] ' + $serverErr) 'Yellow' }

if ($result.Code -eq 20 -and $RehearseRollback) { Say 'Rehearsal OK: the server rolled back by itself and is healthy.' 'Green' }
elseif ($result.Code -eq 20) { Say ('FAILED, but the server rolled back and still runs the previous version. See the lines above, or:  npm run deploy -- -Status') 'Red'; exit 20 }
elseif ($result.Code -eq 21) { Say 'FAILED and the rollback failed too: the site is probably down. Run:  npm run deploy -- -Status' 'Red'; exit 21 }
elseif ($result.Code -ne 0) { Say ('FAILED (server exit code ' + $result.Code + ').') 'Red'; exit 1 }

# ---------------------------------------------------------------------------------------------------------------------
# 4. check the public site
# ---------------------------------------------------------------------------------------------------------------------

if ($Url) {
  Say ''
  Say ('Checking ' + $Url + ' ...') 'Cyan'
  & node (Join-Path $PSScriptRoot 'check.mjs') $Url
  if ($LASTEXITCODE -ne 0) { Fail 'The server reports success, but the public check failed. See above, or run:  npm run deploy -- -Status' }
} else {
  Say 'CloudFront URL not found: skipped the public check.' 'Yellow'
}
Say ''
Say ('Done in ' + [int]((Get-Date) - $started).TotalSeconds + ' s. ' + $short + ' is live' + $(if ($Url) { ' at ' + $Url } else { '' }) + '.') 'Green'
