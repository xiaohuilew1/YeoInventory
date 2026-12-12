# Yeo Inventory · Feature checklist gap analysis

Compares `YEO INVENTORY FEATURE CHECKLIST.txt` against the current code and `schema.sql`.
Written 2026-12-09, before the build.

**Status (2026-12-10): approved and built.** The owner approved the plan on 2026-12-10 (menu availability automatic with
the manual toggle removed; the UI description and data dictionary are the only other spec). Every checklist item is
implemented: the database was rebuilt from the data dictionary, email passcodes (SMTP, shown on screen without it),
Google registration, device enrolment, the SQL order feed, automatic and manual purchase orders, saved reports with the
Groq insight, and server-side role checks for the three roles. The rest of this file is the analysis as it stood
before the build, kept for the decisions it records. What was delivered, the fixes made after the build, the role access
as built and what is still open are in the [Build record](#build-record-2026-12-10) at the end.

Scope note: this is a mini assignment, not a production system. Items are rated by how much the checklist
needs them, not by production hardening.

## Verdict

Everything on the checklist is doable with the current stack (Express, MySQL, React, TypeScript).
About half of it already exists. The largest gaps are the **Order module** (it works differently from the checklist),
the **schema drifting from the data dictionary**, and **email, Google registration and AI** being simulated or unfinished
(Groq is now configured and tested, but not yet used by the app).

How this was checked: the source was read directly (user module, orders, stock, menu, ingredients, key supplier
routes, `schema.sql`, and the data dictionary `.docx`), and three read-only reviews covered the client pages.
Their main findings were spot-checked against the source. The app itself was not run, so these are code-reading
results; the only thing run was a test of the Groq key and model from the command line.
Small client details (exact message wording, some empty-state texts) were sampled, not checked line by line.

| Module | State |
| --- | --- |
| 1. User | Mostly built; email, Google registration, profile for other roles and company deletion missing |
| 2. Ingredient | Core built; several rules and the stock count missing |
| 3. Menu | Built, but availability is not automatic |
| 4. Order | Biggest gap: no SQL intake, deducts at the wrong time, formats differ |
| 5. Supplier | Partial: no automatic or manual PO creation, no partial receiving |
| 6. Report | Mostly built; no report list; AI insight is template based (Groq configured, not wired in) |
| Across all | Inconsistent messages and confirmations; few server-side role checks |

## Schema drift (checklist and data dictionary vs `schema.sql`)

Fixing these needs an `ALTER` migration or `npm run db:reset` (the app starts empty, so a reset is cheap).

| Item | Checklist / data dictionary | `schema.sql` today |
| --- | --- | --- |
| Order number | `ORD` + 6 digits, CHAR 9 | `ORD-0001`, CHAR 8 |
| PO number | `PO` + 6 digits, CHAR 8 | `PO-0001`, CHAR 7 |
| PO_ID | `P` + 7 digits | `PO` + 5 digits, CHAR 7 |
| PO reason | one `Reason` column (reject and cancel) | `Rejection_Reason`, only checked for Rejected |
| Supplier lead time | 0 to 90 days | 0 to 5 |
| Passport number | 6 to 9 characters | 5 to 20 |
| Batch expiry date | may be empty (no expiry) | `NOT NULL` |
| General staff email | none | `NOT NULL UNIQUE` |
| Order status | `Edited` | `Amended` |
| Categories, storage locations | user created, start empty, in their own list | plain text on each row plus preset lists (new shared `Category` table, see Tables) |
| Reports | never deleted or archived | `Status` may be `Archived` |

## Tables

The data dictionary (`ERD_DBDL_Data_Dictionary.docx`) defines **15 tables**. `schema.sql` creates **17**: the 15 plus
2 technical support tables. The plan below ends at **18**.

| # | Table | In dictionary | Status |
| --- | --- | --- | --- |
| 1 | `Business_Owner` | Yes | Exists |
| 2 | `Administrator` | Yes | Exists |
| 3 | `General_Staff` | Yes | Exists (email column to be removed) |
| 4 | `Supplier` | Yes | Exists |
| 5 | `Ingredient` | Yes | Exists |
| 6 | `Menu_Item` | Yes | Exists |
| 7 | `Recipe_Line` | Yes | Exists |
| 8 | `Order` | Yes, as `Orders` | Exists (quoted in SQL because `ORDER` is a reserved word) |
| 9 | `Order_Item` | Yes | Exists |
| 10 | `Purchase_Order` | Yes | Exists |
| 11 | `Purchase_Order_Line` | Yes | Exists |
| 12 | `Batch` | Yes | Exists (expiry date to become optional) |
| 13 | `Stock_Movement` | Yes | Exists |
| 14 | `Report` | Yes | Exists |
| 15 | `Audit_Log` | Yes | Exists (its table-name `CHECK` list gains `Category`) |
| 16 | `notifications` | No, technical support | Exists, keeps the bell |
| 17 | `sessions` | No, technical support | Exists, keeps sign-in sessions |
| 18 | `Category` | No, new | **Planned.** One shared list table, see below |

**Decision: 18 tables.** The two ways to reach it, and what was rejected:

| Option | Tables | Verdict |
| --- | --- | --- |
| Today | 17 | Categories and locations cannot exist without an item, so checklist 2A and 3A stay unmet |
| One shared `Category` table plus a TEMPORARY intake table | **18** | **Chosen** |
| Separate tables for ingredient categories, menu categories and storage locations, plus a permanent `Order_Intake` | 21 | Rejected: three near-identical tables and a table that exists only to carry demo data |

**`Category` (planned).** `Category_ID`, `Category_Type` (`Ingredient`, `Menu` or `Location`), `Category_Name`,
`Business_Owner_ID`. Names are unique per company and type, ignoring capital letters (the database's
`utf8mb4_unicode_ci` collation already ignores case). It starts empty for every company. `Ingredient.Category`,
`Menu_Item.Category` and `Ingredient.Storage_Location` stay as text columns, so the dictionary's columns do not
change: an item may only use a name that is in the list, rename updates the list and the items in one transaction,
and delete is refused while any item uses the name. This replaces today's preset category lists and the "Others"
option. It departs from the dictionary, which describes these as free text, so the dictionary and ERD need a
matching update.

**`Order_Intake` is not a permanent table.** It is a TEMPORARY table created inside the sample script's own
connection and gone when that connection closes, so it adds nothing to the count. Because it does not survive,
each run's accepted and rejected orders are returned to the button as a result set instead of being stored in the
intake table. To be confirmed in the spike that `process_order_intake` can read a temporary table created
before the call.

## Gaps by module

### 1. User module
- **Register with Google:** the button in [Login.tsx](./client/src/Login.tsx) has no handler; the server only signs in existing Google accounts.
- **Email is simulated** ([auth.ts](./server/auth.ts)): the passcode accepts any 6 digits except `000000`, "reset by email" sends nothing, and a changed email is only logged to the console.
- **Sign-in forces a passcode step** for the owner and administrator, which the checklist does not list.
- **Forgot password** keeps the reset "link" in the requester's own session, so knowing an email is enough to reset that account. It needs a real emailed token.
- **Register:** no confirm-password field; the message "Company account registered successfully" is not shown.
- **General staff:** email is required; anyone with the company code can self-register through `/auth/join`; device enrolment is browser `localStorage` only and the server never checks the device.
- **Delete or close the company account** (password and confirmation): no route and no screen.
- **Profile and password change** exist for the owner only; administrators and general staff have none.
- **Dashboards:** one shared dashboard for every role.
- Built and fine: validation rules, company code `YEO-####`, 15 minute owner lock, Locked status, deactivated sign-in block, staff list search and filters, PIN reset, deactivate and reactivate, delete only without records, audit log without passwords or PINs, Google sign-in (needs `GOOGLE_CLIENT_ID`).

### 2. Ingredient module
- **Categories and storage locations** are not stored on their own and are not empty at the start. Locations cannot be renamed or deleted.
- **Expiry date** cannot be left empty.
- **Unit lock** once an ingredient is used is not enforced.
- **Archive** is not blocked while quantity remains or an active menu item uses the ingredient.
- **Wastage reasons:** 7 instead of 8.
- **Stock count:** no screen that shows the system quantity and works out the difference ("Count correction" is only a removal reason).
- **Oldest expiry first:** expired batches are used last instead of skipped.
- **Minimum stock level** may be 0 (checklist: more than 0); unit price upper limit is 99,999,999.99 (checklist: 99,999.99).
- **List:** no storage location filter; movement history shows only the latest 8.
- **Menu availability** is not updated when a quantity changes.
- Built and fine: register with first batch, restock, wastage per batch, low stock, out of stock and 7 day expiry alerts, unit conversion g to kg and ml to L, batch view, audit log.

### 3. Menu module
- **Availability is a manual toggle** and a new item starts as Available. Nothing recalculates it on the server (rules: no recipe, any ingredient short, available again when enough).
- The list does not name which ingredient is short.
- **No 30 ingredient cap** on a recipe; archived ingredients are accepted by the server.
- **Categories:** same preset and text only issue as ingredients.
- Built and fine: add, edit, archive, restore, delete when never ordered, recipe lines, unit conversion check, audit log.

### 4. Order module
- **No SQL intake.** Orders are created by a "+ Record new order" button and `POST /api/orders` ([orders.ts](./server/orders.ts)), which the checklist says must not exist.
- The server sets the date and price itself and does not reject: duplicate order number, future date, unavailable item, not enough ingredients.
- **Ingredients are deducted when the order is Completed,** not when it is created. A shortage is silently clamped instead of rejected.
- **Void** returns ingredients when they were deducted (the opposite of "only if still Processing").
- Status is `Amended`, not `Edited`; order number is `ORD-0001`.
- Edit and void are not limited to the owner and administrator.
- No archive action (orders from earlier years are only treated as archived); no daily sales record for a chosen date.
- Built and fine: reasons for edit and void, edit inside one transaction, history search and filters, audit log.

### 5. Supplier module
- **Draft POs are not automatic:** the user ticks suggestions. No manual PO creation, no edit of Draft or Rejected POs.
- **Receiving** always takes the full ordered quantity: no quantity or expiry input per line, no partial delivery, and the ingredient's unit price is not updated.
- **Cancel** needs no reason and no confirmation; **archive** has no restore and is not blocked while a PO is in progress.
- No PO filter by status or supplier; Cancelled POs are hidden from the list.
- Contact person character rule is not checked; linked ingredients do not show unit price.
- Built and fine: submit, owner approve and reject with reason, supplier add, edit and search, audit log.

### 6. Report module
- **No saved report list** and no filter by type or generated date (the API has only `/analytics`, `/report`, `/remark`).
- **"AI" insight is rule based templates** ([insights.ts](./shared/insights.ts)); the server never calls an AI service and there is no AI then template fallback. A Groq key is now in `.env` and tested, but nothing uses it yet (see AI insight (Groq)).
- No "No data for the selected period" message.
- **Wastage Exceptions** shows cost value instead of wasted quantity.
- PDF is the browser's print dialog, not a generated PDF.
- Reports can be set to `Archived` in the schema.
- Built and fine: the three report types, automatic weekly, monthly and yearly filing, date range rules (366 days), owner only remarks (500 characters), charts.

### Across all modules
- Server-side role checks exist only for staff, profile, PO approve and reject, and report remarks.
- Error messages under fields, success messages, confirmation prompts and "No ... found" states are present on some pages only.

## Decisions

| # | Decision | Status |
| --- | --- | --- |
| 1 | **Email:** Nodemailer. Gmail SMTP is configured through `.env` (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`). With nothing set, the message is written to the server console as today, so the project still runs on any machine. | Agreed |
| 2 | **Order intake:** stored procedures plus a sample SQL script, started from a button labelled "Simulate incoming orders" and framed as a demo tool (proposal below). The checklist's "no record new order button" is read as "no typed data-entry form". | Agreed |
| 3 | **Several menu items per order** (an order has one or more lines). | Agreed |
| 4 | **Schema changes** through `npm run db:reset`, which deletes all data (the app starts empty anyway). **Safeguard: the reset is never run without asking the owner twice.** First ask what will be deleted and wait for a yes, then ask again immediately before running it. No other command may trigger a reset. | Agreed, with the safeguard |
| 5 | **Tables:** 18 in total. 15 from the data dictionary, 2 technical support tables (`notifications`, `sessions`) and 1 new shared `Category` table. The sample-orders staging table is TEMPORARY, not a permanent table (see Tables). | Agreed, recommended option |
| 6 | **Administrator on Suppliers:** everything except approving and rejecting a purchase order, which stays with the business owner. | Agreed |
| 7 | **Administrator on Reports:** can open reports and **generate date-range reports**, like the owner. This widens checklist 6B, which says the business owner generates them. Adding remarks stays owner-only (assumption, see Role access). | Agreed (remarks assumption to confirm) |
| 8 | **General staff** cannot open Suppliers or Reports, in the nav, by typed address, or through the API. | Agreed |
| 9 | **AI insight:** Groq (`https://api.groq.com/openai/v1/chat/completions`), called from the server only, with the existing template text as the fallback. See AI insight (Groq). | Agreed. Configured and tested; not yet wired into the app |
| 10 | **Approval to start building.** The one exception given so far is the Groq configuration files (`.env`, `.env.example`), which are done. | **Not granted** for any code change |

## Role access

Today only Staff is hidden from non-owners, and only in the nav. Every role can open Suppliers, Reports and the
dashboard's money figures, and `/api/suppliers` and `/api/reports` only check that someone is signed in. The rules
below replace that. They are enforced on the server first; hiding things in the page is only the second layer.

| Area | Business owner | Administrator | General staff |
| --- | --- | --- | --- |
| Dashboard | Owner view: everything, plus POs awaiting approval | Admin view: stock, expiry, POs to submit or receive, orders | Staff view: stock alerts, expiring batches, orders, activity. No RM values, PO counts, report links or restock buttons |
| Ingredients, Menu | Yes | Yes | Yes (unchanged from today; the checklist does not restrict them) |
| Orders | View, edit, void, complete, simulate | Same as owner | View and set Processing to Completed. No edit, void or simulate |
| Suppliers | All, including approve and reject | All **except** approve and reject | No access |
| Reports | View, generate (date range), add remarks | View, generate (date range). No remarks | No access |
| Staff page | Yes | No | No |
| Profile and password | Company profile and own details | Own profile and password | Own profile and password (PIN) |

**Server.** Allow only the owner and administrator through `/api/suppliers` and `/api/reports`; the dashboard,
the nightly report filing and the ingredient page use their own queries, so general staff pages keep working.
Approve and reject (owner), report remarks (owner), Staff (owner) are already checked. Edit and void of orders get a
new owner or administrator check. A refused request answers 403 with a plain message.

**Page.**
- The nav hides Suppliers and Reports from general staff.
- A typed `/suppliers` or `/reports` address, and also `/staff` and `/profile` for roles that may not open them,
  goes to the dashboard. Today `main.tsx` opens any address.
- One dashboard page renders the three views above, so each role lands on its own dashboard without three pages.

**Bell.** Alerts are company-wide today. Each role sees only the types it can use: general staff stock, expiry and
order alerts; administrator also PO and report alerts; the owner everything, including staff alerts (only the owner can
unlock an account). A low-stock alert links to Ingredients for general staff and to Suppliers for the others.
The ingredient form's "add a supplier first" link becomes "ask your administrator" for general staff.

**Assumptions to confirm.** (1) Remarks on a report stay owner-only. (2) General staff keep full use of Ingredients
and Menu, as today. (3) General staff may set a Processing order to Completed, as the checklist's order history lists
it without a role.

## AI insight (Groq)

Checklist 6B: each report has a trend insight written by the AI service, and a template insight is used when the
AI service does not answer. Today `insightFor` in [insights.ts](./shared/insights.ts) writes the text from rules
and nothing calls an AI service. The template text becomes the fallback.

**How it would work**
- When a report is generated, `server/reports.ts` sends the report's figures to Groq and saves the reply in
  `Report.Trend_Insight`. The call is made by the server, so the key never reaches the browser.
- Request: `POST https://api.groq.com/openai/v1/chat/completions` with `Authorization: Bearer <key>`, a system
  prompt (advisory only, 2 to 3 sentences, use only the figures given, no invented numbers, plain text), the
  figures as the user message, a low temperature and a small `max_completion_tokens`. Node 22's built-in `fetch`
  is enough, so no new package.
- Fallback: a missing key, a timeout (about 8 seconds), an error status, a rate limit or an empty reply all use the
  template insight, so a report is never blocked by the AI service. Failures are logged without the key.
- What is sent: the report type, period and aggregate figures (quantities, totals, item and ingredient names).
  No names, emails, phone numbers or company details. These figures do leave the computer for a third party.
- The reply is shown as plain text (React escapes it) and is labelled as advisory.
- Settings go in `.env`: `GROQ_API_KEY` and `GROQ_MODEL`, with the same two lines (no key) in `.env.example`.
  Default model `openai/gpt-oss-20b` with low reasoning effort (fast, standard rate limits on Groq's
  model list when checked on 2026-12-09). Models change, so the model stays a setting; the key and model were
  checked against `GET /openai/v1/models` (see Status).
- Optional, not in the checklist: the dashboard's "AI insights" tile stays template based, to save calls.

**Key handling**
- The key is **not** written in this file or in any source file. It lives only in `.env`, which `.gitignore`
  already excludes (`.env` and `.env.*`, with `.env.example` shared).
- The key was pasted into the chat, so treat it as exposed: regenerate it in the Groq console after the
  assignment (or now) and replace the value in `.env`.

**Status (2026-12-09)**
- Done: `.env` created with `GROQ_API_KEY` and `GROQ_MODEL=openai/gpt-oss-20b`; `.env.example` documents both
  settings with no key. The server already loads `.env` at start ([env.ts](./server/env.ts)), so nothing else is
  needed for the settings to be read.
- Tested from the command line, not from the app: `GET /openai/v1/models` accepted the key and lists the model;
  a sample "Wastage Exceptions" prompt with `reasoning_effort: low` and `include_reasoning: false` returned a
  sensible 2 sentence insight in about 1 second.
- Finding: the model writes a narrow no-break space (U+202F) between a number and its unit ("2.5 kg"). The
  integration must replace it with a normal space before saving the text.
- **Not done:** the server does not call Groq yet. Wiring `server/reports.ts` to use it, with the template
  fallback, is a code change and waits for approval to build.

## Proposal: sample orders script behind a button

Orders are not the point of an inventory system, so they only need to *appear* in the database the way a till
or POS would write them, and take their ingredients out of stock. A SQL script does that, and a button runs it
so nobody types commands.

```
Orders page: "Simulate incoming orders" -> small dialog (how many orders, 1 to 20)
  -> POST /api/orders/sample { count }          owner or administrator only
       -> server opens one connection, sets @company, @actor, @count
            -> runs sql/sample_orders.sql       a fixed file, never text from the request
                 -> INSERT one row per order line into Order_Intake   (what a till or POS would send)
                 -> CALL process_order_intake(@company, @actor)       all the rules live here
       <- one result row per order: number, added or skipped, reason
  <- toast, refreshed list, expandable script log
```

**Why a staging table.** An order has several lines now, and a stored procedure cannot take a list. Instead the
script (or anyone typing SQL by hand) inserts one row per order line into `Order_Intake`: order number, date and
time, menu item, quantity, unit price (exactly the checklist's input list). `process_order_intake` then groups the
rows by order number and posts each order as a unit. `Order_Intake` is a TEMPORARY table created by the script on
its own connection (see Tables), so it is not one of the database's permanent tables and holds nothing after the run.
Alternative considered: `begin_order`, `add_order_line`, `finish_order` calls on one connection. Rejected because
a half-finished order is easy to leave behind and it is harder to run by hand.

**Files**
- `sql/orders.sql`: the stored procedures, loaded when the server starts and by `db:reset`.
  `process_order_intake(company, actor)` does what checklist 4A asks for each order in `Order_Intake`:
  rejects a duplicate order number, a missing, archived or unavailable item, a quantity outside 1 to 999, a future
  time, an item repeated inside the same order (`Order_Item` is keyed by order and item) and not enough
  ingredients (counted across all lines of the order together); works out the total; saves the order as
  Processing; takes the ingredients out by recipe (oldest expiry first, expired batches skipped, g to kg and
  ml to L converted) with one stock movement per batch; updates menu availability. Each order is its own
  transaction, so one rejected order leaves nothing behind and the others still go through. A rejection is
  written to the intake row with the checklist's message.
  `refresh_availability(company)` recalculates every menu item's availability (also called after restock,
  wastage, edit and void so availability is automatic everywhere).
- `sql/sample_orders.sql`: the script the button runs. It picks random *available* items from the signed-in
  company's own menu (the menu starts empty and is different for every company, so item ids cannot be written
  into the script), gives each order 1 to 3 different items, takes the next `ORD######` number, quantity 1 to 3,
  the item's current selling price and a time earlier today, inserts those rows into `Order_Intake` and calls
  `process_order_intake`. It can also be run by hand with the three variables set; the file starts with
  instructions.

**UI and server**
- The "+ Record new order" form and `POST /api/orders` are removed. The new button is labelled
  "Simulate incoming orders" and its dialog says it runs `sample_orders.sql`, so it is clearly a demo tool and
  not a data-entry form.
- Optional: a "View script" link that shows the SQL file read-only, which makes the "orders come in by SQL" point
  visible in a demo.
- Empty states: no menu items ("Add menu items with recipes first"); nothing can be made with current stock
  ("Restock first").
- Edit, void and "mark Completed" stay as buttons. They change to match the checklist: ingredients are taken
  when the order arrives, void returns them only if the order is still Processing, status `Edited`.

**Assumptions and limits**
- An order has one or more lines (several menu items), each a different item. The same item twice in one order is
  rejected rather than merged.
- Orders are stamped earlier today, because stock cannot be used before it was received and reports would show
  a negative opening quantity otherwise. Multi-day demo data would need a separate seed script.
- Stored procedures need MySQL or MariaDB with the CREATE ROUTINE privilege (XAMPP root has it). The files avoid
  features MariaDB lacks. First step is a small spike to confirm the driver can create a procedure from the file.
- Exact wording of the checklist's error messages: taken from the requirements documents in `YeoInventory_Docs`.
- A judgment call, accepted by the owner: the checklist says "no record new order button". This button runs a
  script rather than recording a typed order, is labelled as a demo tool, and says which script it runs.

## Plan (in order, no code started)

Each step ends with `npm run typecheck` and a manual check; no code is changed before approval.

1. **Spike and schema.** Confirm procedures can be created from a file, and that one can read a TEMPORARY table
   created before the call. Align `schema.sql` with the drift table, add the shared `Category` table (and its
   `Audit_Log` entry), then rebuild with `db:reset` only after the two-step confirmation in decision 4.
2. **Order intake in SQL.** `sql/orders.sql`, `sql/sample_orders.sql`, `POST /api/orders/sample`, the button and
   dialog, removal of the record form. Order and PO number formats, `Edited` status, new deduction timing,
   several lines per order.
3. **Orders page rules.** Owner or administrator only for edit and void, confirmation before void, archive action,
   daily sales record for a chosen date, edit rollback, voided orders out of reports.
4. **Ingredients and menu.** Lists of categories and storage locations that start empty, kept in the shared
   `Category` table (add, rename, delete when unused), optional expiry, unit lock, archive blocks, 8 wastage reasons, stock count screen, skip expired
   batches, location filter, full movement history, automatic availability, 30 line recipe cap.
5. **Suppliers.** Automatic Draft POs grouped by supplier, manual PO, edit Draft or Rejected, receive with quantity
   and expiry per line, update unit price, cancel with reason and confirmation, restore, status and supplier
   filters, lead time 0 to 90, contact person rule.
6. **User module.** Nodemailer for passcode, reset and email change; real reset token; Google registration;
   confirm password and success message; delete company account; profile and password change for every role;
   staff without email; server-checked device enrolment; role dashboards (Role access).
7. **Reports.** Saved report list with filters, Groq AI insight with template fallback (AI insight section),
   "No data" message, wasted quantity, PDF, no archive. Date-range generation open to the owner and administrator.
8. **Across all modules.** Server-side role checks and the nav, address and bell rules in Role access (small, and
   can be done earlier if wanted), field errors in the requirement wording, success messages,
   confirmations, "No ... found" states.

## Changes made before the build (2026-12-09)

| File | Change | Contains a secret |
| --- | --- | --- |
| `FEATURE_GAP_ANALYSIS.md` (this file) | Created and kept up to date | No |
| `.env.example` | Added a Groq section: `GROQ_API_KEY=` (empty) and `GROQ_MODEL=` (empty) with comments | No |
| `.env` | Created with `GROQ_API_KEY` and `GROQ_MODEL=openai/gpt-oss-20b`. Ignored by `.gitignore`. Never copy it | **Yes, the Groq key** |

At that point no file under `server/`, `client/`, `shared/` or `schema.sql` had been touched and the database had not been reset.

## Build record (2026-12-10)

The owner approved the plan on 2026-12-10 and the whole checklist was built the same day, one commit per module,
on the branch `feature/checklist` (merged into `main`).

| Commit | Area | What it delivered |
| --- | --- | --- |
| `209e26e` | Database | `schema.sql` rebuilt on the data dictionary: 19 tables (the 15 dictionary tables, the shared `Category` list, `order_intake`, `notifications`, `sessions`), the drift table above fixed (ORD and PO numbers, one PO `Reason`, lead time 0 to 90, optional expiry, no staff email, `Edited`, no report archive), and one rule set in `shared/` for the browser and the API |
| `f42f6d3` | 1. User | Emailed 6-digit passcodes (SMTP; shown on screen when no mail server is set), Google registration and sign-in, device enrolment with the company code and PIN sign-in for general staff, lockouts and unlock, forgot and change password, staff accounts, profiles for every role, close the company account |
| `a52f40f` | Roles | Each role's own pages, nav and dashboard, with the same rules checked by the API (403 with a plain message) |
| `1260469` | 2. Ingredient | The company's own categories and storage locations, expiry status, optional expiry, unit lock, archive rules, wastage per batch with a reason ("Others" needs a description), stock count with a correction, full movement history, alerts |
| `94e9001` | 3. Menu | Automatic availability (the manual toggle is gone), ingredient breakdown with stock on hand and the ingredient that is short, 30 line recipe cap |
| `2b41f5d` | 4. Order | Orders come in from the till through `order_intake` (checked every 10 seconds, with the checklist's rejections), five statuses, edit and void rules with stock returned, archive, daily sales record, Send sample orders button and `sql/sample_orders.sql` |
| `c5e350c` | 5. Supplier | Automatic draft purchase orders grouped by supplier with the suggested quantity worked out, manual purchase orders, submit, approve or reject, receive quantity and expiry per line (new batch, stock, unit price), cancel with a reason, supplier archive rules |
| `25eae13` | 6. Report | Weekly, monthly and yearly reports filed at 12:00 AM, date range reports and remarks by the business owner, report list with filters, Groq trend insight with the template fallback, PDF |
| `49c4545` | Docs | README, CLAUDE.md and this file describe the app as built |

**Deployed** to the live site the same day: RDS snapshot `before-checklist-2026-12-10` first, then the cloud database was rebuilt
for the new schema (it held no business data), the Groq settings were added to SSM and `main` was deployed (details in
[DEPLOYMENT.md](DEPLOYMENT.md#deployment-record-2026-12-09-region-ap-southeast-2)).

**Checked:** `npm run typecheck` and `npm run build` clean; an end-to-end API smoke test (62 checks across the six modules and the
three roles) passed on a fresh local database and again against the live site, whose database was then rebuilt empty; 23 further
checks of the list, feed, archive, purchase order and report rules passed locally; the post-deploy check passes.

### Role access as built

The table under Role access above was the proposal. Where the checklist names a role, the checklist won:

| Area | Business owner | Administrator | General staff |
| --- | --- | --- | --- |
| Dashboard | Owner view | Admin view | Staff view (no money figures) |
| Ingredients | Everything | Everything | Record deliveries, wastage and stock counts |
| Menu | Everything | Everything | View |
| Orders | View, complete, edit, void, archive, sales feed | Same as the business owner | View and complete |
| Suppliers and purchase orders | Everything except make, edit and submit a purchase order; alone approves or rejects | Everything except approve and reject; alone makes, edits and submits | The supplier directory only, to look suppliers up (no purchase orders, prices or audit trail) |
| Reports | View, date range reports, remarks | View | No access |
| Audit trails | Yes | Yes | No |
| Staff, company | Yes | No | No |
| Own profile and password or PIN | Yes | Yes | Yes |

The three assumptions were settled by the approval: remarks are owner-only; general staff keep the daily stock work in
Ingredients and view the Menu; general staff may complete orders. The Suppliers and Audit trails rows were tightened on the evening of
2026-12-10 (`c9bb8c8`, `a060f68`, `6ee0fb4`; see the second round below).

### After the build (2026-12-10)

| Commit | Change |
| --- | --- |
| `6215eeb` | Groq now really writes the insight. The reasoning model used its whole 220 token budget on reasoning, so the answer came back empty and every report silently used the template. It now asks for low reasoning effort with the reasoning left out of the reply, and allows 1024 tokens |
| `c6fa13b` | The post-deploy check follows the sign-up form with its confirm password step |
| `de58971` | Every popup is solid, at the owner's request: the page behind no longer shows through dialogs, the ingredient panel, toasts, menus, tooltips and the phone code list |
| `c052179` | Menu: small hint text such as "Add a category first · Manage categories" shows at its intended size |
| `7ad995f` | A popup can open over a popup (`Layer`): Manage categories and Manage locations open over the Add ingredient form instead of replacing it, so nothing typed is lost |
| `2b0a111` | Menu: a new ingredient can be added from the Add menu item popup. The search list offers "+ Add “…” as a new ingredient" and a note under the recipe offers the same; the new ingredient goes straight into the recipe line. Manage categories in that popup opens over it too |
| `e3ffa6c` | Profile: the business owner can save their name and email again. The check for an email already in use still read `General_Staff.Email`, which the rebuild removed, so every save failed |
| `09788a3` | Profile: a business type typed under "Others" follows the registration rule (letters and spaces); the profile page had let "&" through and refused accented letters |

Each was deployed and checked; the popup work was also driven in a headless browser (17 checks). The two profile fixes
turned up while checking the data dictionary against the code (below) and went live with `d48458f`.

### Data dictionary and ERD (2026-12-10)

`ERD_DBDL_Data_Dictionary (updated 2026-12-10).docx`, in the documents folder beside this repository (the original is
kept), now matches `schema.sql` and the rules the API enforces:

- The ERD (figure 2.6.1) shows all 19 tables: `Category` beside Business_Owner, and `order_intake`, `notifications` and
  `sessions` in a dashed box as technical support tables. The DBDL lists them, and the data dictionary gains sections
  3.1.2.16 to 3.1.2.19 in the same format as the others.
- 36 cells of the 15 original tables now say what the system does. Categories and storage locations come from the
  `Category` list. Menu availability is automatic only. Quantities go up to 9,999,999.999. Edit, void and purchase order
  reasons are 2 to 255 characters, remarks 1 to 500. `Trend_Insight` is TEXT and always filled. Audit values are JSON,
  with a password or PIN written as "••••". A locked administrator is also unlocked by a password reset by email, and a
  general staff PIN reset alone does not unlock the account.

### After the build, second round (2026-12-10 evening to 2026-12-11)

The 49 commits after `d48458f` went live together on 2026-12-11 at 08:27 (Malaysia time) as `153d74a`, and the live site was checked the same
morning ([DEPLOYMENT.md](DEPLOYMENT.md#check-of-2026-12-11-the-latest-code-is-live)). 43 of them change the app (`8e54cf1`, 21:42 on 2026-12-10,
to `153d74a`, 00:04 on 2026-12-11) and are grouped below; the other 6 are documents. Many come from a change list: its item numbers (A1, A3, A4, D, FC1 to
FC6) are in the commit messages, and the list itself is not in this repository.

| Commits | Change |
| --- | --- |
| `801902b`, `66f3cd1`, `10cb5a3` | **Usage forecast (FC1 to FC6).** Each active ingredient gets a usage forecast, worked out in the nightly job and kept for 24 hours: the standard rule (twice the minimum, less the stock) under 14 days of usage history, a weekday average from 14 to 119 days, and from 120 days a seasonal ARIMA (the `arima` package), kept only when it beats the weekday average by at least 5 % on the last 28 days. A suggested line is the forecast over the supplier's lead time plus 7 days, plus a safety buffer, less the stock, and never less than the standard rule. The system's draft purchase orders and the Suppliers page use the same quantity, and the page shows the working and the method. No request waits for ARIMA |
| `c9bb8c8`, `a060f68`, `6ee0fb4`, `80c983e` | **Roles.** Only an administrator makes, edits and submits purchase orders; the business owner reviews them (approves or rejects). General staff get the Suppliers tab as a look-up directory and never see purchase orders. Audit trails answer only the business owner and administrators. `80c983e` fixes a route order that had refused every Update stock save by general staff |
| `7b319c2`, `bc3c206`, `16c0b45`, `153d74a` | **Receiving purchase orders.** One function (`server/receive.ts`) serves the Suppliers page and the ingredient's Update stock ("Receive now" cards, business owner and administrators only). Each line is received once, the order shows "1 of 3 items received", and a received line no longer counts as on order. A partly received purchase order can no longer be cancelled: the rest is received instead, with 0 for what did not come |
| `f6c7dd0` | **Database.** Supplier emails are kept in lower case by the database too (the CHECK `su_email_lower`; 111 CHECK constraints in all). A database made before this gets the rule when the service starts, after its old emails are lower-cased (`setupDatabase()`), so no SQL file is needed |
| `649326a`, `53fc2f1`, `eb22fbc`, `8287032` | **Audit trail.** Wastage, stock counts and deliveries now appear in it; the Ingredients and Menu audit trails open as full pages like Suppliers, and the cards use the full width |
| `8ef1960`, `10b5cbf`, `8872d30`, `6525dd7`, `b5ecef6` | **Text rules, in the browser and on the server (A1).** One space between words and none at the ends ("  Ah   Huat  " is saved as "Ah Huat"), duplicate names compared after cleaning, phone numbers drop spaces and dashes and count digits only, the supplier email shows in lower case, lead time takes two digits, and clearer supplier name and contact messages without the hidden 100 character cut |
| `11babc5`, `b10c7eb`, `d32aeb7`, `f9803df`, `597253b`, `48eef38`, `8e54cf1` | **Messages.** Quantity, price and cost boxes accept typed text, so letters get the right message instead of "is required"; the last red toasts now show under their field (A3); wastage has one message and starts on the batch that expires first; Manage categories and locations show errors under the row and keep a refused rename; no false "already exists" after a successful save (A4) |
| `185f72d`, `fc95083`, `c1d1d3e`, `498cd32`, `d60b433` | **Inputs.** A form with unsaved changes asks "Discard your changes?"; Category, Supplier and Storage location are search boxes (`Combo`); one `DatePicker` for the twelve date boxes (dd/mm/yyyy); every dropdown opens on a real value (D) |
| `6f1c889`, `bf47d19`, `e3c6f21`, `003d2e8`, `ffa3d25`, `8bf2576`, `86f9d3a`, `d213240`, `8212b45`, `14882bd` | **Wording and layout.** "Inventory" instead of "register" in the ingredient texts; internal IDs hidden on the Suppliers and Ingredients pages; batches shown as "Batch #n" per ingredient with used-up ones hidden; no picture placeholder on menu cards; the grey sentence under a page title stays on one row; chart hours read 8am, 10am, 12pm; more space under the password rules; a circular arrow on Restore supplier; "Manage categories" on its own row |

### Bug fixes (2026-12-11)

A second list from the owner (BUGFIX_v2, not in this repository; its item numbers are in the commit messages). All of it is live:
X1 first, the rest as `203ec6f` (with `sql/fix_nt_link.sql`), then `cf36b87`; see
[DEPLOYMENT.md](DEPLOYMENT.md#deployment-record-2026-12-09-region-ap-southeast-2).

| Commits | Change |
| --- | --- |
| `b783d19` | **N1. Approving a purchase order works again.** The "PO… was approved" alert links to `/suppliers?po=…`, which the `nt_link` CHECK refused, so the insert failed and the approval was rolled back. The rule now allows one `?name=value` part (`schema.sql`, `setupDatabase()` on start, `sql/fix_nt_link.sql`), and `notify()` checks a link before writing it and falls back to the page, so an alert can never undo an action again |
| `36951d7`, `dc7a1e4`, `612109c` (on `main` as `b9aef40`, `aee24d2`, `2a97683`) | **X1. Popups over a form read normally.** "Discard your changes?" has one shared stylesheet (`discard.css`): it never scrolls sideways, its text wraps, its two buttons are equal and its title is no longer grey on Ingredients. The Ingredients page's `.sub` rule no longer reaches the Manage categories and Manage locations popups |
| `c9744d7`, `644e4d8`, `347b47c`, `f0b3a39`, `a7e5751`, `9637b98`, `7a83911` | **DD1 to DD7. Nothing is pre-selected.** The dropdowns in forms are search boxes (`Combo`) that start empty on Add: Category, Supplier and Storage location on Add ingredient; From batch and Reason on Record wastage (this reverses the earlier start on the batch that expires first and on "Expired"); Supplier and the item lines on a new purchase order, which opens blank; Payment terms on Add supplier; Category and the recipe units on Add menu item. Saving with an empty box shows "Choose …". The list filters on Ingredients, Suppliers and Orders are search boxes too, and an empty box means no filter. This replaces the earlier rule that every dropdown opens on a real value (D) |
| `ed1a7fc` | **DT1. Date boxes.** Typing builds dd/mm/yyyy (the slashes go in by themselves, a day stays 01 to 31 and a month 01 to 12), and a pasted 11/12/2026, 11-12-2026 or 11122026 is accepted |
| `ef8d512` | **BT1.** Every batch table has the same fixed column widths, so the columns line up under each ingredient |
| `7464c8a` | **NB1.** The notifications popup keeps one width: a long title ends in "…", the body takes at most two lines, and the full text is in the tooltip |
| `037c609` | **BG1.** The Suppliers page has the same background as the other pages |
| `360359a`, `cf36b87` | **PH1. Lists inside popups.** A search box or phone country list near a popup's bottom made the popup scroll and covered Cancel / Save. PH1 made the popup taller while the list was open; `cf36b87` replaced that, because the popup jumped in size. Now the popup never changes: the list opens under its box when it fits, otherwise above it, and when neither side holds it, it opens on the roomier side and gets shorter, so only the list scrolls |
| `8bb5a3a` | **AI1.** The AI insights text uses the full width of its card on the Dashboard and Reports |

### UI description screenshots (2026-12-11)

`docs/Yeo Inventory UI Description.docx` now has a screenshot of the app in each figure's frame: 229 figures, taken from a local
copy of the app with demo data. That copy ran the code of `dc7a1e4` (N1 and X1, before DD1 to AI1 and `cf36b87`), so where those
fixes changed a screen the picture shows it as before: dropdowns that open on a value, "All …" filter dropdowns, the Suppliers page
without its background, the shorter AI insight line and the notifications popup before NB1.

The 22 figures of screens that version did not have were removed, and the rest renumbered so the section and figure numbers have no
gaps: the staff Join screen (14.1.11), Regenerate company code (14.9.4), Google's own account picker, and error messages for choices
that could not be left empty or that the app handles another way (a duplicate dish is merged into its line, an order has no status
field, the Approve button is never shown to an administrator). Since DD5, Payment terms can be left empty, so the two removed
"invalid payment terms" figures (Add and Edit supplier) could now be taken. The descriptions of the staff sign-in screen and the
Company section no longer mention a Join link or a Regenerate button.

## Still open (2026-12-10)

- **Email:** the SMTP settings (for example a Gmail address and app password) are not set. Until they are, the passcode is
  shown on screen, so anyone who can reach the site can register a company. Put them in SSM (README section 10).
- **Google sign-in:** done on 2026-12-12. The OAuth client exists and `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` are set in
  `.env` and SSM ([DEPLOYMENT.md](DEPLOYMENT.md#deployment-record-2026-12-09-region-ap-southeast-2)). If the client's consent screen is
  in *Testing*, only the Google accounts on its test user list can sign in.
- **Regenerate the Groq key and the Google client secret** after the assignment, since both were shared in the chat; then update `.env`,
  `/yeo/GROQ_API_KEY` and `/yeo/GOOGLE_CLIENT_SECRET`.
- **Mock-ups:** `design/` still shows what the checklist replaced (the availability toggle, the record order form, the
  status `Amended`). The checklist wins (CLAUDE.md).
- **Snapshot:** `before-checklist-2026-12-10` can be deleted once it is no longer wanted (it costs a little storage).

Rechecked against the live environment on 2026-12-11: the first three items are unchanged (SSM Parameter Store still holds no `SMTP_*` or Google
settings, the service log still says "no SMTP settings", and `GROQ_API_KEY` was last changed on 2026-12-10 at 01:31). The snapshot was not looked at.
