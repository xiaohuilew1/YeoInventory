<#
.SYNOPSIS
  Opens a secure tunnel from this PC to the private RDS database, for DBeaver or any other MySQL client.

.DESCRIPTION
  The database has no public address. This script uses AWS Systems Manager port forwarding through the app server, so
  no database port is opened to the internet. Keep this window open while you work. Press Ctrl+C to close the tunnel.

  Needs: the AWS CLI (logged in: aws login) and the Session Manager plugin (session-manager-plugin.exe on PATH).

  Then connect your client to:
      Host 127.0.0.1   Port 3307 (or -Port)   Database yeo_inventory   User yeo_app
      Password: the script copies it to the clipboard (never printed). It is the /yeo/DB_PASSWORD value in SSM Parameter Store.

.PARAMETER Port
  Local port. Default 3307, so it does not clash with a MySQL on this PC that uses 3306.
.PARAMETER Admin
  Copy the RDS master user's password (user: admin) instead of the app user's. The master user can do everything
  (TRUNCATE, DROP, new users). The app user (yeo_app) is enough for viewing and editing data.

.EXAMPLE
  npm run db:tunnel
  npm run db:tunnel -- -Admin
#>
[CmdletBinding()]
param(
  [int]$Port = 3307,
  [switch]$Admin,
  [string]$InstanceId,
  [string]$Region = 'ap-southeast-2'
)

$ErrorActionPreference = 'Stop'
$env:AWS_DEFAULT_REGION = $Region
$env:PYTHONUTF8 = '1'
if ($env:OS -eq 'Windows_NT') {   # a terminal opened before a tool was installed has a stale PATH
  $env:Path = $env:Path + ';' + [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
}

function Fail([string]$Text) { Write-Host ('ERROR: ' + $Text) -ForegroundColor Red; exit 1 }
function Invoke-Aws {   # runs the AWS CLI, returns its text output, throws a readable error when it fails
  $previous = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
  try { $text = (& aws @args 2>&1 | Out-String).Trim(); $code = $LASTEXITCODE } finally { $ErrorActionPreference = $previous }
  if ($code -ne 0) { throw ('aws ' + (($args | Select-Object -First 2) -join ' ') + ' failed: ' + $text) }
  return $text
}

if (-not (Get-Command aws -ErrorAction SilentlyContinue)) { Fail 'The AWS CLI was not found on PATH.' }
if (-not (Get-Command session-manager-plugin -ErrorAction SilentlyContinue)) {
  Fail ('The Session Manager plugin is missing (session-manager-plugin.exe). Install it from ' +
        'https://s3.amazonaws.com/session-manager-downloads/plugin/latest/windows/SessionManagerPlugin.zip ' +
        '(unzip, then put session-manager-plugin.exe in a folder on PATH). Details: README.md, section "Connect with DBeaver".')
}
try { $null = Invoke-Aws sts get-caller-identity --query Account --output text }
catch { Fail ('The AWS CLI is not logged in. Run:  aws login   and try again.' + [Environment]::NewLine + $_.Exception.Message) }

if (-not $InstanceId) {
  $found = @((Invoke-Aws ec2 describe-instances --filters 'Name=tag:Name,Values=yeo-app' 'Name=instance-state-name,Values=running' --query 'Reservations[].Instances[].InstanceId' --output text) -split '\s+' | Where-Object { $_ })
  if ($found.Count -ne 1) { Fail 'Expected exactly one running EC2 instance tagged Name=yeo-app. The server must be running to open the tunnel.' }
  $InstanceId = $found[0]
}
$dbHost = Invoke-Aws ssm get-parameter --name /yeo/DB_HOST --query Parameter.Value --output text

if ($Admin) {
  $arn = Invoke-Aws rds describe-db-instances --db-instance-identifier yeo-inventory-db --query 'DBInstances[0].MasterUserSecret.SecretArn' --output text
  $secret = (Invoke-Aws secretsmanager get-secret-value --secret-id $arn --query SecretString --output text) | ConvertFrom-Json
  $user = [string]$secret.username; $password = [string]$secret.password
} else {
  $user = Invoke-Aws ssm get-parameter --name /yeo/DB_USER --query Parameter.Value --output text
  $password = Invoke-Aws ssm get-parameter --name /yeo/DB_PASSWORD --with-decryption --query Parameter.Value --output text
}
$copied = $false
if (Get-Command Set-Clipboard -ErrorAction SilentlyContinue) { try { Set-Clipboard -Value $password; $copied = $true } catch { $copied = $false } }

Write-Host ''
Write-Host 'Enter this in DBeaver (New Database Connection -> MySQL):' -ForegroundColor Cyan
Write-Host '  Server Host : 127.0.0.1'
Write-Host ('  Port        : ' + $Port)
Write-Host '  Database    : yeo_inventory'
Write-Host ('  Username    : ' + $user)
Write-Host ('  Password    : ' + $(if ($copied) { '(copied to the clipboard: just paste it)' } else { '(read it with: aws ssm get-parameter --name /yeo/DB_PASSWORD --with-decryption --query Parameter.Value --output text)' }))
Write-Host '  If DBeaver says "Public Key Retrieval is not allowed": Driver properties -> allowPublicKeyRetrieval = true'
Write-Host ''
Write-Host ('Tunnel: 127.0.0.1:' + $Port + '  ->  ' + $InstanceId + '  ->  ' + $dbHost + ':3306') -ForegroundColor Cyan
Write-Host 'Keep this window open while you work. Press Ctrl+C to close the tunnel.' -ForegroundColor Yellow
Write-Host ''
& aws ssm start-session --target $InstanceId --document-name AWS-StartPortForwardingSessionToRemoteHost --parameters ('host=' + $dbHost + ',portNumber=3306,localPortNumber=' + $Port)
