# Yeo Inventory: AWS deployment background (investigation, decisions, evidence)

Prepared 2026-12-09 while the first AWS deployment was made; added to the repository on 2026-12-10; the deployment record was brought up to date on 2026-12-12.

> **What this is.** The reasoning behind the AWS setup: what was checked, which options were weighed, what the AWS account allows,
> what testing turned up, and which hardening steps are still optional. It is a record, not the operating manual.
> **[README.md](README.md) is the operating manual** (deploy, DBeaver, rebuild, tear down) and wins wherever the two differ.
> This repository is public, so resources are named by name or tag here, never by ID, IP address or account number.

The investigation (sections 1 to 8) used only read-only calls, EC2 `--dry-run`s and authorization probes. After the owner approved the
proposal, the stack was deployed: see the deployment record right below.

Legend: ✅ verified against the AWS account or the owner's PC · 🧪 rehearsed locally with the same commands · ⚠️ drafted from AWS docs and
validated offline, because it cannot be tested without creating billable resources (these steps were run for real during the deployment).

Related files in this repository: `deploy/aws/user-data.sh` (EC2 bootstrap), `deploy/aws/trust-ec2.json`, `deploy/aws/app-ssm-policy.json` and
`deploy/aws/cloudfront-config.json` (templates), `deploy/deploy.ps1` (one-shot deployment), `deploy/db-tunnel.ps1` (DBeaver tunnel),
`deploy/check.mjs` (post-deployment check).

## Deployment record (2026-12-09, region ap-southeast-2)

