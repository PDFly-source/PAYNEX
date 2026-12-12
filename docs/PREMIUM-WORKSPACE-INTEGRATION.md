# PAYNEX Premium Workspace — design integration report

The supplied design prototype (`PAYNEX — Premium Workspace`, 117 KB, 52 modules, dark navy + lime)
was used as the visual reference for a real console at `dashboard/workspace.html`, served by the
Worker at `/workspace` and linked from the admin navigation.

## What was built

- **Design system carried over verbatim in spirit**: navy `#080f20` canvas, panel gradients
  `#111f35 → #0e1b2f`, lime `#b9f477` accent, 20 px card radius, Manrope/Inter stack, 10 nav
  categories, icon rail, stat cards, badges, chips, sticky toolbars.
- **60 screens** (52 from the design + 8 new): every module is a real route (`#/module-id`), not a
  modal or a stub section.
- **Real authentication**: the prototype's 4-key demo lock screen was replaced with the Worker's
  `POST /api/admin/key-login` (64-hex admin key, HttpOnly `__Host-` cookie, 8 h session). The key is
  never stored in the page or in localStorage. Sign-out calls `POST /api/admin/key-logout`.
- **Navigation**: global module search, collapsible categories (persisted), quick-switch dropdown
  grouped by favourites/recent/all, pin/unpin favourites, recents, mobile drawer, ⌘K command palette,
  Alt+1…9 favourites, ⌘J quick switch, ⌘B rail toggle, `R` refresh, `Esc` dismiss, hash routing so
  back/forward and deep links work, active-screen highlighting.
- **Every table module**: live fetch, loading skeleton, empty state, error state with retry,
  client-side filter, column sort, pagination, row cap, and CSV export of exactly the rows shown.
- **Accessibility**: skip link, focus-visible rings, `aria-expanded`/`aria-selected`/`aria-modal`,
  labelled inputs, `aria-live` toasts, reduced-motion support.

## Screen wiring

| Backing | Modules |
| --- | --- |
| `/api/admin/overview` + `/api/admin/health` | Overview, Owner Dashboard |
| `/api/admin/merchants?status=` | Merchant Management, Merchant Overview, Merchant Profile, Team & Access, API Management, Device & Security Controls, Multi-Store & Branch Manager |
| `/api/admin/audit` | Security & Audit, Activity & Audit History, API Logs & Diagnostics, Notifications, Payment Recovery & Reminders (filtered), Transactions/Orders (audit trail) |
| `/api/admin/reconciliation` | Reconciliation, Bank Reconciliation, Settlement & Payout Tracker |
| `/api/admin/risk-flags` | Risk & Fraud Rules, Fraud Review Queue |
| `/api/admin/kyc-documents` | Compliance & KYC Vault |
| `/api/admin/mode-onboarding` | Merchant Onboarding & Readiness, Collection Configuration |
| `/api/admin/billing/invoices`, `/api/admin/billing/journal/verify` | Invoices, Receipts & Tax Details, Billing & Subscriptions, Tax & Financial Insights |
| `/api/admin/commercial-settings` | Admin Control Center, Settings, Pricing & Plan Builder, Release & Feature Controls |
| `/api/admin/sessions` | Session Management |
| `/api/admin/verification-attempts` | LocalProof, Payment Verification |
| Existing hardened pages | UPI Collection, Payment Links, QR & UPI Intent, Checkout Studio, Merchant Workspace, Developer Workspace |

## Capability-gated screens (13)

These render an explicit "capability not implemented in the backend" panel rather than fake data:

Products & Services, Customers, Discounts & Coupons, Issues & Support, Merchant Integrations,
Customer Support Inbox, Storefront & Checkout Branding, Webhook Management, Webhook Delivery Center,
Payment Disputes & Evidence, Device Fleet, **UPI Mandate & Autopay**, **Customer Loyalty & Rewards**.

Each names the missing schema/API. Building them needs new migrations and, for mandates, provider
onboarding — not a UI change.

