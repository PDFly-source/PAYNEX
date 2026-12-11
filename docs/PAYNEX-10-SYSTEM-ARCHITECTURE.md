> **Architecture V2 authority:** The complete, unified target architecture is now `docs/PAYNEX-ARCHITECTURE-V2.md`. This older 10-system document is retained as the historical/system-level foundation and must be interpreted consistently with V2. Where wording differs, V2 governs.

# PAYNEX — 10-System Architecture (Authoritative v2)

**Status:** Product architecture and staged implementation contract. This document supersedes earlier provider-selection assumptions in older blueprints where they conflict with this version. It does not claim that any payment provider has approved PAYNEX or a merchant.

## Product promise

PAYNEX is a merchant-owned checkout, billing, order and finance SaaS. Customer funds go directly to the merchant through the merchant's own eligible bank/payment-provider relationship. PAYNEX does not pool, custody, route, lend or settle customer funds and does not maintain a customer wallet.

**Important technical boundary:** PAYNEX can build its own checkout UI, APIs, routing logic, ledger, billing and developer tools. It cannot independently create real UPI/card network access or verify bank transfers without an authorised bank/PSP/acquirer API or a trustworthy bank data feed. A personal UPI ID/QR supports payment initiation, not automatic server-side confirmation. No screenshot, UTR typed by a payer, app redirect or client callback can independently prove payment.

## The 10 core systems

1. **Payment Connectivity** — adapters for merchant-owned UPI API accounts (e.g. SMEPay only after due diligence), merchant-owned gateway accounts (e.g. Razorpay/Cashfree where selected and approved), and direct merchant UPI QR/UPI ID with statement/manual reconciliation.
2. **All-in-One Collection** — hosted one-time checkout, payment links, printable QR, embeddable Web SDK and later Flutter/React Native SDKs; subscriptions use provider mandates only where the merchant's provider enables them, otherwise scheduled renewal links.
3. **Merchant Security & Risk** — operator-reviewed business/ownership checks, key issuance gate, scoped API keys, tenant isolation, abuse signals and suspicious UTR review. Automated risk scoring is decision support, not proof of fraud.
4. **Smart Router** — merchant-defined amount/currency/rail/provider rules, provider availability checks and fee presentation. Once a payment attempt is pending or unknown, do not create a second rail attempt until the first is resolved or safely expired.
5. **Invoice & Accounting** — receipts and merchant-configured tax invoices, immutable export snapshots, CSV/Excel and Tally-compatible exports. GST treatment and invoice issuer details belong to the merchant and must be validated by their accountant.
6. **Developer Webhook Hub & Sandbox** — signed outbound events, retries, dead-letter visibility, controlled replay, test-mode simulation and versioned API documentation.
7. **PAYNEX SaaS Billing** — configurable 0–200 basis-point SaaS fee or subscription plan, calculated only on verified eligible transactions; separate PAYNEX invoices; no deduction from settlement. Own-business exemption is explicit. Overdue controls restrict PAYNEX SaaS features only, never merchant funds or provider accounts.
8. **Reconciliation Intelligence** — provider reports and merchant bank-statement imports, reference/amount/date matching, duplicate detection and manual-review queue. A match to an untrusted customer-submitted UTR is not authoritative.
9. **Refund & Dispute Operations** — refund request/approval, provider-confirmed refund state, dispute evidence and deadlines. PAYNEX never claims a refund is complete until confirmed by the payment rail.
10. **Storefront & Order Management** — merchant mini-store, existing offer catalogue, product/service pages, order lifecycle, coupons and fulfilment records.

## Payment rails and support policy

| Rail | What PAYNEX can do | What is required for automatic verification |
|---|---|---|
| Merchant UPI API | Create intent/QR/payment session through adapter | Merchant's approved provider account, signed webhook/status API |
| Merchant gateway | Server-side order/session and hosted checkout | Merchant's own approved gateway account, credentials, signed webhook/status API |
| Direct UPI | Show QR/UPI ID and collect a reference for reconciliation | Bank statement feed/API or human merchant review |

