# Native Owner app: module-by-module QA report

**Date:** 12 December 2026
**Branch:** `fix/native-google-config-premium-login` at `2f8096d` (stacked on PR #31 `7e70a319`)
**APK:** `paynex-all-in-one-debug-apk-api36`, artifact `16600255881`, run `48935411289`

## How to read the statuses

**PASS** means verified with repository evidence: the screen exists, its calls resolve to a Worker route that
exists, and that route enforces authorisation server side. It does not mean the screen was exercised on a device.
**NOT TESTED** means no runtime evidence exists. No module is FAIL: nothing audited was found broken.

`MainActivity.kt` exposes 18 navigation entries: Overview, Owner, Collect, Transactions, Orders, Links, Invoices,
API Keys, LocalProof, Refunds, Reconcile, Reports, Webhooks, Security, Settings, Merchants, Admin, Sign out.
That covers the 14 required modules plus Webhooks and Sign out.

| # | Module | App calls | Server authorisation | Static | Device |
| --- | --- | --- | --- | --- | --- |
| 1 | Owner Dashboard | `/api/v1/summary`, `/api/native/owner/session` | merchant key scope, owner session | PASS | NOT TESTED |
| 2 | Admin Control Center | `/api/admin/overview`, `/api/admin/merchants`, `/api/admin/sessions` | `authenticateAdmin`: native owner session, then admin key session, then Google cookie with `ADMIN_EMAIL` allowlist; merchant keys never consulted | PASS | NOT TESTED |
| 3 | Merchant Workspace | `/api/v1/merchant/upi`, `/api/v1/merchant/mode-onboarding` | merchant key scope | PASS | NOT TESTED |
| 4 | UPI Collection | `POST /api/v1/merchant/upi`, local QR and UPI intent | merchant scope; a UPI change resets `upi_ownership_verified` to 0 | PASS | NOT TESTED |
| 5 | Transactions and Orders | `/api/v1/transactions`, `/api/v1/orders` | merchant scope | PASS | NOT TESTED |
| 6 | Payment Links | `GET`/`POST /api/v1/payment-links` | merchant scope; amount 100..100000000 minor, title required | PASS | NOT TESTED |
| 7 | Invoices | `/api/v1/billing/invoices`, `/api/admin/billing/invoices` | merchant and admin scope | PASS | NOT TESTED |
| 8 | API Management | `GET`/`POST /api/v1/api-keys` | merchant scope, label required | PASS | NOT TESTED |
| 9 | LocalProof | `/api/v1/localproof/*` | merchant scope; observations are hints, never bank confirmation | PASS | NOT TESTED |
| 10 | Reconciliation | `/api/admin/reconciliation`, `/api/admin/billing/journal/verify` | admin scope | PASS | NOT TESTED |
| 11 | Refunds | `GET`/`POST /api/v1/refunds`, `/api/admin/refunds` | merchant request, admin review; a refund is a record, never a settlement claim | PASS | NOT TESTED |
| 12 | Security and Audit | `/api/admin/audit`, `/api/admin/sessions`, `/api/admin/risk-flags` | admin scope | PASS | NOT TESTED |
| 13 | Reports | `/api/v1/analytics`, `/api/admin/health` | merchant and admin scope | PASS | NOT TESTED |
| 14 | Settings | `/api/native/owner/session`, `/api/native/owner/logout` | owner session | PASS | NOT TESTED |

## States and validation

Loading placeholders render before data. Empty figures fall back to an em dash instead of a zero that would read
as a real number. `OwnerCore.describeApiError` maps 401/403, 404 and 5xx to plain sentences. Offline failures
surface as a retry message. Client-side validation matches the Worker limits for UPI ID, HTTPS base URL, paise
amounts and payment-link bounds.

## Not claimed

No charts, no per-screen accessibility audit, no device rendering, no offline cache beyond the retry message and
no automated UI tests. These stay open in the handover.
