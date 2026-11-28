# PAYNEX — Full Platform Blueprint (v1)

**Status:** Architecture and implementation plan. This document does not claim a payment provider account is approved or that live payment processing is enabled.

## 1. Product decision

PAYNEX owns the product software and customer/merchant experience. An authorised payment provider performs the regulated payment processing and sends authoritative payment status to PAYNEX.

- Preferred provider evaluation order: **Paytm PG first**, then PhonePe PG and Cashfree.
- Paytm is a viable technical candidate: its official developer documentation describes website/app checkout, UPI, recurring payments, APIs, settlement APIs, subscriptions, callbacks and server webhooks.
- Provider selection is conditional on merchant approval, supported business category, settlement-account acceptance, pricing, and access to the required APIs.
- The owner's Slice Small Finance Bank savings account is **not confirmed** as eligible for commercial settlement. Paytm's public onboarding guidance mentions PAN and a bank account in the applicant's name, but this does not establish that every savings account or commercial use is accepted. Obtain written confirmation from the provider and Slice before live use.
- Do not use Razorpay or Stripe in the planned provider selection.

## 2. Platform targets

One shared PAYNEX API and domain model serves:
1. Responsive website.
2. Installable PWA.
3. Android application.
4. iOS application.
5. Merchant portal.
6. Owner/admin control centre.
7. Developer portal and public API.

Clients share business logic through versioned APIs. Payment secrets and provider credentials never ship in client applications.

## 3. Proposed architecture

- **Web/PWA:** React + TypeScript, responsive component system, accessible light/dark themes.
- **Mobile:** React Native (Android/iOS) consuming the same API. Native platform billing may be added separately for eligible digital subscriptions.
- **API/control plane:** Cloudflare Workers, versioned REST endpoints, strict schemas and idempotency.
- **Data:** Cloudflare D1 for relational records; R2 for private exports/receipts where appropriate; Queues for retries and asynchronous jobs.
- **Edge security:** rate limits, origin policy, bot/abuse controls, request-size limits, security headers and Cloudflare Access for admin.
- **Observability:** structured logs, correlation IDs, health checks, alerting, audit events and redacted error reporting.

The existing repository already uses Cloudflare Workers and D1. This blueprint extends that foundation rather than replacing it.

## 4. Core modules

### Customer and merchant
- Customer profiles, verified contact channels and consent records.
- Merchant applications, document review, status lifecycle and risk flags.
- Merchant-scoped roles and permissions.
- No public merchant activation or API-key issuance before review.

### Catalog, checkout and orders
- Products/services, price plans, taxes and discount rules.
- Hosted checkout and embeddable checkout session.
- Order lifecycle, expiry, cancellation and fulfilment.
- Checkout supports UPI/cards/wallet/netbanking only when enabled by the selected provider and merchant account.

### Payment orchestration
- Provider-neutral payment interface: create order/session, fetch status, refund request, verify webhook, map provider errors.
- Provider adapters: Paytm first; PhonePe and Cashfree later behind the same interface.
- Persist provider order/reference IDs and raw event hashes, not unnecessary payment credentials.
- Payment states: created, pending, authorized (only if applicable), succeeded, failed, expired, refund_pending, partially_refunded, refunded, disputed.
- Only server-side provider verification can move a transaction to succeeded.
- Browser redirect/callback is a user-experience signal; backend fetches final provider status before fulfilment.
- Webhooks are signature/checksum validated, deduplicated, amount/currency/order matched and processed idempotently.
- Reconciliation job periodically fetches provider transaction status and compares settlement reports.

### Subscriptions
- Plans, trials, billing cycles, renewals, grace periods, cancellation and entitlement history.
- Use provider recurring/mandate APIs only after the provider enables them for the merchant.
- Do not promise UPI AutoPay until account/product approval and mandate flow are verified.
- For eligible Android/iOS digital goods, evaluate Google Play Billing and Apple In-App Purchase as separate platform-specific rails.

### Refunds and disputes
- Refund request, approval policy, provider refund API, webhook confirmation and reconciliation.
- Never mark a refund complete merely because PAYNEX accepted the request.
- Dispute/chargeback evidence, deadlines and audit trail.
- No partial refund claim until the selected provider adapter and tests support it.

### Merchant webhooks and developer platform
- Signed outbound events, delivery history, exponential retry, replay protection and dead-letter queue.
- API keys shown once, hashed at rest, scoped, revocable and rotated.
- API versioning, rate limits, sandbox credentials, SDK examples and integration guides.

### Admin, finance and analytics
- Role-based admin access, MFA/identity gateway, approval workflows and immutable audit trail.
- Transaction ledger, provider fee records, settlement reconciliation and downloadable reports.
- Revenue analytics, conversion funnel, failed-payment reasons and operational health.
- PAYNEX platform fee defaults to 0%; provider charges may still apply.
- Any later PAYNEX fee is configurable only for PAYNEX-owned products unless a legally reviewed merchant model is approved.

## 5. Payment confirmation sequence

1. Customer selects a plan/product and PAYNEX creates an internal order and pending payment with a unique idempotency key.
2. PAYNEX server creates a payment session/order with the enabled provider using server-held credentials.
3. Customer completes payment on the provider's hosted/SDK checkout.
4. Provider sends signed webhook and/or customer returns to PAYNEX.
5. PAYNEX validates signature/checksum, event identity, merchant account, order reference, amount and INR currency.
6. PAYNEX fetches final status from the provider server-to-server where supported.
7. A single database transaction records the provider event, marks payment succeeded and creates an entitlement/fulfilment event.
8. Queue workers send customer/merchant notifications and outbound webhooks.
9. Reconciliation detects missing, delayed or contradictory events and raises an exception for review.

