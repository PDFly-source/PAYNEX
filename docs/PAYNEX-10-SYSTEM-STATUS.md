> **Architecture V2 authority:** The complete, unified target architecture is now `docs/PAYNEX-ARCHITECTURE-V2.md`. This older 10-system document is retained as the historical/system-level foundation and must be interpreted consistently with V2. Where wording differs, V2 governs.

# PAYNEX 10-System Foundation — Implementation Status

## Branch and pull request
- Branch: feature/pay-nex-10-system-foundation
- Draft PR: https://github.com/PDFly-source/PAYNEX/pull/15

## Implemented in this branch
- Authoritative 10-system architecture and product boundary.
- Additive D1 migrations 0018 and 0019.
- Merchant-scoped APIs for orders, payment attempts, provider connection metadata, routing rules, statement-row reconciliation (import, batch list and batch detail) and SaaS billing read views.
- Admin-configurable SaaS billing profiles and scheduled monthly invoices generated only from verified INR transactions, with per-transaction fee lines and separate PAYNEX invoices.
- Provider credential encryption at rest; read APIs do not return credential material.
- Idempotency-key enforcement and unresolved-attempt duplicate-payment guard.
- Routing only considers active live provider connections; provider onboarding remains pending until manually reviewed and an adapter is implemented.
- Direct UPI intent generation is available only for a business UPI account after an administrator approves bank ownership. Personal UPI IDs cannot be routed into public merchant checkout.
- Direct UPI intent never marks an order paid. A dedicated manual bank-review endpoint requires explicit merchant attestation, exact amount/currency, a unique bank reference and an unresolved Direct UPI attempt; it records the audit trail but does not independently access the bank.
- Admin review-record API for identity, business and bank ownership; merchant live approval and live API-key issuance require all three reviews approved.
- Payment fee calculation, rule selection and exact-reference reconciliation pure functions with unit tests.
- API reference documentation and explicit migration commands.
- CI checks Worker JavaScript syntax, runs Node tests, and applies both new migrations to a disposable local D1 database.

## Validation
- Latest Worker CI passed on commit ca35c595: Worker and merchant/admin dashboard JavaScript syntax checks, complete Node test suite (including staging-schema compatibility tests), and clean local D1 schema + migrations 0009 and 0010.
- GitHub Pages validation/build also passed on the same commit; PR builds do not deploy the public Pages site.
- GitHub Pages validation/build passed for prior commits; the PR build does not deploy the public Pages site.

## Not yet completed / not verified
- Migrations have NOT been applied to production D1.
- No real bank feed integration.
- No live SMEPay, Razorpay, Cashfree or other merchant-owned provider adapter has been activated by this branch.
- Provider connection records remain pending review; creating a connection does not establish payment acceptance.
- No successful end-to-end live payment or live refund was performed.
- Provider-confirmed refund execution, chargeback submission, GST PDF renderer, Tally-specific export certification, mobile SDKs and full storefront UI remain to be implemented.
- No production deployment has been triggered by this branch.

## Production blockers
1. Apply migrations 0009 and 0010 to production D1 only after reviewing the migration output and backup/restore readiness.
2. Configure and verify Worker secrets (WEBHOOK_ENCRYPTION_KEY, ADMIN_API_TOKEN) and exact CORS origins.
3. Add and contract-test an authorised provider adapter using merchant-owned provider accounts and official docs.
4. Complete merchant/provider onboarding, webhook signature validation, status fetch and refund contract testing.
5. Run tenant-isolation, replay, rate-limit, backup/restore and live sandbox tests before production enablement.

## Explicit exclusions
- No Email Listener.
- No App Notification Listener.
- No customer-fund custody, pooling, wallet or settlement.
- No payment success from a customer screenshot, client redirect or typed UTR alone.


## Latest staging verification (2026-11-29)
- Inspected Cloudflare staging Worker `paynex-api-v2-staging` and D1 `paynex-v2-staging`; no production resources were changed.
- Verified the existing staging D1 schema already contains the 0006–0010 tables, columns and indexes. Recorded versions 0006–0010 in `schema_migrations` as verified pre-existing schema rather than rerunning non-idempotent ALTER statements.
- Added a new random `WEBHOOK_ENCRYPTION_KEY` secret to the staging Worker. No secret value was exposed in tool output. The staging webhook endpoint table had zero configured endpoints before this addition.
- Fixed admin authentication to accept the actual Cloudflare secret binding `ADMIN_ACCESS_KEY` as well as `ADMIN_API_TOKEN`.
- Direct UPI manual bank-statement confirmation now records a verification-attempt evidence hash, checks the order amount/currency/state in the transaction insert, and attempts post-verification webhook delivery queueing and fulfillment; failures are audit-logged for retry/review.
- Latest GitHub Actions validation on commit `41a7dd9c`: Worker syntax, merchant/admin dashboard JavaScript syntax, 87/87 Node tests, and clean local D1 schema plus migrations 0018/0019 all passed.
- The source PR remains draft and the updated Worker code has not yet been deployed to Cloudflare staging. Existing staging D1 schema is prepared, but the current running Worker may not expose the new APIs until a new Worker bundle is deployed.

## Architecture V2 implementation increment — merchant ledger

