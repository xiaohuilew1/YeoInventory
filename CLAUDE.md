# Yeo Inventory

A web-based food inventory management system for small Malaysian restaurants (SMEs).
Demo tenant: **Pang Mamak** kopitiam. Owner: **Pang** (pang@pangmamak.com).

## Project scope: mini project / assignment

This is a mini project for an assignment, not production software. Keep that in mind in everything you do:

- Do not aim for production-grade execution or infrastructure. Choose the simplest thing that works
  (no high availability, multi-AZ, auto-scaling, WAF, monitoring stacks, IaC frameworks or similar extras unless asked).
- Keep testing minimal. Do not add many or large tests, test frameworks or CI pipelines, and do not run long or
  repeated test suites. One quick smoke check of what you changed is enough, so the project stays light and runs fast.
- Keep every command, build and verification short. Ask before doing anything heavy, slow or expensive.

## Source of truth: the design/ folder

`design/` contains 7 finished high-fidelity HTML mockups. They are the UI spec —
match them exactly (layout, copy, spacing, colors, interactions), do not redesign:

- `design/login.html` — sign in (email + password + 6 digit code), register with
  company setup (name, type, phone, address), staff join via company code, forgot password
- `design/dashboard.html` — overview tiles, AI insights, activity
- `design/ingredients.html` — ingredient register: search, filters, add/edit/archive,
  stock adjust, batches with expiry, audit trail
- `design/menu.html` — dish cards with availability toggle, recipes (ingredients per dish),
  categories, archive, audit trail
- `design/orders.html` — staff-recorded customer orders, statuses
  (Processing / Completed / Amended / Voided / Archived), edit with item add/remove, audit trail
- `design/suppliers.html` — restock suggestions, purchase orders grouped by status with
  PDF view + owner approve/reject, supplier directory, audit trail
- `design/reports.html` — analytics page + report builder (3 report types ×
  weekly/monthly/yearly/date range) rendering printable PDF-style reports with charts

Each mock is self-contained (CSS + mock JS in one file). The mock JS shows the intended
behavior: validation messages, toasts, modals, state changes. Re-implement that behavior
against a real backend.

Where the mocks and `YEO INVENTORY FEATURE CHECKLIST.txt` (one folder above this repository) differ, the
checklist wins: it was built in full in December 2026 (see FEATURE_GAP_ANALYSIS.md). The domain rules
below describe the app as built.

## Tech stack

- TypeScript everywhere
- Backend: Node.js REST API
- Database: MySQL
- Frontend: any TS framework is fine (React preferred); port the mockup CSS as-is, can use CSS Tailwind

## Domain rules (from the mocks)

- Roles: Business owner (Pang), Administrator (Xiao) and general staff (a position such as
  Cashier or Kitchen). The business owner creates every staff account. Business owner and
  administrators sign in with email + password + 6-digit emailed passcode (or Google); general
  staff pick their name and enter a 6-digit PIN on a device enrolled with the company code.
  General staff see Dashboard, Ingredients (daily stock work: deliveries by hand, wastage, stock counts), Menu (view), Orders (view and
  complete), Suppliers (a look-up directory only: no purchase orders, prices or audit trail) and Profile. Never use the word
  "manager"; say business owner or Administrator.
- Multi-tenant by company: registering creates a company + company code (YEO-####), used to
  enrol a device for general staff sign-in.
- Orders come in from the till through the sales feed (the order_intake table; see
  sql/sample_orders.sql). There is no "record new order" form. Statuses: Processing /
  Completed / Edited / Voided / Archived. Ingredients are deducted when an order is taken in.
- Menu availability is automatic (recipe and usable stock); there is no manual toggle. A recipe ingredient that is not
  in the register yet can be added from the Add menu item popup (the Ingredients page's form opens over it).
- Every input applies 7 validation checks where sensible: format, existence (DB lookup),
  null, data type, size (char count), limit (single bound), range (two bounds).
  Error messages red, success messages green — copy them from the mocks.
- Audit trail per module: who did Add / Edit / Delete, with old and new values, newest first. Only the business owner and
  administrators can open it.
- Purchase order flow: low stock → automatic draft (one per supplier), or a draft made by
  hand → submitted → business owner approves or rejects (reason required) → Approved →
  Received (quantity and expiry per line, once per line, from the Suppliers page or the ingredient's Update stock).
  Only an administrator makes, edits and submits purchase orders; only the business owner approves or rejects them.
  Cancel with a reason any time before anything on the PO is received. PDF view of each PO.
- Suggested order quantities come from a usage forecast per ingredient (server/forecast.ts, shared/forecast.ts), worked out in the
  nightly job: under 14 days of usage history the standard rule (twice the minimum, less the stock), 14 to 119 days the weekday
  average, 120 days or more a seasonal ARIMA that is kept only when it beats the weekday average. The quantity is the forecast over
  the supplier's lead time plus 7 days, plus a safety buffer, less the stock, and never less than the standard rule. The Suppliers
  page shows the working and the method beside each suggestion. A request never waits for ARIMA.
- Reports: the system files weekly, monthly and yearly reports at 12:00 AM after each period
  ends; the business owner also generates date range reports and adds remarks. Each report has
  an AI trend insight (Groq, advisory only; a template when Groq doesn't answer) and charts:
  bar / line / pie as shown in reports.html. Reports are never deleted.

## UI rules

- Desktop web only, target 1440px. Light theme only.
- Apple-style monochrome glass design; font sizes only 9/11/13/15/16/18/22/28/42px,
  weights 400/600/700. Use the middle dot (·) as separator, never dashes, in UI copy.
- Report charts use the navy/blue/gold/green/red palette from reports.html.
- Popups are solid, never see-through glass (the owner rejected translucent popups): dialogs and side panels `#f2f3f6`
  with lighter fields inside, toasts, menus, tooltips and pickers white.
- A popup opened from inside a popup opens over it with `Layer` (client/src/ui.tsx) and never replaces it, so nothing
  typed is lost. Escape and a click outside close only the top one.
- On Ingredients, Menu, Orders and Suppliers, choices in forms are search boxes (`Combo`) that start empty on Add, with nothing
  pre-selected; saving an empty one shows "Choose …". Their list filters are search boxes too, and an empty box means no filter.
- A list that opens inside a popup goes through `fitList` (client/src/fitList.ts): it never resizes or scrolls the popup. It
  opens under its box, or above it when there is no room, and only the list gets shorter.
- Each page loads only its own stylesheet: a class used on a page, or by a shared component it shows, must be defined in
  that page's CSS.

## How to work

- Build module by module in this order: auth/company → ingredients → menu → orders →
  suppliers → reports → dashboard. Get one end-to-end before the next.
- Seed the database with the demo data visible in the mocks (dishes, ingredients,
  suppliers, orders) so the app loads looking like the mockups.

- Do NOT seed demo data. Every page loads 100% from the database and starts
  empty, with a proper empty state. Data only enters through the UI.
- Deploying to the cloud: the flow is local change → commit → GitHub → `npm run deploy`
  (the server pulls from GitHub). Read README.md first, and never push, deploy or change
  AWS without the owner's approval. Never commit secrets (this repository is public).
  DEPLOYMENT.md holds the background (why this design, account limits, options ruled out,
  optional hardening); README.md wins if the two differ.