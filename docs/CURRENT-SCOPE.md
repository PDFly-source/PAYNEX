# Current product scope and deferred provider features

**Date:** 11 December 2026 (scope correction pass)
**Branch:** `fix/production-gate-dispatch-only` (PR #65, open, unmerged)
**`main`:** `b32ab2ab695ca2ca27d19973c60d52b332106702`
**Production:** `7f24c814af`, Worker `f20ebc20-834b-4230-8b1d-c1501e1815ec`

## 0. Owner scope correction (binding)

PAYNEX ships **only what the current product needs**. Future provider work is not built,
not activated, and not migrated into production just because code or an earlier audit
mentioned it. The earlier suggestion in this repository's documentation to add
`0002_provider_events.sql` to the production release path is **withdrawn**: it is superseded
by this correction. No `0037_provider_events.sql` will be created, no provider table, index,
adapter, webhook or test will be added, and no provider will be enabled.

## 1. Current product priorities and where they live

Every priority is already implemented on `main` and in this branch. This table exists to
prove the current product is complete, not to justify new work.

| # | Priority | Code | Routes / tables | Tests | Production |
| --- | --- | --- | --- | --- | --- |
| 1 | Personal UPI collection | `src/personal-lane.js`, `src/personal-checkout.js` | `/api/v1/personal/*`, `personal_collection_*` | `personal-lane.test.js` | tables present, 5 orders, 9 events |
| 2 | Merchant UPI collection | `src/merchant-upi.js` | `/api/v1/merchant/upi`, `merchants.upi_id` | `merchant-upi.test.js`, `merchant-upi.integration.test.js` | present |
| 3 | Payment links | `src/public-link.js`, `src/personal-checkout.js` | `/api/v1/payment-links`, `payment_links` | `public-checkout.test.js` | present, 2 links |
| 4 | Dynamic QR and UPI intent | `buildUpiIntent` in `src/index.js`, `src/personal-lane.js` (`qr_payload`) | `/pay`, `dashboard/pay.html` + `vendor/qrcode.min.js` | `upi-intent.test.js`, `checkout-qr.test.js` | present |
| 5 | Checkout | `src/checkout-session.js`, `src/personal-checkout.js` | `/api/checkout-sessions`, `/checkout/*`, `/api/pay/status/*` | `phase3-checkout.test.js`, `public-checkout.test.js` | present |
| 6 | UTR entry and evidence-based observation | `src/localproof.js`, `src/personal-lane.js` (`utr_hash`) | `/api/v1/localproof/*`, `localproof_observations` | `localproof.test.js` | present, 12 observations |
| 7 | `pending -> observed_paid -> confirmed` lifecycle | `src/personal-lane.js` (`PERSONAL_ORDER_STATUSES`), `src/personal-checkout.js` | `personal_collection_orders` | `personal-lane.test.js`, `localproof.test.js` | present |
| 8 | Double-entry ledger | `src/ledger.js` | `/api/v1/ledger/journals`, `ledger_journals`/`ledger_entries` | `ledger.test.js` | present |
| 9 | Reconciliation | `src/index.js` admin and merchant reconciliation routes | `/api/admin/reconciliation`, `/api/v1/reconciliation`, `/api/v1/reconciliation/csv`, `reconciliation_*` | `reconciliation-replay-protection.test.js` | present |
| 10 | Merchant dashboard and admin portal | `dashboard/index.html`, `dashboard/admin.html`, `dashboard/v2-payments.html` | `/dashboard`, `/admin` | `merchant-authz.test.js`, `security.test.js` | 200 live |
| 11 | SaaS subscriptions and billing | `src/index.js` billing routes, `src/statement-csv.js` | `/api/v1/billing/invoices`, `/api/admin/billing/invoices*`, `saas_*`, `subscriptions`, `purchase_records` | `billing.integration.test.js` | present |
| 12 | LocalProof | `src/localproof.js`, `android/` | `/api/v1/localproof/*`, `localproof_devices`/`localproof_nonces` | `localproof.test.js` | present, 3 devices |
| 13 | Authentication, authorization, security | `src/auth.js`, `src/admin-sessions.js`, `src/security-headers.js`, `src/rate-limits.js`, `src/csp-reports.js` | `/api/auth/*`, `/api/admin/key-login`, `/api/admin/sessions*` | `auth.integration.test.js`, `admin-secret-key.integration.test.js`, `admin-sessions.test.js`, `security.test.js`, `security-hardening.test.js` | admin session table **pending 0035** |
| 14 | Current production release safety | `.github/workflows/*`, `scripts/check-*.mjs` | `production` environment, PR #65 | `production-gate.test.js`, `migration-coverage.test.js`, `workflow-yaml.test.js` | gate green; human layer still missing |
| 15 | Native Owner App (existing scope only) | `android/app/src/main/java/com/paynex/localproof/*` | `android-debug-apk` CI job | build only | APK job green, not extended |

No new feature work is proposed for any of these. The only open items are the release-safety
human steps in `docs/OWNER-BLOCKER-FINAL-2026-12-11.md` and the three current-scope
migrations below.

## 2. DEFERRED: provider functionality

### 2.1 What is deferred

| Item | Location | Status |
| --- | --- | --- |
| `provider_events` table and migration | `migrations/0002_provider_events.sql`, `schema.sql` | **DEFERRED** - not required for the current PAYNEX product scope; not applied in production, and no new migration will be created for it |
| Paytm provider integration | `src/providers/paytm.js`, `PAYTM_*` vars, `/api/providers/paytm/callback` | **DEFERRED** - `PAYTM_ENABLED = "false"` in `worker/wrangler.toml` for both environments |
| UPI partner webhook | `/api/providers/upi-partner/webhook` | **DEFERRED** - inactive without `UPI_PROVIDER_WEBHOOK_SECRET` |
| Provider adapters / contract tests | `src/provider-adapters.js`, `src/providers/`, `provider-adapters.test.js`, `providers.contract.test.js`, `paytm.adapter.test.js` | **DEFERRED** - present as library code only, no route activates them |
| Provider-specific reconciliation and replay/dedup | inside the two webhook routes above | **DEFERRED** |
| Future PA / PSP / TPAP / NPCI functionality | not present, not planned here | **NOT APPLICABLE to this release** |

`provider_events` — DEFERRED; not required for the current PAYNEX product scope.

### 2.2 The six `provider_events` call sites, audited

All six are in `worker/src/index.js`. No other module references the table.

| # | Line | Statement | Enclosing path | Guard that must pass first |
| --- | --- | --- | --- | --- |
| 1 | 500 | `INSERT OR IGNORE INTO provider_events` (Paytm success) | `applyPaytmStatus()` | Paytm credentials + a `provider_code='paytm'` transaction whose status becomes `verified` |
| 2 | 517 | `INSERT OR IGNORE INTO provider_events` (Paytm failure) | `applyPaytmStatus()` | same, on the failure branch |
| 3 | 1386 | `SELECT ... FROM provider_events` (duplicate event lookup) | `POST /api/providers/upi-partner/webhook` | `UPI_PROVIDER_WEBHOOK_SECRET` set, then valid raw-body HMAC |
| 4 | 1405 | `INSERT OR IGNORE INTO provider_events` | same route | same, refund branch |
| 5 | 1421 | `INSERT OR IGNORE INTO provider_events` | same route | same, settled-payment branch |
| 6 | 1431 | `INSERT OR IGNORE INTO provider_events` | same route | same, fallback branch |

### 2.3 Reachability from current user journeys

**Sites 1 and 2 (Paytm).** Reachable only through `applyPaytmStatus()`, which has two
callers:

- `POST /api/providers/paytm/callback`, which returns `503` immediately when `PAYTM_MID` or
  `PAYTM_MERCHANT_KEY` is unset, then requires a valid checksum, then requires an existing
  transaction with `provider_code='paytm'`.
- `pollPaytmPendingTransactions()`, called from `runVerificationMonitor()` on the every-minute
  cron. It returns `{checked: 0}` before any query when `PAYTM_MID` or `PAYTM_MERCHANT_KEY` is
  unset, and otherwise selects only `provider_code='paytm'` pending transactions.

Checkout creates a `paytm` transaction only when
`PAYTM_ENABLED === "true" && PAYTM_OWNER_MERCHANT_ID === merchant_id`. `worker/wrangler.toml`
sets `PAYTM_ENABLED = "false"` for production and staging, so no current checkout can create
one. The production snapshot contains 2 transactions and none with `provider_code='paytm'`
reachable through a live Paytm path.

**Sites 3 to 6 (UPI partner webhook).** The route returns `503` before any database access
when `UPI_PROVIDER_WEBHOOK_SECRET` is unset, and returns `401` before the `provider_events`
read when the HMAC does not verify. Nothing in the merchant, payer, personal-collection,
checkout, ledger, reconciliation, billing, admin or LocalProof journeys calls this route: it
is an inbound partner webhook, and no partner is configured.

**Conclusion:** all six sites are exclusively future-provider code, isolated behind
configuration that is off, plus a signature requirement. **No current supported feature can
reach them.**

### 2.4 Therefore: no code change, no migration, no new tests

- The code stays exactly as it is. It is unreachable, and deleting it would be a larger
  change than the problem requires.
- No migration is created. `0002_provider_events.sql` remains a documented legacy exception
  in `scripts/check-migrations.mjs`; it stays out of the production path.
- No provider test, table, index or adapter is added. `test/security.test.js` already asserts
  that the deferred code and its migration file exist; those assertions are left untouched
  because the code is deferred, not removed.
- Current journeys are covered by the existing suite, which passes 363/363 on this head.

### 2.5 Residual risk, stated plainly

If `UPI_PROVIDER_WEBHOOK_SECRET` **is** bound in production (unverified: the release workflow
checks five secret names and this is not one of them), then a caller holding that secret and
producing a valid HMAC could reach the `provider_events` read and receive a `500` for a
missing table. That is a failed request on a deferred endpoint, not a broken current journey:
no state is written, no payment is confirmed, and no merchant or payer flow touches it.

The owner options, if that risk matters:

1. Unset `UPI_PROVIDER_WEBHOOK_SECRET` in production so the route keeps returning `503`.
   Owner-only, secret change, not performed here.
2. Leave it. The endpoint fails closed and no current feature depends on it.
3. Only if a partner integration is ever activated: add the table then, as part of that
   feature's own review.

No option is taken in this pass.

## 3. Migration classification

Every file in `worker/migrations` is classified. "Present" is measured against the
production D1 snapshot in `docs/PROD-REPO-MIGRATION-RECONCILIATION.md`.

**Reconciled totals (36 files, no double counting):** 32 ALREADY PRESENT IN PRODUCTION
(7 legacy files plus the 25 files `0009`-`0033`), 3 REQUIRED NOW (`0034`, `0035`, `0036`),
1 DEFERRED FUTURE FEATURE (`0002_provider_events.sql`), 0 BLOCKED, 0 NOT APPLICABLE.
32 + 3 + 1 = 36. An earlier draft of the latest-work report said "25 present + 8 legacy +
3 required + 1 deferred", which counted `0002_provider_events.sql` twice; that is corrected
here and in `docs/LATEST-WORK-REPORT.md`.

| Migration | Classification | Reason |
| --- | --- | --- |
| `0002_provider_events.sql` | **DEFERRED FUTURE FEATURE** | provider event replay/dedup; no current feature depends on it |
| `0002_webhook_secret_encryption.sql` | ALREADY PRESENT IN PRODUCTION | merchant webhook secrets, current feature, provisioned by `schema.sql` |
| `0003_webhook_delivery_idempotency.sql` | ALREADY PRESENT IN PRODUCTION | webhook delivery outbox, current feature |
| `0004_api_rate_limits.sql` | ALREADY PRESENT IN PRODUCTION | rate limiting, current feature |
| `0005_universal_offers_and_fulfillment.sql` | ALREADY PRESENT IN PRODUCTION | offers and fulfilment, current feature |
| `0006_booking_and_provider_reference.sql` | ALREADY PRESENT IN PRODUCTION | bookings and provider reference column, current feature |
| `0007_refund_requests.sql` | ALREADY PRESENT IN PRODUCTION | refund requests, current feature |
| `0008_verification_monitor.sql` | ALREADY PRESENT IN PRODUCTION | verification monitor and risk flags, current feature |
| `0009` - `0033` (25 files) | ALREADY PRESENT IN PRODUCTION | verified object-by-object in the reconciliation document |
| `0034_rate_limit_prune.sql` | **REQUIRED NOW** | single `CREATE INDEX IF NOT EXISTS` on `rate_limits(window_started_at)`; supports the live retention sweep in `src/rate-limits.js`, which runs on every cron and deletes expired rows. Current feature, no provider dependency. |
| `0035_admin_sessions.sql` | **REQUIRED NOW** | admin session revocation for the current admin portal. Without it `adminAuth` keeps the stateless path, so a stolen admin cookie cannot be revoked at all. Current security scope, no provider dependency. |
| `0036_csp_reports.sql` | **REQUIRED NOW** | storage for the shipped CSP report-only collector. Without it `POST /api/csp-report` drops every report, so the observation window the CSP rollout depends on cannot start. Current security scope, no provider dependency. |
| `0037` and later | **NOT APPLICABLE** | nothing in the current scope needs a new migration; no `0037` is created |

Nothing is classified BLOCKED. The only blocked items in the project are human: the
environment protection steps and the release approval.

## 4. Explicitly out of scope for this release

- Any new provider, adapter, webhook, table, index, event replay or dedup work.
- Enabling Paytm or any UPI partner.
- PA / PSP / TPAP / NPCI functionality.
- CSP enforcement (Report-Only stays until a separate review).
- Any change to merchant permissions, keys, real-money behaviour or production data.
- Any deployment, dispatch, rollback, merge or production migration.


---

## Post-merge correction — 11 December 2026

This section supersedes any earlier status in this document that describes PR #65 as open/unmerged, cites an older main SHA as current, or implies production is ready.

- **PR #65 is MERGED** to `main`: `117f255a93a33b94ec8d2f16e21b2b87f5d23efd` (13:21:22 UTC).
- Merge-commit checks: Worker tests `48791203897`, Pages `48791203883`, staging API `48791203874` — all reported successful.
- The merge push did cause a staging deployment and staging D1 reapplication of migrations `0033–0036`. This was a remote staging write; it was not production.
- **No production workflow ran from the merge.** Production migrations `0034–0036` remain pending until the newly granted migration approval is acted on through the protected release workflow.
- Production's most recent known deployment is the **unauthorized 11 December incident** caused by the old commit-message substring gate. The owner did not authorize it. No rollback is authorized by this correction.
- The production workflow is dispatch-only with an exact confirmation input; do not infer deployment approval from a commit message or merge.
- Migration counts: 36 total = 32 already present + 3 current-scope required now (`0034–0036`) + 1 deferred (`0002_provider_events.sql`). No `0037`.
- `provider_events` — **DEFERRED; not required for the current PAYNEX product scope.** No provider/Paytm implementation or activation should be added.
- Production remains **NOT READY / NOT AUTHORIZED FOR DEPLOYMENT**: environment protection/reviewer configuration is absent, main protection/rulesets are not established, Google OAuth callback registration is unverified, and current-scope migrations remain unapplied.
- Expected Google OAuth callback to verify in Google Cloud Console: `https://paynex-api.sbn50088.workers.dev/api/auth/callback/google`.
- The owner has now explicitly approved applying production migrations `0034–0036`. This is authorization for those migrations only; it is **not** the separate exact `DEPLOY-PRODUCTION` authorization required to deploy production code. Do not dispatch a production deployment or combine it with other production changes without that exact approval.
- No rollback, secret/key/permission change, provider activation or real-money test is authorized by the migration approval.

See `docs/POST-MERGE-STATUS-2026-12-11.md` for the consolidated verified report and owner-only blockers.
