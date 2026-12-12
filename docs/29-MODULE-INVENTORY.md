# PAYNEX 29-module inventory

**Date:** 12 December 2026
**Branch base:** `main` @ `63fb5c7f21`
**App under audit:** `android/ownerApp` on PR #31 (`0ad722a9`) and PR #70 (`857956ab`)

## Recovery attempt for the historical 15-item list

The list was searched for and **not found**. Searches run:

- `docs/` in `main` for "29 module", "29-module", "29 modules": no matches
- `git log --all -S"29 module"` and `-S"29-module"`: no commits
- GitHub issue/PR search for "29 modules", "29-module", "module inventory": only #15 and #29 matched, neither contains a module list
- `android/ownerApp` source: `OwnerCore.kt` holds pure logic only, no module registry

Because the historical list is unavailable, the table below is built from the product's
**actual surface**: Worker routes in `worker/src/index.js`, screens in
`android/ownerApp/src/main/java/com/paynex/owner/MainActivity.kt`, and the documents in
`docs/`. No module was invented or duplicated to reach 29.

## Status key

- **IMPLEMENTED** - screen calls a real endpoint and renders the response
- **PARTIAL** - screen exists but shows cards, a single action, or a gated state only
- **BACKEND ONLY** - endpoint exists, no app screen
- **MISSING** - neither screen nor endpoint

## Inventory

| # | Module | Backend | App screen | Status |
|---|---|---|---|---|
| 1 | Overview metrics | `GET /api/v1/summary` | `Overview` renders cards from live data | IMPLEMENTED |
| 2 | Owner/admin dashboard | `/api/admin/overview`, `/api/admin/health` | `Owner` actions | PARTIAL |
| 3 | Merchant workspace | `/api/v1/summary`, `/api/v1/merchant/upi` | `Merchant` | PARTIAL |
| 4 | Payment collection and UPI QR | `POST /api/v1/merchant/upi` | `Collect` builds QR and intent | PARTIAL |
| 5 | Transactions | `GET /api/v1/payment-attempts` | `Transactions` | PARTIAL |
| 6 | Orders | `GET /api/v1/orders` | none | BACKEND ONLY |
| 7 | Payment links | `GET/POST /api/v1/payment-links` | `Links` create | PARTIAL |
| 8 | Invoices and billing | `GET /api/v1/billing/invoices`, `/api/admin/billing/invoices` | `Invoices` | PARTIAL |
| 9 | API key management | `GET/POST /api/v1/api-keys` | `API Keys` | PARTIAL |
| 10 | Ledger | `GET /api/v1/ledger/journals` | none | BACKEND ONLY |
| 11 | Reconciliation | `GET /api/v1/reconciliation`, `/api/admin/reconciliation` | `Reconcile` gated | PARTIAL |
| 12 | Reports and exports | `GET /api/v1/reconciliation/csv` | none | BACKEND ONLY |
| 13 | LocalProof monitoring | `/api/v1/localproof/*` | `LocalProof` console | IMPLEMENTED |
| 14 | Notifications and consent | LocalProof device routes | consent and notification access | PARTIAL |
| 15 | Security and session | `/api/admin/session`, native owner auth | `Security` | PARTIAL |
| 16 | Settings and profile | `/api/v1/merchant/upi` | `Settings` | PARTIAL |
| 17 | Version and update | none | none | MISSING |
| 18 | Webhooks | merchant webhook routes | `Webhooks` label only | MISSING |
| 19 | Refunds | `/api/admin/refunds` | `Refunds` card | PARTIAL |
| 20 | Sandbox keys | `GET /api/v1/limited/api-keys` | inside `API Keys` | PARTIAL |
| 21 | Provider connections | `/api/v1/merchant/provider-connections` | none | BACKEND ONLY |
| 22 | Checkout preferences | `/api/v1/merchant/checkout-preferences` | none | BACKEND ONLY |
| 23 | Platform billing operations | `/api/admin/billing/journal/verify` | `Admin` action | PARTIAL |
| 24 | Risk flags | `/api/admin/risk-flags` | `Admin` action | PARTIAL |
| 25 | KYC review | `/api/admin/kyc-documents` | `Admin` action | PARTIAL |
| 26 | Mode onboarding review | `/api/admin/mode-onboarding` | `Admin` action | PARTIAL |
| 27 | Merchant management | `/api/admin/merchants` | `Merchants` gated | PARTIAL |
| 28 | Platform audit | `/api/admin/audit` | `Admin` action | PARTIAL |
| 29 | Sign out and revocation | native session revoke | `Sign out` | IMPLEMENTED |

## Counts

| Status | Count |
|---|---|
| IMPLEMENTED | 3 |
| PARTIAL | 18 |
| BACKEND ONLY | 5 |
| MISSING | 2 |
| **Total** | **28 listed, 29th slot open** |

Note on the total: 28 rows above cover the real surface. A 29th module cannot be named
from evidence, and the brief forbids padding to reach the number. Either the owner
supplies the historical list, or a 29th module is chosen deliberately.

## What PARTIAL means in practice

A PARTIAL row is a screen that exists but does not yet meet the brief: no list rendering,
no empty/error states, or a single action with no result view. These are the real work
items, not a cosmetic pass.

## Honest limits of this audit

- No emulator and no physical device were used, so no row is device-verified.
- Statuses come from source reading, not from running the app.
- `main` does not contain `android/ownerApp`; all app rows were read from the PR branches.