Live URL: **https://donldlr815efo.cloudfront.net**. It holds the team's demo company, Pang Mamak, and a test company, Warung Tan, made by
the test run of 2026-12-12. Google sign-in is on
since 2026-12-12 (see that day in the record below). [README section 7](README.md#7-cloud-environment-aws) says how to find each resource.

| What | Name or tag |
|---|---|
| RDS MySQL 8.4.13, `db.t4g.micro`, 20 GB gp3, single-AZ, **private**, 1-day backups, no deletion protection | `yeo-inventory-db` |
| Parameter group (`lower_case_table_names=1`, `time_zone=Asia/Singapore`) / subnet group | `yeo-mysql84` / `yeo-db-subnets` |
| EC2 `t4g.micro` (Amazon Linux 2023 arm64, systemd service `yeo-inventory`, first built from commit `fea1a91`) + Elastic IP | tag `Name=yeo-app` |
| Security groups | `yeo-db-sg` (port 3306 only from the app group), `yeo-app-sg` (port 4000 only from CloudFront) |
| CloudFront distribution (HTTPS front door) | comment `Yeo Inventory - HTTPS front door for the EC2 app` |
| IAM role / instance profile | `yeo-app-role` / `yeo-app-profile` |
| Settings | SSM Parameter Store `/yeo/*` (DB_HOST, DB_USER, DB_NAME, DB_PASSWORD, SESSION_SECRET; GROQ_API_KEY and GROQ_MODEL since 2026-12-10); master password in the RDS-managed Secrets Manager secret |

The plan in section 7 was executed on 2026-12-09 and worked, with three differences: no deletion protection (easy teardown), `libatomic`
had to be added for Node (gotcha 8), and CloudFront does not send `X-Forwarded-Proto`, so a small Node preload does (gotcha 2; the custom
header in the deployed distribution is harmless but inert and was removed from `cloudfront-config.json`). Light checks over the real URL:
HTTP→HTTPS redirect, page, Brotli-compressed asset, API, and a session-cookie round trip. Cost ≈ US$34/month while running.

Afterwards the tooling in `deploy/` was exercised against the live environment: `npm run deploy` (dry run, two real deployments, one of them
with a SQL file, `-Status`, and the rollback rehearsed twice) and `npm run db:tunnel` (an SSM port-forward to the private database, tested as
`yeo_app` and as the master user). See [README section 8](README.md#8-deploying-changes-github-to-server) and
[section 9](README.md#9-connect-to-the-database-with-dbeaver). Pausing the environment to save credit is in
[section 10](README.md#10-operating-the-cloud-environment); tearing it down is in
[section 12](README.md#12-rebuild-from-scratch-and-tear-down).

**2026-12-10: the feature checklist build.** The new schema could not be reached with `ALTER`, so the cloud database was rebuilt
(steps in [README section 6](README.md#6-database)). First an RDS snapshot, `before-checklist-2026-12-10`, and a dump kept outside the
repository; the database held no business data, only 9 sign-in sessions. Then, through `npm run db:tunnel -- -Admin`, `DROP DATABASE` and
`schema.sql` as the master user, because the app user `yeo_app` has no `DROP` (its grants on the schema name survived). `GROQ_API_KEY`
(SecureString) and `GROQ_MODEL` were added to SSM, and `main` was pushed and deployed with `npm run deploy`: commit `49c4545` replaced
`fea1a91`, which the server had run since it was built. `deploy/check.mjs` was updated for the new sign-up form. The end-to-end smoke test
then passed against the live site, and the database was rebuilt empty again so the site starts clean. The fixes made later that day were
deployed the same way (`c6fa13b`, `c052179`, `2b0a111` and, at 02:57, `d48458f`; list in
[FEATURE_GAP_ANALYSIS.md](FEATURE_GAP_ANALYSIS.md#after-the-build-2026-12-10)).

**2026-12-11: the evening's changes went live.** The 49 commits after `d48458f` (43 change the app, 6 are documents; list in
[FEATURE_GAP_ANALYSIS.md](FEATURE_GAP_ANALYSIS.md#after-the-build-second-round-2026-12-10-evening-to-2026-12-11)) were deployed together with
`npm run deploy` at 08:27 Malaysia time: `153d74a` replaced `d48458f` (11 seconds on the server; `npm ci` installed the new `arima` package).
No SQL file was needed: when the service started, `setupDatabase()` lower-cased the supplier emails and added the new `su_email_lower` CHECK to
the existing `Supplier` table by itself ([README section 6](README.md#6-database)). The server's own record of deployments,
`/var/log/yeo-deploy.log`, shows the same sequence: `49c4545`, `c6fa13b`, `c052179`, `2b0a111` and `d48458f` on 2026-12-10, then `153d74a`
(Malaysia time; the log itself is in UTC).

**2026-12-11, later: the bug fixes went live** (list in [FEATURE_GAP_ANALYSIS.md](FEATURE_GAP_ANALYSIS.md#bug-fixes-2026-12-11)), in three
deployments with `npm run deploy`, each followed by the 5 public checks, which all passed:

| Deployed | Replaced | What |
| --- | --- | --- |
| `2a97683` | `153d74a` | The "Discard your changes?" and Manage categories popup fix (X1) on its own: its three commits were cherry-picked onto `main` as `b9aef40`, `aee24d2` and `2a97683` |
| `203ec6f` | `2a97683` | The rest of the bug list (N1 to AI1), merged with `main`. Deployed with `-Sql sql/fix_nt_link.sql`, and both `ALTER` statements ran on the RDS database. The service log from before this deployment showed the N1 error on the live site ("Check constraint 'nt_link' is violated"): a purchase order approval had been undone, so that order has to be approved again |
| `cf36b87` | `203ec6f` | Lists inside popups no longer resize the popup. About 19:26 Malaysia time, no SQL file, 16 seconds on the server; the live bundle (`index-UheMNcQY.js`) serves the new `fitList` |

**2026-12-12: the date picker fix, then Google sign-in.** In the morning `362dbf2` replaced `cf36b87`: a date box's calendar closes once
the date is typed, so it no longer covers Save and the red messages (no SQL file; the 5 public checks passed).

Later that day Google sign-in was switched on, with no code change. The OAuth client (type Web application) was made in Google Cloud
Console; its authorised JavaScript origins are the live URL and `http://localhost:5173` (`npm run dev`). Before it was used, the client was
checked against Google with no browser: its ID and secret are a valid pair (a made-up code is refused as `invalid_grant`, a wrong secret as
`invalid_client`), and Google's sign-in accepts both origins and refuses others. The two values went into SSM as `/yeo/GOOGLE_CLIENT_ID`
(String) and `/yeo/GOOGLE_CLIENT_SECRET` (SecureString), and `main` was deployed again (the only commits after `362dbf2` are documents), which
loaded them. `/api/auth/google/config` now answers with the client ID instead of `null`.

**2026-12-12, later: three smaller expiry date fixes.** `f684316` replaced `e3d76b9` (no SQL file, 16 seconds on the server; the 5 public
checks passed). An expiry date typed beside a quantity of 0 is refused with a message instead of being dropped (`514b3ed`); a batch's expiry
date can be at most 10 years ahead and a purchase order's expected delivery at most a year ahead (`7c8d819`); and a wrong expiry or delivery
date shows its message when the box is left, in every form (`f684316`). The database is not changed: the two limits are checked by the app
only, so rows saved earlier are untouched. Roll back with `npm run deploy -- -Ref e3d76b9`.

**2026-12-12, evening: the four defects found by the test run.** The 112 test cases in `docs/AMCS2194 Test Case Template - 202609.docx`
were run on the live site through the browser only (no direct database writes), as the Pang Mamak business owner and administrator and
in the Warung Tan test company: 108 passed and 4 failed. The fixes:

| Commit | Test case | What changed |
| --- | --- | --- |
| `f80242e` | TC-SUP-10 | A purchase order's Total reads RM 0.00 instead of "RM NaN" while a quantity or price is typed in words |
| `aec6250` | TC-RPT-02 | The stock movement summary (Reports) and the Inventory Health report get a *Count correction* column, so every row adds up |
| `12c6d8c` | TC-PRF-01 | Avatar initials follow one rule everywhere (first and last initial) |
| `f292564` | TC-PRF-05 | On the Profile page a long IPv6 address wraps, so a device's *Sign out* button stays inside its card |

They were checked first against a throwaway local database, then `f292564` replaced `f684316` (no SQL file, 16 seconds on the server; the
5 public checks passed). The database is not changed: count corrections were already stored, and only the reports now show them apart.
The 4 cases were then run again on the live site and passed, so all 112 pass; the filled-in document was pushed as `3de0b64` (a document:
nothing to deploy). Roll back with `npm run deploy -- -Ref f684316`. The test run left test records on the live site: the Warung Tan company
(`YEO-0003`) and, in Pang Mamak, orders ORD000027 to ORD000030, PO000013 (received), PO000014 (rejected), the date range report R000011
with a remark, and the archived menu item Teh Tarik Kurang Manis.

The check below was made at 10:05 on 2026-12-11, before the deployments of that day.

### Check of 2026-12-11: the latest code is live

Made between 10:05 and 10:10 Malaysia time and read-only: AWS describe calls, four SSM Run Command scripts that only read (they are in the SSM history
with the comment `verify … (read-only, no changes)`; they were throw-aways and are not kept in the repository) and ordinary HTTPS requests.
To repeat it by hand, see [README section 8](README.md#check-that-the-latest-commit-is-live).

| What | Found |
|---|---|
| GitHub | `main` is `153d74a80d9c…`, "A partly received purchase order can no longer be cancelled" (2026-12-11 00:04). The only other branch, `feature/checklist` (`49c4545`), is already contained in `main` |
| Server code | `/opt/yeo` is checked out at that exact commit with a clean working tree. `schema.sql`, `package-lock.json`, `server/db.ts` and `server/suppliers.ts` have the same SHA-256 as the same files in the commit; `server/forecast.ts` and the `arima` package are there |
| Service | `yeo-inventory` is active since 08:27:30, after the checkout (08:27:25) and the build; no restart since, and enabled at boot. `/api/auth/google/config` answers HTTP 200. The journal has no failure lines since the start, and the nightly run that every start performs (forecasts included) logged none. Node v26.15.0 |
| Public site | CloudFront answers the page with `Cache-Control: no-cache`, and it refers to `index-CBTvJZ_n.js` and `index-C83NJOas.css`. Decompressed, both have the same SHA-256 as the files the server built, and the bundle holds the forecast wording added in `10cb5a3`. `http://` redirects (301) to `https://`; the API answers 200 |
| Database | `yeo-inventory-db` is available and private: MySQL 8.4.13, `lower_case_table_names=1`, time zone `Asia/Singapore`. Read as `yeo_app` (SELECTs on `information_schema`, session set to read only) and compared with `schema.sql` of `153d74a`: 19 tables, 164 columns, 111 CHECK constraints, 39 indexes and 29 foreign key columns, **no difference**. `su_email_lower` is present, and the newest table creation time in the database is 08:27:32, during the start-up of the service |
| Settings | SSM Parameter Store holds the seven `/yeo/*` parameters (only names and change dates were read, never a value). There are still no `SMTP_*` or Google settings, and `GROQ_API_KEY` is unchanged since 2026-12-10 01:31 |

**Four failed attempts (2026-12-11).** SSM recorded the deploys of `153d74a` sent at 00:25 and 08:24, and the status checks sent at 00:26 and 00:31, as `Failed`
with the detail `AccessDenied`, no start time and response code -1: they never reached the server, so nothing changed (its deploy log and git
reflog show `d48458f` until 08:27). CloudTrail shows that all six commands of that day, these four and the two that worked (deploy 08:27,
status 08:28), were sent by the same login, and that the API refused none of them. The cause was not found; trying again was enough. As
`deploy.ps1` is written, such a failure ends with `FAILED (server exit code -1)` and no `[server]` lines, and `-Status` prints nothing
([README section 11](README.md#11-troubleshooting)).

---

## 1. Local environment (installed without admin rights)

| Piece | Version | Location |
|---|---|---|
| Node.js + npm | 26.15.0 LTS (signature verified) + npm 11.21.3 | `%LOCALAPPDATA%\Programs\nodejs` |
| MySQL | 8.4.13 (the newest 8.4 build RDS offers; signature verified) | `%LOCALAPPDATA%\Programs\MySQL` |
| Project dependencies | `npm ci` from the lockfile, 155 packages | `node_modules` in the repository |

- Both bin folders were added to the owner's **User PATH**. A terminal opened before that needs a restart (or a sign-out and sign-in) to see them.
- `npm.ps1`/`npx.ps1` were renamed to `*.disabled` in the Node folder because PowerShell script execution is off on this PC;
  `npm` now resolves to `npm.cmd`. No execution-policy change was made.
- MySQL is a portable install (no Windows service): `start-mysql.cmd` / `stop-mysql.cmd` in the MySQL folder. It listens on
  127.0.0.1 only, `root` has no password (what the app's defaults expect). It was left running; after a reboot, start it again.
- Run the app from the repository root: `npm run dev` → http://localhost:5173 (API on 4000). `npm run typecheck` and `npm run build` pass.
- The local database `yeo_inventory` was reset to **empty** (17 tables), as CLAUDE.md requires.
- Smart App Control had blocked a new unsigned native binary (rolldown) during a lockfile-regeneration test; the owner turned it off
  and the build then worked.

## 2. How the app behaves (what matters for hosting)

- One Node process serves the built React app (`client/dist`) and `/api` on the **same origin**; the API listens on `PORT`.
- MySQL holds data **and sessions** (`express-mysql-session`, table `sessions`). `schema.sql` (17 tables, 108 CHECK constraints,
  no triggers/procedures/events/DEFINER) runs on every start and only creates what is missing. *(As of 2026-12-09. It is now 19 tables
  and 111 CHECK constraints, and the start also adds the one `su_email_lower` CHECK to an older `Supplier` table: [README section 6](README.md#6-database).)*
- A midnight job runs **inside the process** (`scheduleMidnight`): run exactly one always-on instance; Lambda and scale-to-zero
  are unsuitable. A stopped instance skips that night's reports (they are not back-filled). *(As of 2026-12-09. The job is now `scheduleNightly`
  in `server/nightly.ts`, it also runs once at every start, and the reports catch up on the periods they missed:
  [README section 10](README.md#10-operating-the-cloud-environment).)*
- `NODE_ENV=production` requires `SESSION_SECRET`, issues a `Secure` cookie, turns DB TLS on by default and sets `TZ=Asia/Kuala_Lumpur`.
- Outbound internet is needed only for Google sign-in. The registration/e-mail "code" is a stub (any 6 digits except 000000),
  so anyone who can reach a public URL can register a company.
- Only ordinary DML/DDL is used (no SUPER, `information_schema`, `SET GLOBAL`, `LOAD DATA`), so RDS restrictions are not a problem.

## 3. Facts about the AWS account (all ✅ via the AWS CLI)

- The CLI is logged in (`aws login`) with an **AdministratorAccess** role; default region **ap-southeast-2 (Sydney)**.
- The account is in an AWS Organization whose **SCP blocks other regions** (ap-southeast-1 and us-east-1 were denied for regional services,
  even for reads; the Free Tier API, which is served from us-east-1, still works) and **blocks App Runner**. Malaysia (ap-southeast-5) is
  not opted in. Treat Sydney as the only region.
- **Free plan**: US$100 credit, ends **2027-06-09** or when credits run out, then the account closes (90 days of data retention).
  API-verified RDS limits: only `db.t3.micro` / `db.t4g.micro` (`db.t4g.small`, `medium`, `m6g.large` → `FreeTierRestrictionError`)
  and **backup retention ≤ 1 day** (7 → `FreeTierRestrictionError`). Upgrade path: `aws freetier upgrade-account-plan --account-plan-type PAID`
  (the owner's decision; remaining credits still apply).
- State before the deployment: 0 RDS instances (quota 40); the default VPC with 3 public subnets (a/b/c) and only the default security group.
- Allowed services seen in Sydney: EC2, ELBv2, ECS, ECR, Elastic Beanstalk, Lightsail, Lambda, Secrets Manager, SSM, ACM,
  CloudFormation, CodeBuild, KMS, S3, Route 53, CloudFront, RDS. EC2 `--dry-run` for `run-instances` (t4g.micro/t3.micro),
  security groups, Elastic IP and the CloudFront prefix-list rule all returned `DryRunOperation` (= would succeed).
- RDS MySQL in Sydney: 5.7.44 and 8.0.46 (extended support, extra cost), **8.4.5 – 8.4.13**, 9.7.4. Default 8.4 is 8.4.11.
  Default CA `rds-ca-rsa2048-g1`.
- RDS 8.4 parameter defaults that matter: `lower_case_table_names` **static** (set at creation only), `require_secure_transport`
  off, `sql_mode=NO_ENGINE_SUBSTITUTION` (the app sets its own per connection), `time_zone` accepts `Asia/Singapore`
  (UTC+8, same as Malaysia) but **not** `Asia/Kuala_Lumpur`.
- Prices, Sydney on-demand (Price List API): RDS MySQL `db.t4g.micro` $0.025/h, `db.t4g.small` $0.051/h, RDS gp3 $0.138/GB-month,
  EC2 `t4g.micro` $0.0106/h, `t3.micro` $0.0132/h, ALB $0.0252/h (+LCU), public IPv4 $0.005/h.

## 4. Gotchas found by testing (read before deploying)

1. **Table-name case.** A `mysqldump` of the local Windows database contains *lowercase* table names (`business_owner`…), because
   Windows MySQL uses `lower_case_table_names=1`. RDS on Linux defaults to 0 (case-sensitive), so loading that dump into a default
   RDS would create tables the app cannot find (it queries `Business_Owner`, `Order`, …). The code itself is clean: 229 table
   references and all aliases match `schema.sql` exactly (0 mismatches). **Create the RDS instance with
   `lower_case_table_names=1`** (this is the configuration all local tests ran on, and it lets dumps from the owner's PC/XAMPP load).
2. **HTTPS is mandatory in production mode.** Over plain HTTP the server answers `register` with 200 but sets **no session cookie**
   (it is `Secure`), so the next step fails with "Code expired". Behind a proxy the app needs `X-Forwarded-Proto: https`.
   An ALB adds it. **CloudFront does not, and a custom origin header with that name is accepted but never sent** (found on the real
   deployment with a packet capture; the docs' deny-list does not mention it). CloudFront does send `CloudFront-Forwarded-Proto`,
   so `user-data.sh` installs a small Node preload (`/opt/yeo-shim/cf-proto.mjs`, loaded through a systemd drop-in with
   `NODE_OPTIONS=--import`) that copies it into `X-Forwarded-Proto`. No change to the repository code is needed; a 3-line middleware in
   `server/index.ts` would be the cleaner long-term fix.
3. **The session store never uses TLS.** `express-mysql-session` whitelists only host/port/user/password/database and pool
   sizes, so `ssl` is silently dropped and its own pool is plaintext. Consequence: turning on `require_secure_transport=1`
   (or `REQUIRE SSL` on the user) makes every login fail with HTTP 500 (reproduced: `Access denied … (using password: YES)`).
   A one-line change fixes it (section 6, patch 1; verified 27/27 with every connection TLS). Until then, leave TLS
   enforcement off; the app works, but session traffic is unencrypted inside the VPC.
4. **Do not create the database with `--db-name`.** RDS would give it `utf8mb4_0900_ai_ci`; `schema.sql` asks for
   `utf8mb4_unicode_ci` and `CREATE DATABASE IF NOT EXISTS` will not change an existing one. The bootstrap creates it explicitly.
5. **Free plan limits** (section 3). `--backup-retention-period 7` fails; use 1.
6. **Dependency advisory.** `npm audit` reports 1 high + 2 moderate, all from a nested `mysql2@3.10.2` inside the session store.
   Fixed by an `overrides` entry plus regenerating the lockfile (section 6, patch 2; verified: 0 vulnerabilities, 27/27).
7. **Register flow has no real e-mail verification** (see section 2). Put the site behind access control if it is public.
8. **Node needs `libatomic` on Amazon Linux 2023.** The first boot failed at `npm ci` with `libatomic.so.1: cannot open shared object
   file`; `user-data.sh` now installs the package. (Only a real launch could show this.)

## 5. Options, and how likely each is to work here

| Option | Feasibility | Approx. $/month (24×7, Sydney) | Notes |
|---|---|---|---|
| **A. RDS only; run the app on the owner's PC** (`DB_HOST=<endpoint>`) | High ✅🧪 | ≈ 25 | Fastest. Public endpoint locked to the owner's IP and TLS. Good for development/demo. |
| **B. RDS + one EC2 + CloudFront (free HTTPS)** ← recommended, **approved and deployed** | High: EC2/SG/CloudFront-prefix dry-runs ✅, CloudFront JSON validated against the CLI's service model ✅, bootstrap + app-as-restricted-user rehearsed 🧪; creation itself ⚠️ (later run for real) | ≈ 34 | `t4g.micro`, private DB, no domain needed, no ALB. |
| C. RDS + EC2 + ALB (ACM certificate) | Medium: needs a domain the owner controls; ALB adds ≈ 26–32/month | ≈ 60+ | Credits would last < 2 months. |
| D. Elastic Beanstalk | Possible, no benefit over B; `eb` CLI not installed; ALB cost | ≈ 55+ | |
| E. ECS Fargate | Possible; no Dockerfile in the repo, Docker not installed; needs ECR + ALB | ≈ 55+ | |
| F. App Runner | **Blocked** by the SCP | – | |
| G. Lambda | Unsuitable (in-process midnight job, long-lived pool) | – | |
| H. Another region | **Blocked** by the SCP | – | Sydney only. |
| I. Bigger DB / Multi-AZ / 7-day backups | **Blocked** by the Free plan until upgraded | – | |

Budget: B ≈ 34/month → the US$100 credit lasts roughly 3 months running 24×7. Stopping the DB and the instance when idle
(`aws rds stop-db-instance`, `aws ec2 stop-instances`; [README section 10](README.md#10-operating-the-cloud-environment)) stretches it
(RDS auto-restarts after 7 days).

## 6. Recommended code/dependency changes (optional, **not applied** to the repository)

As of 2026-12-10 none of these is applied: `server/index.ts` still passes `settings` to the session store, `server/db.ts` still sets
`rejectUnauthorized: false`, and `package.json` has no `overrides`. Check the files before relying on the diffs below.
[README section 13](README.md#13-decisions-constraints-and-gotchas) summarises them.

Patch 1 – session store over TLS ✅ (tested in a throw-away copy: typecheck OK, 27/27, all connections TLS, also with a
`REQUIRE SSL` user on an existing schema). Needed before enforcing TLS:

```diff
--- a/server/index.ts
+++ b/server/index.ts
-import { setupDatabase, settings } from './db';
+import { setupDatabase, db } from './db';
@@
-  store: new SessionStore({ ...settings, createDatabaseTable: false }),
+  store: new SessionStore({ createDatabaseTable: false }, db as any),
```

Patch 2 – vulnerable nested `mysql2` ✅ (tested in a throw-away copy):

```json
"overrides": {
  "express-mysql-session": { "mysql2": "$mysql2" },
  "@types/express-mysql-session": { "mysql2": "$mysql2" }
}
```
Add it to `package.json`, then **delete `package-lock.json` and `node_modules` and run `npm install`** (npm ignores new overrides while a
lockfile pins the old copies). This also moves other packages to newer in-range versions (e.g. vite 8.4.0 → 8.4.2).

Patch 3 – verify the RDS certificate instead of `rejectUnauthorized: false` ⚠️ (standard mysql2/Node behaviour, can only be tested
against a real RDS endpoint):

```diff
--- a/server/db.ts
+++ b/server/db.ts
-  ...(ssl ? { ssl: { rejectUnauthorized: false } } : {}),
+  ...(ssl ? { ssl: env.DB_SSL_CA ? { ca: fs.readFileSync(env.DB_SSL_CA), rejectUnauthorized: true } : { rejectUnauthorized: false } } : {}),
```
Then download `https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem` (✅ reachable, 114 certificates) and set `DB_SSL_CA` to it.
After patch 1 is deployed, enforce TLS: `require_secure_transport=1` in the parameter group and `ALTER USER 'yeo_app'@'%' REQUIRE SSL;`.

## 7. How the environment was built (phases, reasons, verification)

The exact, maintained commands are in [README section 12](README.md#12-rebuild-from-scratch-and-tear-down) ("Build"); they are the as-built
version. This section keeps the reasoning and what was verified before anything billable was created. Phases A to D make up option B;
phases A and B alone make option A.

**Phase 0 – variables ✅.** The region is pinned to ap-southeast-2 (the SCP allows nothing else). The default VPC and its three subnets are
looked up with the CLI. The account number comes from `aws sts get-caller-identity` and is only substituted into the IAM policy template at
run time, never committed. Two small helpers: a random-secret generator and an SSM `put-parameter` wrapper.

**Phase A – RDS MySQL 8.4.13 and the app database user** (README section 12, steps 1 to 3 and 7)

- **A1 security groups** (✅ dry-run). `yeo-db-sg` accepts port 3306 only from `yeo-app-sg`. A temporary `/32` rule for the owner's current IP
  exists only for bootstrapping and local testing; phase D removes it.
- **A2 subnet group and parameter group.** `lower_case_table_names` must be in the parameter group **before** the instance is created,
  because it is static. Parameter names, values and types ✅ from the API; the create call itself ⚠️.
- **A3 the instance.** An authorization probe with these exact options (except the real subnet and parameter group) ✅ passed IAM, SCP
  and Free-plan checks; only the fake group names failed. Settings: `db.t4g.micro`, 20 GB gp3, encrypted, single-AZ, master password managed
  by RDS in Secrets Manager (`--manage-master-user-password`), 1-day backups, default CA `rds-ca-rsa2048-g1`, no `--db-name` (gotcha 4).
  It was created publicly accessible only so the bootstrap could reach it; phase D turns that off.
- **A4 database and least-privilege user**, created with the project's own `db:import` tool (🧪 rehearsed with a master password full of
  `!#?&=+%:;,$*()[]{}^~|<>`). `yeo_app` gets `SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES` on its schema only
  (🧪 27/27 as that user, including a restart on the existing schema). Do **not** add `REQUIRE SSL` until patch 1 is deployed (gotcha 3).
  The bootstrap SQL file contains the app password, so delete it after use.

**Phase B – run the app on the owner's PC against RDS (option A) 🧪.** Create `.env` in the repository root (git-ignored; the real password is
in SSM: `aws ssm get-parameter --name /yeo/DB_PASSWORD --with-decryption --query Parameter.Value --output text`):

```
DB_HOST=<RDS endpoint>
DB_PORT=3306
DB_USER=yeo_app
DB_PASSWORD=<app password>
DB_NAME=yeo_inventory
DB_SSL=true
```

`npm run dev`: the app creates its 17 tables on first start. If data from the owner's PC is loaded later, dump the **local** DB with
`mysqldump --single-transaction --set-gtid-purged=OFF --no-tablespaces` and import it with `npm run db:import` (works because of
`lower_case_table_names=1`; 🧪 183 statements, identical row counts). This was rehearsed while the database was still public. Now that the
database is private (phase D), the same thing would need the tunnel from
[README section 9](README.md#9-connect-to-the-database-with-dbeaver); that has not been tried with the app itself.

**Phase C – host the app: EC2 and CloudFront** (README section 12, steps 3 to 6)

- **C1 settings in SSM Parameter Store** (free). `user-data.sh` turns each `/yeo/NAME` into `NAME=value` for systemd (🧪 awk transform
  tested). Optional Google sign-in values: `GOOGLE_CLIENT_ID` (String) and `GOOGLE_CLIENT_SECRET` (SecureString).
- **C2 instance role and profile.** SSM core plus read-only access to `/yeo/*` (templates `deploy/aws/trust-ec2.json` and
  `deploy/aws/app-ssm-policy.json`; the account number is substituted at run time). IAM create calls ⚠️; JSON ✅ valid.
- **C3 launch** (✅ dry-run of every flag except the instance profile). Amazon Linux 2023 arm64 (latest AMI through the public SSM parameter),
  `t4g.micro`, IMDSv2 required, 10 GB encrypted gp3, and an Elastic IP so the CloudFront origin stays stable. Only CloudFront can reach the app
  port (a rule from the AWS-managed CloudFront prefix list: 52 entries, and the security-group limit is 60 rules). No SSH port and no key pair:
  administration is through SSM. The bootstrap takes a few minutes (log on the server: `/var/log/yeo-bootstrap.log`). `user-data.sh` passed
  `bash -n`; it builds the app with `npm ci` (the lockfile contains the linux-arm64 esbuild/rolldown binaries ✅) and runs it as a systemd
  service under an unprivileged user.
- **C4 CloudFront as the HTTPS front door** (⚠️ create call; JSON ✅ validated against the CLI's own CloudFront service model, with a negative
  control; template `deploy/aws/cloudfront-config.json`). `/` and `/api` are never cached; `/assets/*` (hashed files) are cached and compressed.
  The deploy script finds the site through the distribution's comment text. For Google sign-in, add `https://<that domain>` to the OAuth
  client's *Authorised JavaScript origins*.
- **C5 verify.** `node deploy/check.mjs https://<domain>`: five read-only checks that create no business data (`npm run deploy` runs it for
  you). The original 27-check end-to-end test registered a throw-away company; it was a one-off and is not kept in the repository, because
  the project wants minimal tests.

**Phase D – lock the database down ✅** (probe: `--no-publicly-accessible` and the `/32` revoke are standard calls). Turn off public access and
revoke the `/32` rule; afterwards only the app security group can reach MySQL. Admin access: SSM Run Command for the server
([README section 10](README.md#10-operating-the-cloud-environment)) and `npm run db:tunnel` for the database. Updates go through
`npm run deploy` ([README section 8](README.md#8-deploying-changes-github-to-server)), which replaced the manual `git pull`, `npm ci`,
`npm run build` and restart sequence that was considered at first.

**Teardown** is in [README section 12](README.md#12-rebuild-from-scratch-and-tear-down) ("Tear down"). Order matters: CloudFront must be
disabled, fully deployed, then deleted before the rest, and security groups and the subnet group cannot be deleted while something uses them.
There is no deletion protection, so no extra step is needed. The CloudFront disable-and-delete part has not been run yet.

## 8. What was actually run (evidence)

- App: `npm ci`, `typecheck`, `build` pass. End-to-end smoke test **27/27** in each of these setups: dev mode; production mode over TLS with an
  HTTPS proxy header; production as a non-master `caching_sha2_password` user with schema-scoped grants; the same after a **restart on an
  existing schema**; bootstrap through `db:import` with a hostile password; patched session store with `REQUIRE SSL`; patched `mysql2`.
  The same test without the proxy header fails exactly as described in gotcha 2; unpatched session store + `REQUIRE SSL` fails as in gotcha 3.
  The test script was a throw-away and is not in the repository.
- Static check of SQL identifier case: 229 references, 19 files, 0 mismatches; the 16 dynamic table names resolve to canonical literals.
- `db:import` with a real `mysqldump` (183 statements): identical row counts; dump table names are lowercase (gotcha 1).
- AWS: identity, IAM policy, free-plan state, regions, VPC/subnets/SGs, RDS engines/classes/parameters/CAs/quotas, service probes, Price List,
  CloudFront managed-policy IDs and prefix list, EC2 `--dry-run` ×6, RDS authorization probes (fake references; 0 instances afterwards).
- Deployment (2026-12-09): the environment in the record above was created and checked over the real URL; then `deploy/deploy.ps1` and
  `deploy/db-tunnel.ps1` were tested against it, as described in the record.
- Checklist build (2026-12-10): `typecheck` and `build` clean; the 62-check API smoke test passed locally and against the live site;
  `deploy/check.mjs` passed after every deployment. Groq was called from the server (HTTP 200), and the stored report insights were read
  back to confirm they came from Groq, not the template. That check found the empty-answer problem fixed in `6215eeb`.
- Check of the live environment (2026-12-11): read-only, as in the table of the deployment record above. The server runs `main` (`153d74a`), the
  public bundle is byte-identical to the server's build, and the RDS schema equals `schema.sql`.
