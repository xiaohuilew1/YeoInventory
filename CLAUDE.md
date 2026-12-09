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

## Tech stack

- TypeScript everywhere
- Backend: Node.js REST API
- Database: MySQL
- Frontend: any TS framework is fine (React preferred); port the mockup CSS as-is, can use CSS Tailwind

## Domain rules (from the mocks)

- Roles: Business owner (Pang) and staff — Administrator (Xiao), Cashier (Sean), Kitchen (Chris).
  Never use the word "manager"; say business owner or Administrator.
- Multi-tenant by company: registering creates a company + company code (YEO-XXXX);
  staff join with that code.
- Orders are recorded manually by staff (no POS integration).
- Every input applies 7 validation checks where sensible: format, existence (DB lookup),
  null, data type, size (char count), limit (single bound), range (two bounds).
  Error messages red, success messages green — copy them from the mocks.
- Audit trail per module: who did Add / Edit / Delete (orders: Cancel), newest first.
- Purchase order flow: suggestion → draft → submitted (Administrator) → owner approves or
  rejects (reason required) → confirmed → received. PDF view of each PO.
- Reports auto-generate at 12:00 AM (daily, weekly, monthly, yearly); the owner can also
  open any period from the builder. Reports include AI insight (advisory only) and an
  owner remark that is saved. Charts: bar / line / pie as shown in reports.html.

## UI rules

- Desktop web only, target 1440px. Light theme only.
- Apple-style monochrome glass design; font sizes only 9/11/13/15/16/18/22/28/42px,
  weights 400/600/700. Use the middle dot (·) as separator, never dashes, in UI copy.
- Report charts use the navy/blue/gold/green/red palette from reports.html.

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