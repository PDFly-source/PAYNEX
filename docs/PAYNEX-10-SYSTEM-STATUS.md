# PAYNEX 10-System Foundation — Implementation Status

## Branch and pull request
- Branch: feature/pay-nex-10-system-foundation
- Draft PR: https://github.com/PDFly-source/PAYNEX/pull/15

## Implemented in this branch
- Authoritative 10-system architecture and product boundary.
- Additive D1 migrations 0009 and 0010.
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
- Latest Worker CI run passed on commit 60c2902e: JavaScript syntax check, complete Node test suite (including public-config redaction tests), clean local D1 schema + migrations 0009 and 0010. A later README-only commit is running a fresh CI check.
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