## Deliberate limits

- **Read-only by default.** Merchant creation, key issuance, duplicate-merchant archive, commercial
  settings edits, session revocation and invoice generation are production writes; their controls are
  absent or disabled with an explanation. Writes need an explicitly authorized release.
- **No fabricated confirmation.** Payment states stay `pending` until an authorised provider or owner
  attestation; `bank_verified` never flips in the UI; the ledger is never presented as a bank balance.
- **No secrets in the page.** The admin key lives only in the password field until submitted.
- **Counts, not invented rows.** Where the admin API exposes counts and audit events but no row list
  (transactions, orders), the screen says so instead of synthesising rows.

## Verification

- `node --check` on the inline script: clean; `scripts/validate-pages.mjs` now covers 12 pages
  including all Worker-served surfaces, and asserts the workspace keeps its real login endpoint and
  the eight new modules.
- Headless Chrome render harness with a stubbed `fetch`: 60 unique nav routes, 10 categories,
  10 overview cards, active highlighting, lock screen dismissed after session check.
- Responsive metrics: 1440 px → 5 card columns, no page-level horizontal overflow; 820 px and 500 px →
  sidebar off-canvas, hamburger visible, 3 and 2 card columns, zero page overflow. (Headless Chrome
  will not render below 500 px, so 390 px is verified by CSS breakpoint inspection, not pixels.)
- Worker regression suite: 234/234 passing.

## 11. Backend completion for the previously gated modules — 12 December 2026

Migration `0038_premium_modules.sql` (additive, idempotent, applied by the staging and guarded production
deployers) adds nine tables: `merchant_customers`, `merchant_discounts`, `support_tickets`,
`support_messages`, `merchant_branding`, `merchant_integrations`, `upi_mandates`, `loyalty_accounts`,
`loyalty_points_ledger`, with six supporting indexes. No existing table is altered.

New owner API surface, all under `/api/admin/premium/*`, all requiring the existing admin authentication:

| Module | Routes |
| --- | --- |
| Customers | `GET/POST /customers`, `PATCH /customers/:id` |
| Catalogue | `GET/POST /products`, `PATCH /products/:id` (offer_catalog) |
| Discounts | `GET/POST /discounts`, `PATCH /discounts/:id` |
| Support inbox | `GET/POST /support/tickets`, `GET/POST/PATCH /support/tickets/:id` |
| Disputes | `GET /disputes`, `POST /disputes/:id/evidence` |
| Webhooks | `GET /webhooks`, `PATCH /webhooks/:id` |
| Device fleet | `GET /devices`, `POST /devices/:id/revoke` (typed confirmation) |
| Branding | `GET/PUT /branding` |
| Integrations | `GET/POST /integrations`, `PATCH /integrations/:id` |
| Mandates | `GET /mandates`, `POST /mandates` (refused while no adapter is configured) |
| Loyalty | `GET /loyalty`, `POST /loyalty` (points only) |
| Settlement | `GET /settlements` (derived, read-only) |
| Summary | `GET /summary` |

Every write appends an `audit_logs` row with actor, action (`premium.*`) and a metadata payload that
contains no credentials, document bodies or notification text. Integration config rejects any key that
looks like a secret. Device revocation requires the literal `REVOKE` confirmation.

Safety invariants enforced in code and asserted by `worker/test/premium-modules.test.js`:

- no premium route can write to `transactions`, `orders`, `payment_attempts`, `payment_links`,
  `ledger_journals`, `ledger_entries` or `merchant_payment_confirmations`;
- `bank_verified` is never set and `/settlements` reports `bank_verified_supported: false`;
- `/settlements` states `paynex_holds_funds: false` and `ledger_equals_bank_balance: false`;
- loyalty balances are points, reported with `stored_value: false`, and cannot go negative;
- UPI mandate creation returns `503 provider_not_configured` with `rows_written: 0` until a mandate
  provider adapter exists.
