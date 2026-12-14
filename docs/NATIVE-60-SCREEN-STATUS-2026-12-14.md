# Native 60-screen status — 2026-12-14

Source commit for this report: the commit that adds this file on
`feat/native-premium-create-forms-20261213` (PR #88). Regenerate the matrix with
`python3 scripts/generate-acceptance-matrix.py`.

## What changed in this pass

The previous matrix was 49 PASS / 11 GAP. Ten of those eleven routes were empty
because the Owner app had no owner-scoped endpoint to call. Two things were fixed:

1. **Six owner-scoped read endpoints were added** to `worker/src/premium-modules.js`,
   all behind the existing admin authentication, all read-only, all bounded by
   `limit`/`offset` and parameter binding:

   | Resource | Returns | Tables |
   |---|---|---|
   | `GET /api/admin/premium/links` | payment link inventory, status and merchant filters | `payment_links`, `merchants` |
   | `GET /api/admin/premium/collection` | personal collection profiles, checkout link and order counts, funds policy | `personal_collection_profiles`, `personal_collection_checkout_links`, `personal_collection_orders` |
   | `GET /api/admin/premium/checkout` | checkout preferences and live session counts | `merchant_checkout_preferences`, `checkout_sessions` |
   | `GET /api/admin/premium/keys` | API key metadata only, never hashes | `api_keys`, `merchants` |
   | `GET /api/admin/premium/recovery` | sweep runs and open reminders | `personal_sweep_runs`, `personal_sweep_reminders` |
   | `GET /api/admin/premium/exports` | exportable dataset row counts, audited read | 8 core tables |
   | `GET /api/admin/premium/tax` | invoice, commission and journal aggregates | `billing_invoices`, `commission_ledger`, `billing_journal_state` |

   Eight new worker tests cover them: unauthenticated access is refused, every
   resource is read-only, key hashes are never selected, and the export read writes
   exactly one audit row.

2. **Three routes were re-pointed at endpoints that already existed** and had simply
   never been wired: `payment-verification` → `/api/admin/verification-attempts`,
   `api-logs` → `/api/admin/audit`, `tax-insights` → `/api/admin/premium/tax`.

The native UI also gained `NativeRecordTable`, which renders any owner payload as
searchable record cards with a summary block, instead of dumping raw JSON. Empty
collections say so explicitly.

## Current result

**59 PASS / 1 GAP.** The single remaining gap is `backup-restore`, which is
intentionally not an in-app capability: backup and restore are operator actions in
`docs/ROLLBACK-RUNBOOK-v1.0.0.md`, and the screen states that instead of offering a
button that cannot work.

## What PASS means, and what it does not mean

PASS means the screen renders real authenticated Worker data from an endpoint that
exists, with working loading, empty, error and search states.

It does not mean every module has full create/update/delete UI. Write coverage is:
create forms for products, customers, discounts, support tickets, integrations and
loyalty points; record actions for products, customers, discounts, tickets,
integrations, webhooks and LocalProof devices. Modules whose backend is read-only
(reconciliation, audit, sessions, verification attempts, exports, tax, keys) are
read-only natively too. That is a product decision, not a missing screen.