**Never** mark paid from QR screenshots, UPI app screenshots, client-side JavaScript, redirect parameters, SMS or customer claims.

## 6. Compliance and money-flow boundaries

- PAYNEX is a software/orchestration layer in this design, not an independent UPI rail or unlicensed payment aggregator.
- Do not pool customer money, hold merchant balances, operate a wallet, or settle funds to third-party merchants without specialist legal review and any required RBI authorisation/partner structure.
- For a multi-merchant product, prefer each merchant's own approved provider relationship and direct settlement, subject to provider-supported marketplace terms.
- Provider onboarding, KYC, business-category approval, bank-account eligibility, fees and settlement schedule are prerequisites to live payment processing.
- PAYNEX must clearly identify the merchant/seller and refund/support terms at checkout.
- Obtain legal/accounting advice for business registration, tax invoices, GST applicability, privacy, consumer protection, data retention and grievance handling.

## 7. Security baseline

- TLS everywhere; secrets only in Worker secret bindings.
- HMAC/checksum verification on raw webhook bytes before parsing or processing.
- Constant-time signature comparison where applicable.
- Idempotency keys and unique constraints on provider event IDs and provider transaction IDs.
- Strict merchant tenant isolation in every query and mutation.
- Admin MFA/Cloudflare Access, least privilege and short-lived sessions.
- API-key hashing, scopes, rotation and immediate revocation.
- PII minimisation, encryption where appropriate, retention/deletion policy and redacted logs.
- Rate limiting, abuse detection, dependency scanning, backups and restore drills.
- Never log full card data, CVV, OTP, access tokens or provider secrets.

## 8. Provider decision checklist

Before choosing Paytm as the live provider, get written answers to all:
1. Can this applicant/business category be onboarded?
2. Is a Slice Small Finance Bank **savings** account in the applicant's name accepted for commercial settlements, or is a current account/business account required?
3. Which KYC/business documents are required for this exact profile?
4. Are UPI checkout, server-to-server status verification and signed/checksummed webhooks enabled?
5. Are recurring payments/UPI AutoPay available for this category and account?
6. What are the transaction charges, GST, settlement timing, reserves/holds and refund charges?
7. Can the account use production API credentials and a test/sandbox environment?

Ask the same settlement-account and API questions of PhonePe and Cashfree as fallbacks. Do not enter live credentials until written approval is received.

## 9. Phased delivery plan

### Phase 0 — Provider eligibility gate
- Contact Paytm first; PhonePe and Cashfree in parallel as fallback.
- Verify savings-account settlement acceptance, KYC, pricing, UPI, webhook and recurring-payment eligibility.
- Select one provider only after written confirmation.

### Phase 1 — Payment core hardening
- Remove Razorpay as a default path from the product roadmap; retain no active Razorpay dependency unless explicitly requested.
- Build provider interface and Paytm adapter using official current API specifications.
- Add server-side status verification, webhook signature/checksum verification, idempotency and event replay tests.
- Add provider sandbox tests; no live transactions before approval.

### Phase 2 — Product and account foundation
- Complete customer/merchant accounts, permissions, onboarding review and admin MFA.
- Complete products, checkout sessions, orders, invoices/receipts and entitlements.

### Phase 3 — Merchant and developer experience
- Merchant dashboard, keys, API docs, outbound webhooks, logs and retry tools.
- Admin control centre, approvals, risk review and audit.

### Phase 4 — Subscriptions, refunds and finance
- Recurring billing after provider enablement.
- Refund and dispute workflows.
- Settlement reconciliation, reports and exception queue.

### Phase 5 — Multi-platform clients
- Responsive web/PWA.
- Android and iOS apps.
- Native billing for eligible digital subscriptions where required by store policies.

### Phase 6 — Production readiness
- Security review, threat model, load tests, backup/restore, incident response, privacy review and operational runbooks.
- Staged rollout with low transaction limits and monitoring.

## 10. Acceptance criteria

- A client cannot mark a payment successful.
- A valid webhook is processed once even if delivered repeatedly.
- Invalid signatures, wrong amount/currency, unknown orders and replayed events are rejected or quarantined.
- Redirect success without provider confirmation remains pending.
- Entitlement activation occurs exactly once after verified success.
- Refund state changes only after provider-confirmed refund status.
- Merchant data is tenant-isolated and all privileged changes are audited.
- Reconciliation identifies missing webhook events.
- Sandbox tests pass before any live credentials are enabled.
- Provider eligibility and settlement-account approval are documented before production launch.

## 11. Official provider references

- Paytm developer docs: https://www.paytmpayments.com/docs
- Paytm callback/webhook guide: https://www.paytmpayments.com/docs/callback-and-webhook
- Paytm payment-status verification: https://www.paytmpayments.com/docs/jscheckout-verify-payment
- Paytm onboarding support: https://business.paytm.com/support/how-can-i-start-collecting-payments-on-your-website-and-mobile-app-with-paytm-payment-gateway
- PhonePe business solutions: https://www.phonepe.com/business-solutions/
- Cashfree docs: https://www.cashfree.com/docs/
- Cashfree support/onboarding: https://www.cashfree.com/support/
- Google Play Billing: https://developer.android.com/google/play/billing

---
**Important:** This is a blueprint committed to source control. It is not evidence that Paytm/PhonePe/Cashfree has approved the merchant, accepted the Slice account, or enabled production payment processing.