Provider adapters are optional and replaceable. PAYNEX must never use one shared platform gateway account to collect funds for unrelated merchants. SMEPay, Razorpay and Cashfree are candidates, not guaranteed integrations or endorsements. Provider onboarding, KYC, API permissions, pricing and commercial terms must be independently confirmed.

## Canonical payment state machine

created → pending → verified | failed | expired | unknown → review

Refund lifecycle is separate: requested → approved_waiting_provider → provider_pending → settled | failed.

- Only authenticated server-to-server provider evidence or an authorised bank feed may set verified.
- A direct UPI transaction without a bank feed stays pending/review until a merchant verifies it against actual bank records.
- All event handling is idempotent; verify merchant, amount, currency, order, provider account, signature and event uniqueness.
- Unknown payment attempts block automatic fallback to avoid double charging.
- Store provider references and minimal audit metadata; never store card PAN/CVV/OTP.

## Tenant and credential security

- Every business record is scoped by merchant_id; every SQL query must enforce that scope.
- Provider credentials are encrypted at rest using a Worker secret-backed key-management design; plaintext credentials are never returned to browser clients or logs.
- merchant_provider_connections.status=active is not sufficient alone: live use also requires approved merchant status, an eligible provider account, live environment configuration and an audited operator review.
- API keys are shown once, hashed at rest, scoped, revocable and never placed in frontend source.
- Admin actions require identity-aware access and audit records. Public signup must not auto-activate merchants or issue live keys.

## Data foundation added in migration 0009

- merchant_provider_connections — per-merchant provider connections; encrypted credential ciphertext only.
- payment_routing_rules — merchant-owned routing and fee preferences.
- orders and payment_attempts — order lifecycle and duplicate-safe rail attempts.
- reconciliation_batches and reconciliation_items — bank/provider statement matching.
- saas_billing_profiles, saas_invoices, saas_invoice_lines — separate platform billing.
- payment_disputes — provider dispute tracking.
- merchant_review_records — auditable ownership/risk review status.

The existing offer_catalog, subscriptions, refund_requests, transactions, webhook and merchant tables remain in place. `provider_events` — DEFERRED; not required for the current PAYNEX product scope (it is not created in production and no migration is added for it). This migration is additive and does not drop or rewrite existing records.

## Delivery order

1. **Foundation and safety:** apply migration 0009 in a test D1 database; add schema tests; enforce state machine and idempotency.
2. **Provider adapter contract:** define create-payment, fetch-status, verify-webhook and refund interfaces; add sandbox-only contract tests. Do not turn on live provider credentials without account approval.
3. **Order and checkout:** order APIs, hosted checkout, payment links, UPI QR intent and live status polling/SSE.
4. **Merchant onboarding:** review records, key gate, per-merchant encrypted provider settings and audit logs.
5. **Reconciliation:** CSV import, deterministic matching, duplicate/mismatch queues and manual review.
6. **SaaS billing and accounting:** verified-transaction fee calculation, invoice generation, tax settings and exports.
7. **Refund/dispute and webhooks:** provider-confirmed refunds, dispute evidence, signed outbound webhook replay.
8. **Storefront and developer SDK:** mini-store, order fulfilment, JS SDK first; mobile SDKs later.
9. **Production readiness:** tenant-isolation tests, webhook replay tests, rate limiting, backup/restore, security review and provider approval.

## Explicit exclusions

- No Email Listener.
- No App Notification Listener.
- No scraping of SMS/notification inboxes as payment proof.
- No self-issued UPI/acquirer access, no false claim that PAYNEX is an independent bank/PSP.
- No customer wallet, stored balance, pooled settlement or platform custody.
- No automatic payment success from UTR text, screenshots or redirect query parameters.

## Acceptance criteria

- Existing main remains untouched until a reviewed PR is merged.
- Migration 0009 runs on a clean test database and an existing schema without destructive changes.
- Tenant isolation tests cover every new merchant-scoped table.
- A pending/unknown attempt prevents a duplicate attempt on another rail.
- SaaS fee calculations include only verified eligible transactions and create separate invoices.
- Direct UPI never auto-verifies without authoritative bank evidence.
- Refunds and disputes never claim final outcomes before provider confirmation.
- No live provider is advertised as active until credentials, account approval, webhook and status checks pass.
