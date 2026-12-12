# Yeo Inventory

A web-based food inventory management system for small Malaysian restaurants (SMEs). Demo tenant: **Pang Mamak** kopitiam.

**Live site:** https://donldlr815efo.cloudfront.net (AWS, Sydney). It holds the team's demo company, Pang Mamak, and Warung Tan (`YEO-0003`),
a test company made by the test run of 2026-12-12. Register a business owner to start a company of your own.

> **This is a mini project for an assignment, not production software.** Keep solutions simple and tests minimal
> (see [CLAUDE.md](CLAUDE.md)). The cloud setup is deliberately small and cheap.

**New to this project? Begin with [Start here](#start-here-new-maintainer-from-zero).** Most common tasks:
[connect DBeaver to the database](#9-connect-to-the-database-with-dbeaver) ·
[deploy a change](#8-deploying-changes-github-to-server) ·
[see what the server is doing](#10-operating-the-cloud-environment) ·
[run the app on your PC](#4-run-it-locally).

**Feature checklist:** every item is built (December 2026). [FEATURE_GAP_ANALYSIS.md](FEATURE_GAP_ANALYSIS.md) keeps the analysis and
the decisions behind the build, and ends with the [build record](FEATURE_GAP_ANALYSIS.md#build-record-2026-12-10): what was delivered,
the fixes made after it, and what is still open.

**AWS background:** [DEPLOYMENT.md](DEPLOYMENT.md) is the record behind the cloud setup: what was checked, the options that were weighed,
the account's limits, the evidence, and optional hardening. This README is the operating manual and wins if the two differ.

## Contents

0. [Start here: new maintainer, from zero](#start-here-new-maintainer-from-zero)
1. [Read this first](#1-read-this-first-rules-for-ai-agents-and-contributors)
2. [What the app does](#2-what-the-app-does)
3. [Tech stack and repository layout](#3-tech-stack-and-repository-layout)
4. [Run it locally](#4-run-it-locally)
5. [Configuration](#5-configuration)
6. [Database](#6-database)
7. [Cloud environment (AWS)](#7-cloud-environment-aws)
8. [Deploying changes: GitHub to server](#8-deploying-changes-github-to-server)
9. [Connect to the database with DBeaver](#9-connect-to-the-database-with-dbeaver)
10. [Operating the cloud environment](#10-operating-the-cloud-environment)
11. [Troubleshooting](#11-troubleshooting)
12. [Rebuild from scratch and tear down](#12-rebuild-from-scratch-and-tear-down)
13. [Decisions, constraints and gotchas](#13-decisions-constraints-and-gotchas)

---

## Start here (new maintainer, from zero)

Do these once, in order. The commands are for Windows PowerShell (that is what was tested); other systems are covered in
[section 9](#9-connect-to-the-database-with-dbeaver).

**What the tools are.** *Git* keeps the code (GitHub holds the shared copy). *Node.js* runs the app and this project's `npm run …` commands.
The *AWS CLI* is the command-line tool for AWS, the cloud this project runs in. The *Session Manager plugin* lets the AWS CLI open a secure
tunnel to the private database. *DBeaver* is a free tool to look at and edit a database.

**1. Get access (the owner arranges this).**

- **GitHub:** anyone can read the public repository <https://github.com/xiaohuilew1/YeoInventory>. To push changes you must be added as a collaborator.
- **AWS:** the cloud setup lives in the owner's AWS account, region `ap-southeast-2` (Sydney). You need a sign-in to that account from the owner
  (an IAM user or role, or IAM Identity Center), or the owner's own login. The scripts call the AWS actions below, so your access must allow them.
  The list is derived from what the scripts do and has **not been tested with a restricted user**: if something is denied, ask the owner to widen the access.

  | Task | AWS actions the scripts use |
  |---|---|
  | DBeaver tunnel (`npm run db:tunnel`) | `ec2:DescribeInstances`; `ssm:StartSession` (on the server and the document `AWS-StartPortForwardingSessionToRemoteHost`) and `ssm:TerminateSession`; `ssm:GetParameter` on `/yeo/*` (the password is encrypted, so decrypting it may also need `kms:Decrypt`) |
  | Master database user (`-Admin`) | additionally `rds:DescribeDBInstances` and `secretsmanager:GetSecretValue` on the RDS-managed secret |
  | Deploying (`npm run deploy`) | `ec2:DescribeInstances`, `ssm:DescribeInstanceInformation`, `ssm:SendCommand`, `ssm:GetCommandInvocation`, `cloudfront:ListDistributions` |

  For this mini project the owner may simply give a maintainer the same access the owner uses.

**2. Install the tools.** Close and reopen the terminal afterwards, so that the new PATH is picked up. (These installers may ask for administrator approval.)

```powershell
winget install --id Git.Git -e
winget install --id OpenJS.NodeJS.LTS -e
winget install --id Amazon.AWSCLI -e
winget install --id DBeaver.DBeaver.Community -e
git --version ; node --version ; aws --version        # node must be 22 or higher
```

Then install the Session Manager plugin ([section 9](#one-time-install-the-session-manager-plugin)); the tunnel needs it. MySQL is only needed if you also
run the app on your own PC ([section 4](#4-run-it-locally)).

**3. Get the code.**

```powershell
git clone https://github.com/xiaohuilew1/YeoInventory.git
cd YeoInventory
```

**4. Sign in to AWS** and check that it worked.

```powershell
aws configure set region ap-southeast-2
aws login                      # a browser sign-in (use "aws configure sso" instead if the owner set up IAM Identity Center)
aws sts get-caller-identity    # prints the AWS account and your identity: that means you are signed in
```

The sign-in expires after some hours. When a script says the CLI is not logged in, run `aws login` again.

**5. Check that you can reach the server** (this only reads its state): `npm run deploy -- -Status`. A healthy server prints
`service : active` and `health : HTTP 200`. From here: [connect DBeaver](#9-connect-to-the-database-with-dbeaver),
[deploy a change](#8-deploying-changes-github-to-server), or [run the app on your PC](#4-run-it-locally).

---

## 1. Read this first (rules for AI agents and contributors)

1. **The release flow is always: local change → commit → GitHub → server deployment.**
   The server pulls the commit from GitHub; files are never copied from a PC to the server.
   Details in [section 8](#8-deploying-changes-github-to-server). In short: `git push`, then `npm run deploy`.
2. **Ask the owner before you push, deploy or change anything in AWS.** The site is live, the AWS account has limited
   credit (about US$34 per month while everything runs), and some changes cannot be undone.
3. **This repository is public.** Never commit passwords, keys, `.env` files, AWS account IDs or tokens. Secrets live in
   AWS (SSM Parameter Store and Secrets Manager); this README refers to resources by name, never by secret value.
4. **Keep it a mini project.** Choose the simplest thing that works. Do not add test frameworks, CI pipelines, or heavy
   infrastructure. The checks that exist are `npm run typecheck`, `npm run build` and the post-deploy check
   (`deploy/check.mjs`). One quick check of what you changed is enough.
5. Read [CLAUDE.md](CLAUDE.md) before touching the app: it holds the domain rules (roles, wording, validation rules,
   audit trail), the UI rules (desktop 1440 px, light theme, allowed font sizes, "·" as separator) and the build order.
   The `design/` mock-ups it mentions are not part of this repository.
6. The app starts **empty**. Never seed demo data (CLAUDE.md rule); data enters through the UI.
7. The feature checklist (`YEO INVENTORY FEATURE CHECKLIST.txt`, one folder above this repository) is built in full.
   [FEATURE_GAP_ANALYSIS.md](FEATURE_GAP_ANALYSIS.md) keeps the decisions behind it (email, order intake, tables, role access,
   Groq). Ask the owner twice before any `npm run db:reset`.
8. Windows/PowerShell notes for tool shells on the owner's PC: a terminal opened before a tool was installed has a stale
   PATH (the deploy scripts refresh it themselves); set `PYTHONUTF8=1` before calling the AWS CLI (otherwise it crashes
   printing non-ASCII text); pass JSON to the AWS CLI with `file://` instead of inline quotes; keep `.ps1` files ASCII-only
   (Windows PowerShell 5.1 misreads UTF-8 without a BOM); do not pipe a program's binary output into another program
   (`curl.exe … | node`): Windows PowerShell 5.1 re-encodes the bytes, so a file hash comes out wrong, while `curl.exe -o file`
   is safe; PowerShell script execution is disabled on that PC, so run scripts
   with `powershell -ExecutionPolicy Bypass -File ...` (the npm scripts already do).

## 2. What the app does

Multi-tenant by company: registering creates a company and a company code (`YEO-0001`, `YEO-0002`, …). The code enrols a
device (a till or tablet) so general staff can sign in on it.

| Module | What it does |
|---|---|
| Sign in / register | The business owner registers (name, email, password twice, then the company) with a 6-digit passcode sent by email, or with Google. The business owner and administrators sign in with email + password + passcode, or Google. General staff pick their name and enter their PIN on an enrolled device. Forgot password by emailed passcode. 3 wrong passwords lock the business owner for 15 minutes, or set an administrator / general staff account to Locked until the business owner unlocks it. **Without SMTP settings no email is sent and the passcode is shown on screen** (for testing). |
| Dashboard | One per role: stock health, running out, expiring, orders to complete, unavailable dishes; the business owner and administrators also see stock value, purchase orders, deliveries, the sales chart, activity and an insight |
| Ingredients | Categories and storage locations (the company's own lists, also managed from inside the Add ingredient form), register with expiry status, batches, receive a delivery (by hand, or a line of an approved purchase order with Receive now), record wastage per batch with a reason, stock count with a correction, movement history, archive / restore / delete, alerts, audit trail |
| Menu | Menu items with recipes (unit conversion), categories, automatic availability, ingredient breakdown with stock on hand, archive / restore / delete, audit trail. A recipe ingredient that is not in the register yet can be added from the Add menu item popup: the Ingredients page's form opens over it with the typed name, and the new ingredient goes straight into the recipe line |
| Orders | Taken in from the till through the sales feed (`order_intake`, checked every 10 seconds; try `sql/sample_orders.sql` or Orders → Sales feed → Send sample orders). Statuses Processing / Completed / Edited / Voided / Archived. Ingredients are deducted when the order is taken in; edit and void (with a reason) put them back as the rules say. Daily sales record. |
| Suppliers | Low stock with automatic draft purchase orders (one per supplier) whose quantities come from a nightly usage forecast per ingredient (the working and the method show beside each suggestion), manual purchase orders; only an administrator makes, edits and submits them → the business owner approves or rejects → receive per line with expiry dates (once per line, here or from the ingredient's Update stock), cancel with a reason until anything on the order is received, PDF view, supplier directory with archive / restore, audit trail. General staff see the directory only, to look suppliers up |
| Reports | Analytics page (stock value, wastage, usage vs wastage, and a stock movement summary per ingredient: opening, received, used, wasted, count correction and closing, which add up on every row); weekly, monthly and yearly reports filed by the system after each period ends (12:00 AM, in-process timer); date range reports and remarks by the business owner; report list with filters; PDF; Groq trend insight with a template fallback |
| Staff, Profile, Bell | The business owner manages administrators and general staff; every role has a profile; the business owner edits the company and can close the company account; notification bell |

Roles: **Business owner**, **Administrator**, **general staff** (a position such as Cashier or Kitchen; sign in with a 6-digit PIN).
Never use the word "manager".
Every module keeps an audit trail (who did Add / Edit / Delete, newest first; only the business owner and administrators can open it). Every input is validated (format, existence, null,
type, size, limit, range) with the same rules in the browser and the API (`shared/`).
Popups are solid (nothing behind them shows through). A popup opened from inside a popup, such as Manage categories from the
Add ingredient form, opens over it and keeps what was typed; Escape or a click outside closes only the top one.
On the Ingredients, Menu, Orders and Suppliers pages, choices in forms are search boxes that start empty on Add (nothing is
pre-selected), and list filters are search boxes too (empty means no filter); Staff, Profile and Reports keep plain dropdowns. A list that opens inside a popup never resizes or scrolls the popup: it opens under its box, or above it
when there is no room, and only the list itself gets shorter.

## 3. Tech stack and repository layout

TypeScript everywhere. Node.js ≥ 22 (tested on 26), Express 5, MySQL 8 (`mysql2`), React 19 + Vite 8, `zod` 4, `bcryptjs`,
sessions stored in MySQL (`express-session` + `express-mysql-session`). The server runs TypeScript directly with `tsx` (no compile step).

```
client/            React single-page app (client/src/*.tsx, CSS per page); built into client/dist
server/            Express API: index.ts (entry), db.ts, env.ts, roles.ts, auth.ts, mail.ts, google.ts, staff.ts,
                   profile.ts, ingredients.ts, stock.ts, menu.ts, availability.ts, orders.ts, intake.ts (sales feed),
                   sales.ts, suppliers.ts, receive.ts (receiving purchase order lines), drafts.ts, forecast.ts (usage forecast),
                   reports.ts, insight.ts (Groq), dashboard.ts, notify.ts, nightly.ts, common.ts, audit.ts,
                   reset.ts (db:reset), import.ts (db:import)
shared/            Validation rules and constants used by both browser and API (schemas.ts, validate.ts, codes.ts, …)
schema.sql         The whole database (19 tables, see section 6), run on every server start
sql/               sample_orders.sql: a stand-in till that writes one order into the sales feed;
                   fix_nt_link.sql: the one-off notification link fix (section 6)
docs/              Assignment documents: ERD and data dictionary, UI description, diagrams, environment setup, progress report, and the
                   test case template (112 cases run on the live site on 2026-12-12, all passing, with before/after screenshots)
deploy/            Cloud deployment tooling (section 8): deploy.ps1, db-tunnel.ps1, check.mjs, aws/ (server bootstrap + templates)
CLAUDE.md          Project rules for AI agents: scope, domain rules, UI rules
FEATURE_GAP_ANALYSIS.md
                   Feature checklist gap analysis, the decisions behind the build, and the build record (December 2026)
DEPLOYMENT.md      AWS background: investigation, options considered, account limits, evidence, optional hardening (this README is the manual)
.env.example       Every setting the server reads
```

In development Vite (port 5173) serves the pages and proxies `/api` to the API (port 4000). In production one Express process
serves both the built pages (`client/dist`) and `/api` from a single port, so the browser only ever talks to one origin.

## 4. Run it locally

You need Node.js ≥ 22, Git, and a MySQL 8 (or MariaDB/XAMPP) server on `localhost:3306` whose `root` user has no password
(these are the defaults the app uses; no `.env` is needed).

```powershell
npm ci                 # install exactly what package-lock.json says
npm run dev            # API on :4000 + Vite on :5173  ->  open http://localhost:5173
```

| Script | Purpose |
|---|---|
| `npm run dev` | API (`tsx watch`) and Vite together |
| `npm run build` | Build the pages into `client/dist` |
| `npm start` | Run the API once; serves `client/dist` too (what the server does) |
| `npm run typecheck` | TypeScript check (about 1 second) |
| `npm run db:reset` | **Delete** the local database and rebuild it empty from `schema.sql` (refuses when `NODE_ENV=production`) |
| `npm run db:import -- "mysql://user:pass@host:3306/db" file.sql` | Run a `.sql` file statement by statement |
| `npm run deploy` | Deploy to the cloud (section 8) |
| `npm run db:tunnel` | Open a tunnel to the cloud database for DBeaver (section 9) |

**The owner's Windows PC** (installed without admin rights): Node.js in `%LOCALAPPDATA%\Programs\nodejs`; a portable MySQL 8.4 in
`%LOCALAPPDATA%\Programs\MySQL` (start it with `start-mysql.cmd`, stop it with `stop-mysql.cmd`; it is not a Windows service, so
start it again after a reboot); the AWS CLI in `%LOCALAPPDATA%\Programs\Amazon\AWSCLIV2`. `npm.ps1` was renamed so that `npm` resolves
to `npm.cmd` in PowerShell. Restart VS Code after PATH changes.

## 5. Configuration

The server reads `.env` (git-ignored, optional locally) or real environment variables. Empty means default.

| Setting | Meaning | Default / cloud value |
|---|---|---|
| `NODE_ENV` | `production` when hosted: Secure session cookie, `SESSION_SECRET` required, Malaysia time, DB TLS on | empty locally / `production` |
| `PORT` | Port the server listens on | 4000 |
| `TZ` | Time zone of every date and time | PC's own / `Asia/Kuala_Lumpur` |
| `SESSION_SECRET` | Signs the session cookie and reset links | required in production |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` | MySQL connection | `localhost`, 3306, `root`, empty, `yeo_inventory` |
| `DB_SSL` | Encrypted DB connection (`true`/`false`) | on in production, off locally |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google sign-in (off when empty). The OAuth client allows only the live URL and `http://localhost:5173` (`npm run dev`), so locally `npm start` on port 4000 can't use it | set in the cloud since 2026-12-12 |
| `GROQ_API_KEY`, `GROQ_MODEL` | AI trend insight in reports: the server calls Groq's chat completions API (the key never reaches the browser). With no key, or when Groq does not answer, the built-in template insight is used | model default `openai/gpt-oss-20b`; both set in the cloud since 2026-12-10 |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | Emails the 6-digit passcodes (register, sign in, forgot password). With `SMTP_HOST` empty no email is sent and the passcode is shown on screen | port 465; not set in the cloud yet |

In the cloud every setting comes from **SSM Parameter Store** (`/yeo/NAME` → `NAME=value`), refreshed on every deployment (section 10).

## 6. Database

- `schema.sql` is executed on **every** server start with `CREATE … IF NOT EXISTS`: **19 tables**. They are the 15 data-dictionary
  tables, the shared `Category` list (ingredient categories, menu categories and storage locations, each company's own), and three
  technical tables: `order_intake` (the till's sales feed), `notifications` (the bell) and `sessions` (sign-in). 111 CHECK
  constraints, no triggers, procedures or events. Quantities are `DECIMAL(10,3)`, money `DECIMAL(10,2)`.
- **Changing an existing table is not automatic** (`IF NOT EXISTS` skips it). Write a one-off `.sql` file (for example
  `ALTER TABLE … ADD COLUMN …`), keep `schema.sql` in step with it, and apply it:
  locally with `npm run db:import`, in the cloud with `npm run deploy -- -Sql my-change.sql` (section 8).
  The cloud app user has `ALTER`, `CREATE`, `INDEX`, `REFERENCES` and data rights on its own schema, but **no `DROP`**.
  Two exceptions are built into the start-up, `setupDatabase()` in `server/db.ts` (`schema.sql` has both rules for a new database):
  it lower-cases any supplier email written in capitals and adds the `su_email_lower` CHECK to `Supplier` when it is missing (added in
  `f6c7dd0`), and it replaces an old `nt_link` CHECK on `notifications` that refused a link with a `?name=value` part, such as the
  "PO… was approved" alert's `/suppliers?po=…` (added in `b783d19`). `sql/fix_nt_link.sql` does the same for
  `npm run deploy -- -Sql sql/fix_nt_link.sql`, which fixes the database before the new code starts.
- **Rebuilding the cloud database** (a schema change `ALTER` can't express; **deletes every row**, ask the owner first). This was done
  once, on 2026-12-10, for the checklist build:
  1. Snapshot: `aws rds create-db-snapshot --db-instance-identifier yeo-inventory-db --db-snapshot-identifier before-my-rebuild`, and wait
     with `aws rds wait db-snapshot-available --db-snapshot-identifier before-my-rebuild`.
  2. `npm run db:tunnel -- -Admin` (master user), then with any MySQL client on `127.0.0.1:3307`: `DROP DATABASE yeo_inventory;` and
     load `schema.sql` (it creates the database again). The app user's grants survive, because they are granted on the schema name.
  3. Push the matching code and `npm run deploy`.
- **Table-name case.** MySQL on Windows stores table names in lower case. The cloud database was created with
  `lower_case_table_names=1` (a setting that can only be chosen when an RDS instance is created), so it behaves like the local one,
  and a `mysqldump` from this PC loads cleanly. The code itself always uses the exact case from `schema.sql`.
  Never load a Windows dump into a default Linux MySQL.
- The orders table is called `Orders` (`ORDER` is a reserved word), so it needs no back-ticks.
- Dates come back as `YYYY-MM-DD` text and DECIMALs as numbers (pool options in `server/db.ts`).

## 7. Cloud environment (AWS)

```
Browser ──HTTPS──► CloudFront (…cloudfront.net) ──HTTP :4000──► EC2 t4g.micro, Amazon Linux 2023 (systemd service "yeo-inventory")
                                                                  │  MySQL over TLS :3306
                                                                  ▼
                                                  RDS MySQL 8.4.13 db.t4g.micro (private, no public address)
Code:      GitHub main ──(git pull on the server, triggered by "npm run deploy" through SSM Run Command)──► /opt/yeo
Settings:  SSM Parameter Store /yeo/*      Admin access: SSM (no SSH, no key pair)      Region: ap-southeast-2 (Sydney)
```

| Piece | Name / how to find it | Notes |
|---|---|---|
| Site | CloudFront distribution with comment `Yeo Inventory - HTTPS front door for the EC2 app` | HTTP→HTTPS redirect; `/assets/*` cached and compressed; everything else never cached. **Keep that comment: the deploy script finds the URL with it.** |
| Server | EC2 instance with tag `Name=yeo-app` (+ Elastic IP, tag `Project=YeoInventory`) | Code in `/opt/yeo` (owner `yeo`), env file `/etc/yeo-inventory.env`, service `yeo-inventory`, logs `journalctl -u yeo-inventory` and `/var/log/yeo-deploy.log` |
| Database | RDS instance `yeo-inventory-db`, MySQL 8.4.13, `db.t4g.micro`, 20 GB gp3, single-AZ, 1-day backups | Parameter group `yeo-mysql84` (`lower_case_table_names=1`, `time_zone=Asia/Singapore`), subnet group `yeo-db-subnets` |
| DB users | `yeo_app` (the app: data + `CREATE/ALTER/INDEX/REFERENCES` on `yeo_inventory`, no `DROP`), `admin` (RDS master; password in an RDS-managed Secrets Manager secret) | |
| Security groups | `yeo-app-sg` (port 4000 only from the CloudFront network), `yeo-db-sg` (port 3306 only from `yeo-app-sg`) | The database is not reachable from the internet |
| IAM | role `yeo-app-role` + instance profile `yeo-app-profile` | SSM core + read `/yeo/*` |
| Settings | SSM parameters `/yeo/DB_HOST`, `DB_USER`, `DB_NAME`, `DB_PASSWORD` (secure), `SESSION_SECRET` (secure), `GROQ_API_KEY` (secure), `GROQ_MODEL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` (secure); not set yet: `SMTP_*`, `MAIL_FROM` | Every `/yeo/*` parameter becomes an environment variable on deploy |

Constraints of this AWS account (checked with the CLI): an organization policy allows **only ap-southeast-2** and blocks App Runner;
the account is on the AWS **Free plan** (US$100+ credit, ends 2027-06-09, then the account closes unless upgraded), which allows only
`db.t3.micro`/`db.t4g.micro` for RDS and **1-day backups**. Cost while everything runs 24×7 is about US$34 per month.
Why this design, which options were ruled out, and the evidence behind it: [DEPLOYMENT.md](DEPLOYMENT.md).

## 8. Deploying changes: GitHub to server

```
local change  ──►  git commit  ──►  git push (GitHub)  ──►  npm run deploy  (server pulls that commit, builds, restarts)
```

**Prerequisites:** everything in [Start here](#start-here-new-maintainer-from-zero) (Git, Node.js, AWS CLI signed in with `aws login`; the sign-in expires after some hours, run it again when asked). The commit must be on GitHub.

```powershell
git add -A ; git commit -m "describe the change"       # 1. commit
git push origin main                                    # 2. GitHub
npm run deploy                                          # 3. server (about 20-30 seconds)
```

`npm run deploy -- -Push` does steps 2 and 3 together. Arguments go after `--`:

| Command | Effect |
|---|---|
| `npm run deploy` | Deploy the current local commit (it must be on GitHub, otherwise the script stops and tells you to push) |
| `npm run deploy -- -Push` | Push the current branch first when needed, then deploy |
| `npm run deploy -- -DryRun` | Show what would happen; change nothing |
| `npm run deploy -- -Status` | Running commit, service state, health and recent logs of the server |
| `npm run deploy -- -Ref <commit>` | Deploy another commit, branch or tag. **This is also the rollback**: use the previous commit |
| `npm run deploy -- -Sql change.sql` | Run a SQL file (as `yeo_app`) after the build and before the restart; write it to run once |
| `npm run deploy -- -SkipChecks` | Skip the local typecheck |
| `npm run deploy -- -RehearseRollback` | Deploy, pretend the health check failed, and roll back (proves the safety net) |

**What `deploy/deploy.ps1` does** (it finds the server and URL by tag, so there are no IDs to maintain):

1. Checks the AWS login, that the server is reachable through SSM, and that the commit is on GitHub; runs `npm run typecheck`.
2. Sends one script to the server through SSM Run Command (no SSH): `git fetch` → copy the previous settings aside → rebuild
   `/etc/yeo-inventory.env` from SSM `/yeo/*` → `git checkout <commit>` → `npm ci` → `npm run build` → optional SQL →
   `systemctl restart yeo-inventory` → wait until the API answers.
3. **Automatic rollback:** if any step fails, the server returns to the previous commit and the previous settings by itself, and the
   script exits with code 20 (21 if even the rollback failed; then run `-Status`).
4. Runs `deploy/check.mjs` against the public URL: HTTPS redirect, home page, API, Secure session cookie, session round trip
   (it creates no business data).

The site restarts for a few seconds during a deployment.

**Common changes**

- *Code or UI change:* the three commands above.
- *Database change:* put the SQL in a file (`ALTER TABLE …`), update `schema.sql` to match, commit and push, then
  `npm run deploy -- -Sql my-change.sql`. A SQL failure aborts the deployment and rolls the code back (statements already run stay run).
- *New or changed setting* (for example Google sign-in): `aws ssm put-parameter --name /yeo/GOOGLE_CLIENT_ID --value <id> --type String --overwrite`
  (use `--type SecureString` for secrets), then `npm run deploy` (the deployment refreshes the settings and restarts). A new setting
  also belongs in `.env.example` and must be read from `process.env` in `server/`.
- *Roll back:* `npm run deploy -- -Ref <previous commit>` (find it with `git log --oneline`).
- *Infrastructure change* (instance size, new AWS resource): not automated; see section 12 and ask the owner first.
- *Node.js version on the server:* pinned (with its SHA-256) in `deploy/aws/user-data.sh`. Changing it means editing that file and
  rebuilding the instance (section 12), or reinstalling the tarball on the running server by hand.

On Linux or macOS use PowerShell 7: `pwsh deploy/deploy.ps1 -DryRun`.

### Check that the latest commit is live

Read-only; it changes nothing. Compare the newest commit on GitHub with the one the server runs:

```powershell
git fetch origin ; git rev-parse --short origin/main      # the newest commit on GitHub
npm run deploy -- -Status                                  # its "commit :" line is what the server runs: the same hash
```

`-Status` also prints `service : active` and `health : HTTP 200`. Every deployment rebuilds `client/dist` and restarts the service, and one
process serves both the pages and the API, so the same commit means the same code in the browser. CloudFront never caches the page itself
(only the hashed files under `/assets/`), so a new deployment shows on the next page load. `node deploy/check.mjs <site URL>` is the quick health check of the
public address. If GitHub is ahead of the server, see what lies in between: `git diff --stat <server commit> origin/main`. When only documents differ
(`*.md`, `docs/`), there is nothing to deploy.

The database has no version number, so check that it matches `schema.sql` instead. This is what catches a table that was changed in
`schema.sql` without its one-off `ALTER` file, because the start-up only creates what is missing (section 6). Count what `schema.sql` defines,
then ask the database (through `npm run db:tunnel`, section 9) and compare:

```powershell
(Select-String -Path schema.sql -Pattern '^\s*CREATE TABLE').Count ; (Select-String -Path schema.sql -Pattern 'CONSTRAINT\s+\w+\s+CHECK').Count   # 19 and 111 at 153d74a
```

```sql
SELECT COUNT(*) FROM information_schema.TABLES            WHERE TABLE_SCHEMA = 'yeo_inventory' AND TABLE_TYPE = 'BASE TABLE';   -- tables
SELECT COUNT(*) FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = 'yeo_inventory';                             -- CHECK constraints
```

The fuller comparison of 2026-12-11 (columns, indexes and foreign keys too) is in
[DEPLOYMENT.md](DEPLOYMENT.md#check-of-2026-12-11-the-latest-code-is-live).

## 9. Connect to the database with DBeaver

The database is **private**, so DBeaver cannot connect to it directly. Instead, `npm run db:tunnel` opens a tunnel through the app
server (AWS Systems Manager port forwarding). No database port is ever opened to the internet.

**Before you start:** you have done [Start here](#start-here-new-maintainer-from-zero) (tools installed, code cloned, signed in to AWS), and the
server and the database are **running**. If they were paused to save credit, start them first ([section 10](#10-operating-the-cloud-environment)).

### One-time: install the Session Manager plugin

The AWS CLI needs it to open tunnels. Check first: run `session-manager-plugin`. If it prints "The Session Manager plugin was installed successfully.",
skip this step (it is already installed on the owner's PC).

- *Simplest:* `winget install --id Amazon.SessionManagerPlugin -e` (its installer may ask for administrator approval), then reopen the terminal.
- *Without administrator rights* (this is how it was installed on the owner's PC; the commands mirror the steps used there but have not been re-run as one script):

```powershell
$work = Join-Path $env:TEMP 'smp' ; $dest = Join-Path $env:LOCALAPPDATA 'Programs\SessionManagerPlugin'
New-Item -ItemType Directory -Force $work, $dest | Out-Null
# 4 MB. If the download crawls (it did from Malaysia), curl reconnects and resumes by itself
curl.exe -4 -L -C - --retry 300 --retry-all-errors --speed-limit 5000 --speed-time 10 -o "$work\outer.zip" https://s3.amazonaws.com/session-manager-downloads/plugin/latest/windows/SessionManagerPlugin.zip
tar -xf "$work\outer.zip" -C $work ; tar -xf "$work\package.zip" -C $work      # the program ends up in $work\bin (signed by Amazon Web Services)
Copy-Item "$work\bin\session-manager-plugin.exe" $dest -Force
[Environment]::SetEnvironmentVariable('Path', [Environment]::GetEnvironmentVariable('Path', 'User') + ';' + $dest, 'User')
Remove-Item $work -Recurse -Force
```

Close and reopen the terminal, then run `session-manager-plugin` to check.

### Every time

1. **Open the tunnel.** In a terminal in the project folder run `npm run db:tunnel`. It prints the values below, copies the database password to
   your clipboard (it never prints it), and ends with `Port 3307 opened ... Waiting for connections...`. That is normal: it is waiting for DBeaver.
   **Leave this window open.** Ctrl+C closes the tunnel.
2. **Create the connection in DBeaver** (first time only). Start DBeaver, then *Database → New Database Connection*, pick **MySQL** and click *Next*
   (the first time, DBeaver offers to download the MySQL driver: click *Download*). On the **Main** tab enter:

   | Field | Value |
   |---|---|
   | Server Host | `127.0.0.1` |
   | Port | `3307` |
   | Database | `yeo_inventory` |
   | Username | `yeo_app` |
   | Password | paste it (Ctrl+V): the script copied it. It is the `/yeo/DB_PASSWORD` parameter in SSM |

   Click *Test Connection*: it should say "Connected". Then *Finish*. If DBeaver says **"Public Key Retrieval is not allowed"**: *Edit Connection →
   Driver properties* tab → set `allowPublicKeyRetrieval` to `true`. Leave SSL on its default.
3. **Use it.** Next time, start the tunnel again and double-click the saved connection. If the login is refused, run `npm run db:tunnel` again and paste
   the new password (it changes only if someone rotates it).
   - *Look at data:* expand `yeo_inventory → Tables`, double-click a table, open the **Data** tab.
   - *Edit data:* change a cell, then press **Save** (Ctrl+S) to write it. For anything risky switch DBeaver to manual commit (the *Transaction mode* button in the
     toolbar) so you can roll back.
   - *Run SQL:* *SQL Editor → New SQL script*; Ctrl+Enter runs the statement under the cursor.

Notes:

- Table names appear in lower case (`business_owner`, `order`, …); that is how this database is set up (section 6).
- `yeo_app` can read and write all data and alter tables, but cannot `DROP` or `TRUNCATE`. For those use the master user:
  `npm run db:tunnel -- -Admin` (username `admin`; the script copies the master password instead).
- **Edits made in DBeaver bypass the app's validation and its audit trail** (the app writes `Audit_Log` rows; DBeaver does not).
  CHECK constraints and foreign keys still apply. Do not edit the `sessions` table. Keep IDs in their formats (`BO0001`, `I0001`, `O0000001`, …):
  the app creates the next ID as "highest number + 1".
- The tunnel needs the server to be running. A different local port: `npm run db:tunnel -- -Port 3310` (then use 3310 in DBeaver).
- **Before big edits**, take a snapshot you can restore from (a small storage cost; this command has not been tried on this account):
  `aws rds create-db-snapshot --db-instance-identifier yeo-inventory-db --db-snapshot-identifier before-my-edit`.

### If something goes wrong

| What you see | What it means and what to do |
|---|---|
| `The AWS CLI is not logged in` | Run `aws login`, then start the tunnel again. |
| `Expected exactly one running EC2 instance tagged Name=yeo-app` | The server is stopped (paused to save credit). Start it and the database first ([section 10](#10-operating-the-cloud-environment)), wait a minute, retry. |
| `The Session Manager plugin is missing` | Install it (see above), then reopen the terminal. |
| `TargetNotConnected`, or the tunnel closes at once | The server was just started and is not ready yet. Wait a minute and retry. |
| `AccessDenied` from an AWS call | Your AWS access lacks a permission from the table in [Start here](#start-here-new-maintainer-from-zero). Ask the owner. |
| The tunnel says the port is already in use | Another program uses 3307. Use `-Port 3310` and enter 3310 in DBeaver. |
| DBeaver: "Communications link failure" or connection refused | The tunnel is not running (or is on another port). Start `npm run db:tunnel` and keep its window open. |
| DBeaver: "Access denied for user" | Wrong or outdated password. Run `npm run db:tunnel` again and paste the freshly copied one (no spaces around it). |
| DBeaver: "Public Key Retrieval is not allowed" | Set the driver property `allowPublicKeyRetrieval` to `true` (step 2 above). |

### macOS, Linux, or no PowerShell

`npm run db:tunnel` is a Windows PowerShell script. On other systems install PowerShell 7 and run `pwsh deploy/db-tunnel.ps1` (and install the Session Manager
plugin from the AWS documentation). Without PowerShell, these commands do the same thing (equivalent to what the script runs; not tested on macOS/Linux):

```bash
# 1. the tunnel (leave it running)
aws ssm start-session --document-name AWS-StartPortForwardingSessionToRemoteHost \
  --target "$(aws ec2 describe-instances --filters Name=tag:Name,Values=yeo-app Name=instance-state-name,Values=running --query 'Reservations[0].Instances[0].InstanceId' --output text)" \
  --parameters "host=$(aws ssm get-parameter --name /yeo/DB_HOST --query Parameter.Value --output text),portNumber=3306,localPortNumber=3307"
# 2. in another terminal: the password to paste into DBeaver
aws ssm get-parameter --name /yeo/DB_PASSWORD --with-decryption --query Parameter.Value --output text
```

## 10. Operating the cloud environment

- **What is running?** `npm run deploy -- -Status` (its `commit :` line is the commit the server runs; compare it with GitHub as in
  [section 8](#check-that-the-latest-commit-is-live)).
- **Settings and secrets:** SSM Parameter Store `/yeo/*` (read one: `aws ssm get-parameter --name /yeo/DB_USER --with-decryption --query Parameter.Value --output text`).
  Changing a value takes effect on the next `npm run deploy`. Never paste secrets into chat, issues or commits.
- **Run a command on the server** (no SSH): AWS Systems Manager Run Command, document `AWS-RunShellScript`, target the instance tagged `Name=yeo-app`.
- **What was run on the server, and when?** Every deployment and status check is an SSM command (comment `yeo deploy <commit>` or `yeo status`):
  `aws ssm list-commands --max-results 20 --query "Commands[].[RequestedDateTime,Comment,Status,CommandId]" --output text`. Leave out `--instance-id`:
  with it and a small `--max-results` the list came back incomplete on 2026-12-11. How one command ended:
  `aws ssm get-command-invocation --command-id <id> --instance-id <id> --query "[Status,StatusDetails,ResponseCode]"`. The server also keeps its own record in
  `/var/log/yeo-deploy.log` (a `== <time> deploy <commit> (currently <commit>)` line per deployment).
- **Pause to save credit** (the service starts by itself again; RDS restarts by itself after 7 days if left stopped):

```powershell
$IID = aws ec2 describe-instances --filters Name=tag:Name,Values=yeo-app Name=instance-state-name,Values=running --query 'Reservations[0].Instances[0].InstanceId' --output text
aws ec2 stop-instances --instance-ids $IID ; aws rds stop-db-instance --db-instance-identifier yeo-inventory-db
# later:  aws rds start-db-instance --db-instance-identifier yeo-inventory-db  ;  aws ec2 start-instances --instance-ids <id>
```

- **The night's work** (alerts, each ingredient's usage forecast, automatic draft purchase orders, and the weekly, monthly and yearly reports) runs inside
  the server process just after midnight and once at every start, so also after each deployment. A paused server skips that night; the next start
  does the work, and the reports catch up on any period they missed (the last 8 weeks, 12 months and 2 years).
- **Google sign-in** (on since 2026-12-12): it uses an OAuth client (Web application) from Google Cloud Console whose authorised JavaScript
  origins are the site URL and `http://localhost:5173`. To change the client, put its two values into SSM (`/yeo/GOOGLE_CLIENT_ID`,
  `/yeo/GOOGLE_CLIENT_SECRET` as `SecureString`), then `npm run deploy`. While the client's consent screen is in *Testing*, only the Google
  accounts on its test user list can sign in; *Publish app* opens it to every Google account (name and email need no review by Google).
- **Email (passcodes):** put the mail server into SSM: `/yeo/SMTP_HOST` (for Gmail `smtp.gmail.com`), `/yeo/SMTP_PORT` (465),
  `/yeo/SMTP_USER`, `/yeo/SMTP_PASS` (`--type SecureString`; for Gmail an app password), optional `/yeo/MAIL_FROM`, then
  `npm run deploy`. Until then passcodes are shown on screen.
- **Groq key:** replace it with `aws ssm put-parameter --name /yeo/GROQ_API_KEY --value <key> --type SecureString --overwrite`, then
  `npm run deploy`. A report filed while Groq does not answer keeps the template insight.
- **Credit balance:** `aws freetier get-account-plan-state --region us-east-1`.

## 11. Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| Register or sign-in says "Code expired" / the session does not stick | The Secure session cookie was not issued: the server did not see the request as HTTPS. The CloudFront shim must be in place (`/opt/yeo-shim/cf-proto.mjs` + `/etc/systemd/system/yeo-inventory.service.d/cloudfront-proto.conf`). `deploy/check.mjs` tests exactly this. |
| Site returns 502/504 | `npm run deploy -- -Status`. Service down, instance stopped, or database stopped. Start them (section 10). |
| Deploy: "not on GitHub" | Push first (`git push origin main`) or add `-Push`. |
| Deploy: AWS CLI not logged in / access denied | `aws login`, then retry. |
| Deploy: "not reachable through SSM" | The instance is stopped or was just started; wait a minute. |
| Deploy ends with `FAILED (server exit code -1)` and no `[server]` lines, or `-Status` prints nothing | SSM could not start the command on the server: its `StatusDetails` is `AccessDenied` and it has no start time (seen four times on 2026-12-11; cause not found). Nothing ran, so nothing changed. Run `npm run deploy -- -Status`, and deploy again if it still shows the old commit. How to read a command's outcome: section 10. |
| Server log: `ETIMEDOUT`/`ECONNREFUSED` to the database | RDS is stopped (or its security group changed). `aws rds start-db-instance --db-instance-identifier yeo-inventory-db`. |
| `Table '…' doesn't exist` on the cloud database | The database was created without `lower_case_table_names=1`, or a Windows dump was loaded into it (section 6). |
| HTTP 500 right after turning on `require_secure_transport` / `REQUIRE SSL` | The session store ignores the `ssl` setting and connects without TLS. Fix `server/index.ts` first (section 13) or leave TLS enforcement off. |
| `FreeTierRestrictionError` | Free-plan limit (bigger RDS class, more than 1 day of backups). Upgrade: `aws freetier upgrade-account-plan --account-plan-type PAID` (the owner decides). |
| AWS CLI crashes with `'charmap' codec can't encode …` | Set `PYTHONUTF8=1` (the deploy scripts do it for you). |
| `npm`/`.ps1` blocked by execution policy | Use `npm.cmd`, or `powershell -ExecutionPolicy Bypass -File script.ps1`. Do not change the machine policy. |
| DBeaver cannot connect | `npm run db:tunnel` must be running; host `127.0.0.1`, port `3307`; see section 9. |

## 12. Rebuild from scratch and tear down

Only needed if the environment is lost (for example the Free-plan credit ended) or must be moved. **Ask the owner first: this creates billable resources.**
All commands are PowerShell and run from the repository root. Everything is tagged `Project=YeoInventory`. These are the exact steps that built the current environment.

<details>
<summary><b>Build</b> (about 25 minutes, mostly waiting)</summary>

```powershell
# 0. variables and helpers
$env:AWS_DEFAULT_REGION = 'ap-southeast-2' ; $env:PYTHONUTF8 = '1'
$VPC     = aws ec2 describe-vpcs --filters Name=isDefault,Values=true --query 'Vpcs[0].VpcId' --output text
$SUBNETS = (aws ec2 describe-subnets --filters Name=vpc-id,Values=$VPC --query 'Subnets[].SubnetId' --output text) -split '\s+'
$ACCOUNT = aws sts get-caller-identity --query Account --output text
$MYIP    = (curl.exe -s https://checkip.amazonaws.com).Trim()
$PL      = aws ec2 describe-managed-prefix-lists --filters Name=prefix-list-name,Values=com.amazonaws.global.cloudfront.origin-facing --query 'PrefixLists[0].PrefixListId' --output text
function New-Secret([int]$n = 24) { $b = New-Object byte[] $n; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); ([BitConverter]::ToString($b) -replace '-','').ToLower() }
function Put($name, $value, $type = 'SecureString') { aws ssm put-parameter --name "/yeo/$name" --type $type --value $value --tags Key=Project,Value=YeoInventory | Out-Null }

# 1. security groups (the /32 rule is temporary: it is removed in step 8)
$tag = "ResourceType=security-group,Tags=[{Key=Project,Value=YeoInventory}]"
$DB_SG  = aws ec2 create-security-group --group-name yeo-db-sg  --description "Yeo Inventory RDS" --vpc-id $VPC --tag-specifications $tag --query GroupId --output text
$APP_SG = aws ec2 create-security-group --group-name yeo-app-sg --description "Yeo Inventory app" --vpc-id $VPC --tag-specifications $tag --query GroupId --output text
aws ec2 authorize-security-group-ingress --group-id $DB_SG --protocol tcp --port 3306 --source-group $APP_SG
aws ec2 authorize-security-group-ingress --group-id $DB_SG --ip-permissions "IpProtocol=tcp,FromPort=3306,ToPort=3306,IpRanges=[{CidrIp=$MYIP/32,Description=temporary-bootstrap}]"
aws ec2 authorize-security-group-ingress --group-id $APP_SG --ip-permissions "IpProtocol=tcp,FromPort=4000,ToPort=4000,PrefixListIds=[{PrefixListId=$PL,Description=CloudFront-only}]"

# 2. database: groups, then the instance. lower_case_table_names can ONLY be set at creation. Do not use --db-name (wrong collation)
aws rds create-db-subnet-group --db-subnet-group-name yeo-db-subnets --db-subnet-group-description "Yeo Inventory (default VPC)" --subnet-ids $SUBNETS --tags Key=Project,Value=YeoInventory
aws rds create-db-parameter-group --db-parameter-group-name yeo-mysql84 --db-parameter-group-family mysql8.4 --description "Yeo Inventory MySQL 8.4" --tags Key=Project,Value=YeoInventory
aws rds modify-db-parameter-group --db-parameter-group-name yeo-mysql84 --parameters "ParameterName=lower_case_table_names,ParameterValue=1,ApplyMethod=pending-reboot" "ParameterName=time_zone,ParameterValue=Asia/Singapore,ApplyMethod=immediate"
aws rds create-db-instance --db-instance-identifier yeo-inventory-db --engine mysql --engine-version 8.4.13 --db-instance-class db.t4g.micro `
  --allocated-storage 20 --storage-type gp3 --storage-encrypted --master-username admin --manage-master-user-password `
  --db-subnet-group-name yeo-db-subnets --vpc-security-group-ids $DB_SG --db-parameter-group-name yeo-mysql84 `
  --publicly-accessible --no-multi-az --backup-retention-period 1 --preferred-backup-window 18:00-19:00 --preferred-maintenance-window sun:19:00-sun:20:00 `
  --copy-tags-to-snapshot --tags Key=Project,Value=YeoInventory
aws rds wait db-instance-available --db-instance-identifier yeo-inventory-db        # about 9 minutes

# 3. settings in SSM, then create the database and the least-privilege app user (master password stays in Secrets Manager)
$DBHOST = aws rds describe-db-instances --db-instance-identifier yeo-inventory-db --query 'DBInstances[0].Endpoint.Address' --output text
$SECRET = aws rds describe-db-instances --db-instance-identifier yeo-inventory-db --query 'DBInstances[0].MasterUserSecret.SecretArn' --output text
$APP_PW = New-Secret 24
Put DB_HOST $DBHOST String ; Put DB_USER yeo_app String ; Put DB_NAME yeo_inventory String ; Put DB_PASSWORD $APP_PW ; Put SESSION_SECRET (New-Secret 48)
@"
CREATE DATABASE IF NOT EXISTS yeo_inventory CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS 'yeo_app'@'%' IDENTIFIED BY '$APP_PW';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES ON yeo_inventory.* TO 'yeo_app'@'%';
"@ | Set-Content -Encoding ascii "$env:TEMP\yeo-bootstrap.sql"
$m = aws secretsmanager get-secret-value --secret-id $SECRET --query SecretString --output text | ConvertFrom-Json
npm run db:import -- "mysql://$($m.username):$([uri]::EscapeDataString($m.password))@${DBHOST}:3306/" "$env:TEMP\yeo-bootstrap.sql"
Remove-Item "$env:TEMP\yeo-bootstrap.sql"                                           # it contains the app password

# 4. IAM role + instance profile for the server
aws iam create-role --role-name yeo-app-role --assume-role-policy-document file://deploy/aws/trust-ec2.json --tags Key=Project,Value=YeoInventory
aws iam attach-role-policy --role-name yeo-app-role --policy-arn arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore
(Get-Content deploy/aws/app-ssm-policy.json -Raw).Replace('__ACCOUNT_ID__', $ACCOUNT) | Set-Content -Encoding ascii "$env:TEMP\app-ssm-policy.json"
aws iam put-role-policy --role-name yeo-app-role --policy-name read-yeo-settings --policy-document "file://$($env:TEMP -replace '\\','/')/app-ssm-policy.json"
aws iam create-instance-profile --instance-profile-name yeo-app-profile --tags Key=Project,Value=YeoInventory
aws iam add-role-to-instance-profile --instance-profile-name yeo-app-profile --role-name yeo-app-role
Start-Sleep 15                                                                       # IAM needs a moment

# 5. the server: same availability zone as the database; user-data.sh installs Node, clones the repo, builds, starts the service
$AZ     = aws rds describe-db-instances --db-instance-identifier yeo-inventory-db --query 'DBInstances[0].AvailabilityZone' --output text
$SUBNET = aws ec2 describe-subnets --filters Name=vpc-id,Values=$VPC Name=availability-zone,Values=$AZ --query 'Subnets[0].SubnetId' --output text
$AMI    = aws ssm get-parameter --name /aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64 --query Parameter.Value --output text
$IID = aws ec2 run-instances --image-id $AMI --instance-type t4g.micro --subnet-id $SUBNET --security-group-ids $APP_SG --iam-instance-profile Name=yeo-app-profile `
  --user-data file://deploy/aws/user-data.sh --metadata-options "HttpTokens=required,HttpEndpoint=enabled" `
  --block-device-mappings "DeviceName=/dev/xvda,Ebs={VolumeSize=10,VolumeType=gp3,Encrypted=true,DeleteOnTermination=true}" `
  --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=yeo-app},{Key=Project,Value=YeoInventory}]" "ResourceType=volume,Tags=[{Key=Name,Value=yeo-app},{Key=Project,Value=YeoInventory}]" `
  --query 'Instances[0].InstanceId' --output text
aws ec2 wait instance-running --instance-ids $IID
$EIP = aws ec2 allocate-address --domain vpc --tag-specifications "ResourceType=elastic-ip,Tags=[{Key=Name,Value=yeo-app},{Key=Project,Value=YeoInventory}]" --query AllocationId --output text
aws ec2 associate-address --instance-id $IID --allocation-id $EIP
$DNS = aws ec2 describe-instances --instance-ids $IID --query 'Reservations[0].Instances[0].PublicDnsName' --output text
# wait about 5 minutes for the first boot, then:  npm run deploy -- -Status      (service: active, health: HTTP 200)

# 6. CloudFront (free HTTPS). Keep the Comment text: deploy.ps1 finds the site with it
$cf = (Get-Content deploy/aws/cloudfront-config.json -Raw).Replace('__CALLER_REFERENCE__', "yeo-$(Get-Date -Format yyyyMMddHHmmss)").Replace('__EC2_PUBLIC_DNS__', $DNS)
Set-Content -Encoding ascii "$env:TEMP\cf.json" $cf
aws cloudfront create-distribution --distribution-config "file://$($env:TEMP -replace '\\','/')/cf.json" --query 'Distribution.{id:Id,domain:DomainName}' --output json
# wait about 5 minutes until the distribution is deployed, then:  npm run deploy -- -DryRun   (shows the new URL)

# 7. lock the database down (private, no personal IP rule)
aws rds modify-db-instance --db-instance-identifier yeo-inventory-db --no-publicly-accessible --apply-immediately
aws ec2 revoke-security-group-ingress --group-id $DB_SG --ip-permissions "IpProtocol=tcp,FromPort=3306,ToPort=3306,IpRanges=[{CidrIp=$MYIP/32}]"
```

Afterwards, update the live URL at the top of this README. `deploy/aws/user-data.sh` also installs the small Node preload that makes
the Secure session cookie work behind CloudFront (section 13).
</details>

<details>
<summary><b>Temporary direct database access</b> (only if the tunnel in section 9 is not an option)</summary>

```powershell
$DBSG = aws ec2 describe-security-groups --filters Name=group-name,Values=yeo-db-sg --query 'SecurityGroups[0].GroupId' --output text
$MYIP = (curl.exe -s https://checkip.amazonaws.com).Trim()
aws ec2 authorize-security-group-ingress --group-id $DBSG --ip-permissions "IpProtocol=tcp,FromPort=3306,ToPort=3306,IpRanges=[{CidrIp=$MYIP/32,Description=temporary}]"
aws rds modify-db-instance --db-instance-identifier yeo-inventory-db --publicly-accessible --apply-immediately
# connect to the RDS endpoint on port 3306 ... when finished, UNDO both:
aws rds modify-db-instance --db-instance-identifier yeo-inventory-db --no-publicly-accessible --apply-immediately
aws ec2 revoke-security-group-ingress --group-id $DBSG --ip-permissions "IpProtocol=tcp,FromPort=3306,ToPort=3306,IpRanges=[{CidrIp=$MYIP/32}]"
```
</details>

<details>
<summary><b>Tear down</b> (deletes everything, including the database; CloudFront first). The CloudFront disable/delete part below has not been run yet: if it misbehaves, disable and delete the distribution in the AWS console instead.</summary>

```powershell
$env:AWS_DEFAULT_REGION = 'ap-southeast-2' ; $env:PYTHONUTF8 = '1'
$DIST = aws cloudfront list-distributions --query "DistributionList.Items[?Comment=='Yeo Inventory - HTTPS front door for the EC2 app'].Id | [0]" --output text
$cfg  = aws cloudfront get-distribution-config --id $DIST | ConvertFrom-Json
$cfg.DistributionConfig.Enabled = $false
$cfg.DistributionConfig | ConvertTo-Json -Depth 20 | Set-Content -Encoding ascii "$env:TEMP\cf-off.json"
aws cloudfront update-distribution --id $DIST --if-match $cfg.ETag --distribution-config "file://$($env:TEMP -replace '\\','/')/cf-off.json"
aws cloudfront wait distribution-deployed --id $DIST
aws cloudfront delete-distribution --id $DIST --if-match (aws cloudfront get-distribution --id $DIST --query ETag --output text)

$IID = aws ec2 describe-instances --filters Name=tag:Name,Values=yeo-app Name=instance-state-name,Values=running,stopped --query 'Reservations[0].Instances[0].InstanceId' --output text
$EIP = aws ec2 describe-addresses --filters Name=tag:Project,Values=YeoInventory --query 'Addresses[0].AllocationId' --output text
aws ec2 terminate-instances --instance-ids $IID ; aws ec2 wait instance-terminated --instance-ids $IID
aws ec2 release-address --allocation-id $EIP
aws rds delete-db-instance --db-instance-identifier yeo-inventory-db --skip-final-snapshot --delete-automated-backups
aws rds wait db-instance-deleted --db-instance-identifier yeo-inventory-db
aws rds delete-db-parameter-group --db-parameter-group-name yeo-mysql84 ; aws rds delete-db-subnet-group --db-subnet-group-name yeo-db-subnets
foreach ($g in 'yeo-app-sg', 'yeo-db-sg') { aws ec2 delete-security-group --group-id (aws ec2 describe-security-groups --filters Name=group-name,Values=$g --query 'SecurityGroups[0].GroupId' --output text) }
aws iam remove-role-from-instance-profile --instance-profile-name yeo-app-profile --role-name yeo-app-role
aws iam delete-instance-profile --instance-profile-name yeo-app-profile
aws iam delete-role-policy --role-name yeo-app-role --policy-name read-yeo-settings
aws iam detach-role-policy --role-name yeo-app-role --policy-arn arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore
aws iam delete-role --role-name yeo-app-role
aws ssm delete-parameters --names /yeo/DB_HOST /yeo/DB_USER /yeo/DB_NAME /yeo/DB_PASSWORD /yeo/SESSION_SECRET
```
</details>

## 13. Decisions, constraints and gotchas

Each of these was found by testing, and each can bite again:

- **HTTPS and the session cookie.** In production the session cookie is `Secure`, so the server only issues it when it sees the request as HTTPS
  (`trust proxy` + `X-Forwarded-Proto`). An AWS load balancer sends that header; **CloudFront does not** (a custom origin header with that name
  is accepted but never sent; verified with a packet capture). CloudFront does send `CloudFront-Forwarded-Proto`, so the server loads a tiny Node
  preload (`/opt/yeo-shim/cf-proto.mjs`, via a systemd drop-in with `NODE_OPTIONS=--import`) that copies it into `X-Forwarded-Proto`. It is created by
  `deploy/aws/user-data.sh` and lives outside the repository. A 3-line middleware in `server/index.ts` would make it unnecessary.
- **The session store never uses TLS.** `express-mysql-session` copies only host/port/user/password/database into its own connection pool, so `ssl` is
  dropped. Today this works (RDS does not require TLS). It breaks the moment TLS is enforced (`require_secure_transport=1` or `REQUIRE SSL` on the user).
  Fix when needed: in `server/index.ts` import `db` instead of `settings` and use `new SessionStore({ createDatabaseTable: false }, db as any)`
  (tested: all connections then use TLS).
- **Server certificate is not verified.** `server/db.ts` uses `rejectUnauthorized: false` (encrypted but unauthenticated). Hardening option:
  load the RDS CA bundle (`https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem`) and pass it as `ca`.
- **`npm audit`** reports a nested `mysql2@3.10.2` inside `express-mysql-session`. An `overrides` entry for `mysql2` plus regenerating `package-lock.json`
  clears it (tested). Regenerating the lock also upgrades other packages (for example vite 8.4.0 → 8.4.2).
- **Node needs `libatomic` on Amazon Linux 2023** (installed by `user-data.sh`).
- **The in-process midnight job** means exactly one always-on server instance (no Lambda, no scale-to-zero, no second instance).
- **Registration is open** while no SMTP server is set: the passcode is shown on screen, so anyone who can reach the site can register a company.
  Put the `SMTP_*` settings into SSM to send real emails.
- **A Windows dump must not go into a default Linux MySQL** (table-name case, section 6).
- **Groq reasoning models.** `openai/gpt-oss-20b` thinks before it answers, and the thinking counts toward `max_tokens`. With a small budget
  the answer comes back empty and every report quietly gets the template insight. `server/insight.ts` therefore asks gpt-oss models for
  low reasoning effort with the reasoning left out of the reply, and allows 1024 tokens. Check a new `GROQ_MODEL` the same way.
- **Popups are opaque on purpose.** The dimmed layer behind a popup has its own backdrop blur, and in Chromium a blur on a parent stops a
  child's backdrop blur from reaching the page. The original 74 % white glass therefore let headings and buttons show sharply through
  popup text. Dialogs and side panels are now `#f2f3f6` (fields and boxes inside stay lighter); toasts, menus, tooltips and pickers are white.
- **Each page loads only its own stylesheet** (`client/src/main.tsx` inlines one CSS file per page). A class used on a page, or by a shared
  component that page shows (`client/src/ui.tsx`), must be defined in that page's CSS; otherwise it silently falls back to browser
  defaults (the Menu page's small hint text did, until `.micro` was added).
- **Popups over popups** use `Layer` in `client/src/ui.tsx` (a portal on `document.body`, class `overlay sub`). Page-level Escape handlers
  return early while `layerOpen()` is true, so Escape closes only the top layer.
- **Lists inside popups go through `fitList`** (`client/src/fitList.ts`, used by `Combo` and `PhoneInput`). A list that hangs past a
  popup's bottom makes the popup scroll and covers Cancel / Save. The first fix (PH1) made the popup taller while the list was open, and
  the popup jumped in size; since `cf36b87` the popup never changes: the list opens under its box when it fits inside the visible popup
  (16px clear of the border), otherwise above it, and when neither side holds it, it opens on the roomier side and gets shorter.
- **A notification must never undo a business action.** An alert is written in the same transaction as the action, so an alert the
  database refuses rolls the action back: the "PO… was approved" link broke the old `nt_link` CHECK and every approval was undone
  (fixed in `b783d19`). `server/notify.ts` now checks a link against `LINK_RULE` before the insert and falls back to the page part.
- **A stock count is neither a delivery nor wastage.** A count correction is stored as a `Restock` (more was found) or a `Removal` (some was
  missing) with the reason `Count correction`. The reports keep it apart (`adjusted` in `stockPeriod`, `server/reports.ts`) in its own
  *Count correction* column, so opening + received − used − wasted ± count correction = closing on every row, and the wastage figures leave
  it out. Until `aec6250` it had no column, and the rows of any ingredient that had been counted did not add up (test case TC-RPT-02).
- **Avatar initials come from one helper**, `initials` in `client/src/ui.tsx`: first and last initial, so "Pang Chun Sean" is PS. The account
  menu, Profile and Staff once used two different rules and showed different initials for a three-word name (TC-PRF-01): use the helper
  for any new avatar.
- **Free plan**: bigger RDS classes and more than 1 day of backups are refused until the plan is upgraded; the plan (and the account) ends 2027-06-09 unless upgraded.
- **Smart App Control** on the owner's PC once blocked a freshly downloaded unsigned native binary (rolldown) during a lockfile regeneration; it is now off.
