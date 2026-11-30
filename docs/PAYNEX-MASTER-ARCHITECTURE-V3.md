# PAYNEX — Complete Master Architecture V3

**Status:** Authoritative target architecture. This supersedes the V2 target for new work while preserving existing APIs, data, dashboards and migrations. All changes are additive and tenant-scoped.

## 1. Product objective

PAYNEX is an independent SaaS commerce and payment-management platform for the owner's business and public multi-merchant use. PAYNEX owns the dashboard, storefront, checkout experience, order engine, payment orchestration software, verification evidence workflow, internal ledger, reconciliation, invoicing, reporting, developer APIs and operations console. Customer funds flow directly to the merchant's eligible bank/payment-provider relationship. PAYNEX does not custody, pool, lend or settle customer funds in Phases A/B.

No merchant must use a Paytm Business, PhonePe Business or Google Pay Business app as a PAYNEX product dependency. A customer may use any supported UPI app/bank app when paying by UPI. Non-UPI rails require their own eligible bank/acquirer/provider access. PAYNEX cannot move real money without an actual payment rail.

## 2. Operational phases

### Phase A — Independent core (ACTIVE)

- Public website, merchant portal, admin portal, customer checkout/status and developer documentation.
- Merchant applications, identity/business/bank ownership review, RBAC, tenant isolation and audit trail.
- Merchant storefront, catalog/offers, order engine, payment links, invoices, payment requests and expiry/reminders.
- Merchant-owned business UPI ID/QR/intent and direct-to-merchant bank transfer instructions (NEFT/IMPS/RTGS).
- Cash payment recording and other offline payment records, explicitly labelled as manually recorded.
- Merchant bank statement CSV import, deterministic reconciliation, duplicate/mismatch detection and review queue.
- Immutable double-entry internal accounting journal, merchant transaction records, PAYNEX SaaS billing, reports and analytics.
- API keys, idempotency, webhook delivery/retry, backups, monitoring and CI/CD.

A generated UPI QR/intent or bank transfer instruction is initiation only. Direct UPI statement review may be recorded as a merchant attestation, not represented as PAYNEX independently querying the bank.

### Phase B — Advanced orchestration (ACTIVE SOFTWARE; CONNECTIVITY CONDITIONAL)

- Provider-neutral payment orchestrator, routing rules, retry/timeout/failover controls and normalised provider states.
- Provider adapter contract for create, fetch-status, webhook verification and refunds.
- Authenticated signed webhooks, event replay protection, provider status polling, verification evidence, risk scoring and anomaly flags.
- Bank statement and provider settlement file import, matching, reconciliation batches, manual review and audit history.
- Refund request/approval/tracking, disputes, settlement status tracking, merchant analytics and operational monitoring.
- Versioned REST API, SDK contracts, API logs, webhook replay, sandbox and multi-store/branch operations.
- UPI AutoPay only through a supported authorised provider/bank mandate flow.

Provider connection metadata or stored credentials do not activate a rail. Live processing requires merchant provider onboarding, contractual permission, a completed adapter, test evidence, production secrets and explicit operator enablement. The current provider registry is empty; no live provider adapter is claimed by this V3 increment.

### Phase C — Future regulated operator (LOCKED)

- Own Payment Aggregator/PSP/TPAP operations, direct NPCI participation, escrow, pooled settlement, own switch/network processing and regulated fund management.
- These modules are not callable or activatable through environment flags, merchant settings or API configuration. Any future activation requires documented legal review, applicable RBI/NPCI authorisation, eligible bank/network partnerships, compliance programme, audits, operational readiness and a separate reviewed release.

## 3. Automatic payment verification — strict evidence model

1. **Authorised bank transaction feed/status API:** automatic confirmation only after the account holder authorises a supported bank interface and the provider is permitted to deliver authenticated credit data. Match merchant account, payee, currency, exact amount, bank reference, timestamp and order/payment attempt; enforce uniqueness and replay protection.
2. **Authorised provider webhook/status API:** verify signature, timestamp, event ID, provider transaction/order references, merchant, amount and currency; independently fetch status where supported.
3. **Bank statement import:** parse and match exact merchant-owned bank reference/amount/currency/date, detect duplicates and route ambiguous rows to review. Automated matching is not live bank connectivity and must not claim instant bank verification.
4. **Merchant attestation:** an authorised merchant user confirms they checked the credit in their own bank statement. Record actor, timestamp, statement batch and evidence hash. Label as merchant-attested, not bank/API verified.

Never mark PAID from a screenshot, redirect, client callback, app-launch result, payer-entered UTR alone, generated reference, or unmatched/ambiguous statement row. No trusted evidence means PENDING/UNKNOWN/REVIEW. Duplicate credits must not fulfil more than one order. Ledger posting and fulfilment are idempotent and occur only after the relevant verification/attestation policy passes.

**Current hard limitation:** production code has statement-row matching and merchant bank-statement attestation, but no trusted live bank feed and no active provider adapter. Therefore instant, fully automatic bank-confirmed Direct UPI verification for every merchant is not currently available. No software-only workaround can create bank evidence without a supported authorised interface.

## 4. Canonical flow

Merchant application → identity/business/bank ownership review → merchant live eligibility → order → payment attempt → merchant-owned QR/UPI intent or bank instructions / approved provider checkout → customer pays directly to merchant → trusted bank/provider evidence or statement import → exact matching and risk checks → verified/merchant-attested/review/pending state → idempotent ledger and fulfilment → merchant webhook/receipt → reconciliation and reporting.

## 5. Financial and security invariants

- Amounts stored as integer minor units; INR uses paise.
- Merchant scoping on every read/write; no cross-tenant identifiers or evidence access.
- Immutable append-only ledger; balanced debit/credit entries; evidence hash and source retained.
- PAYNEX internal ledger is not a bank balance, wallet, escrow or settlement account.
- Refund button creates a workflow; actual bank/provider refund requires the corresponding rail and separate evidence.
- No UPI PIN, OTP, card PAN/CVV or internet-banking credentials collected or stored.
- Provider secrets encrypted server-side; never returned from read APIs or exposed in client code.
- Idempotency, replay protection, rate limits, audit logs, backups, disaster recovery and least-privilege secrets.
- Phase C remains hard-locked. No SMS listener or email listener.

## 6. Deployment model

GitHub repository PDFly-source/PAYNEX is source of truth. Cloudflare Worker paynex-api and D1 paynex-db are production runtime/data. GitHub Pages hosts public portal assets. Staging Worker/D1 are isolated. Production releases require a verified backup, additive migration review, tests, schema checks, Worker/dashboard deploy, health/auth smoke tests and rollback readiness. Never claim production acceptance from a green build alone.

## 7. Implementation status policy

A module is implemented only when source, tests, migration and relevant UI/API are present; deployed only when production release and live endpoint/schema are verified; operational only when external dependencies and real end-to-end checks pass. A provider adapter interface is not an active payment rail. A CSV match is not live bank verification.