- Added `worker/migrations/0011_v2_double_entry_ledger.sql` with merchant-scoped ledger accounts, immutable journals and immutable debit/credit entries. Journals are unique per source transaction; each journal is validated for balanced debit and credit totals before the API reports it posted.
- Added `worker/src/ledger.js` pure journal builder and validation tests.
- Integrated ledger posting after Direct UPI merchant bank-statement attestation, authenticated settled UPI partner webhook verification and Paytm status-API verification. Evidence hashes and evidence-source labels are stored with each journal.
- Added scheduled repair for verified transactions with a persisted verified evidence hash when posting did not complete during the original verification flow.
- Added merchant-authenticated, tenant-scoped `GET /api/v1/ledger/journals` and `GET /api/v1/ledger/journals/:id` APIs.
- Added Merchant Dashboard ledger journal list and debit/credit detail view.
- Added canonical `worker/schema.sql`, local/remote migration commands, and CI local migration validation for migration 0020.
- This ledger is an accounting mirror of merchant receipts directly into the merchant's bank/provider account. It is not a PAYNEX wallet, pooled account, payable balance or settlement engine.
- **Validation passed:** GitHub Actions run 437 on commit `dc495b2c` completed successfully: Worker syntax, Merchant/Admin dashboard JavaScript syntax, **96/96 Node tests**, and clean local D1 schema plus migrations 0018, 0019 and 0020 all passed. GitHub Pages validation/build also passed on the same commit.
- **Not deployed:** migration 0011 and updated Worker bundle have not been applied to staging or production. No production database or payment flow has been changed. Staging deployment remains blocked until this older PR branch is reconciled with the separate admin/auth staging branch and its changes are tested together.

- Hardened the legacy public payment-link checkout path: Direct UPI initiation now requires `upi_account_type='business'` and `upi_ownership_verified=1`; personal or unreviewed UPI profiles are rejected before creating a payment attempt. This closes the older checkout path as well as the newer V2 order/attempt path.

## Phase A UPI address manager and dynamic QR

- Added authenticated `GET /api/v1/merchant/upi` to return the merchant UPI profile and business-ownership eligibility; existing POST save continues to reset ownership approval on changes.
- Added a Merchant Dashboard UPI address manager with account-type selection and public collection readiness status.
- Added a locally vendored QRCode.js renderer (MIT license retained) and dynamic QR rendering in hosted checkout from the exact server-generated UPI intent. No external QR API/CDN is used.
- Public payment-link initiation now fails closed unless the UPI account is a business account with approved ownership.
- These changes are source/CI work only. Staging and production remain unchanged pending branch integration and controlled staging QA.

- The Merchant Dashboard now also generates a static UPI QR for approved business profiles and downloads it as PNG; hosted checkout uses a separate amount/reference-bound dynamic QR. The static QR remains hidden until ownership approval.

## Phase B adapter contract and fail-closed routing

- Added a provider-neutral adapter contract and registry requiring create-payment, status-fetch, webhook-verification and refund methods.
- Payment routing now filters merchant connection rows through the adapter registry. A row manually marked active cannot create an external provider attempt unless a matching executable adapter is registered.
- The registry is intentionally empty in this phase: no live SMEPay, Razorpay, Cashfree, Paytm or bank adapter is claimed by this increment. Direct UPI remains the available Phase A route only after approved business UPI ownership.
- A provider connection record is not payment network access, and no adapter is enabled by configuration alone.


## PAYNEX V2 ledger staging migration — 2026-11-29 19:32 UTC
- Applied only additive migration `0011_v2_double_entry_ledger.sql` to isolated Cloudflare staging D1 `paynex-v2-staging` (`dc516ecb-1cf7-4065-82f8-9a76be22ed38`). No production database was touched.
- Recorded schema migration version `0020` and verified all three tables (`ledger_accounts`, `ledger_journals`, `ledger_entries`) plus five append-only triggers exist.
- Read-back confirmed ledger row counts are all zero (accounts 0, journals 0, entries 0); no payment or merchant financial records were created or changed.
- The running staging Worker has not been replaced with the V2 branch bundle. Ledger API/UI routes are source-level only until the auth/staging branches are reconciled and a safe combined Worker build is deployed.
- No live payment, refund, provider activation, or customer-money operation was performed.


## Migration sequence integration correction
- Renumbered the PAYNEX 10-system, Direct UPI ownership and V2 ledger migrations to `0018`, `0019`, and `0020` respectively. This reserves `0009`–`0012` for the parallel Better Auth / legacy import / merchant UPI profile stack, `0013`–`0016` for billing, and `0017` for unified checkout.
- This is a source-branch sequence correction; staging's existing schema objects are already present. The staging migration registry is being reconciled separately. The corrected migration files must be applied in order only after the auth, billing and checkout stack is integrated and validated.


## Latest parallel integration CI — 2026-11-29 19:44 UTC
- After renumbering the PAYNEX V2 migrations to 0018–0020, fixed the Direct UPI ownership test's stale migration path.
- GitHub Actions Worker run 515 passed: Worker syntax, merchant/admin dashboard script syntax, Node tests, and clean local D1 schema + migrations 0018, 0019 and 0020 all succeeded.
- The separate integration candidate PR #16 remains `dirty` (merge conflicts) because the Worker entrypoint and dashboard/workflow files overlap with the Auth/Billing/Checkout branch. Passing feature-branch CI is not evidence that the combined tree is conflict-free or deployable.
- Staging D1 registry records 0018–0020 as verified pre-existing schema. The running staging Worker remains on the Auth/Billing stack; do not deploy the V2 feature branch alone.
