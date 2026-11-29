# PAYNEX Architecture V2 — Independent Payment Infrastructure

**Status:** Authoritative target architecture. This document combines the existing PAYNEX 10-system foundation with the new Direct-to-Merchant → Independent Payment Orchestration → Licensed Independent Payment Operator strategy. It is an additive architecture upgrade; it does not replace existing checkout, payment-link, offers, subscriptions, refunds, webhook, analytics, merchant/admin portals, or existing data.

## 1. Product direction

PAYNEX is a merchant-owned commerce, checkout, payment orchestration, reconciliation, billing and developer platform. The platform builds and controls its own product technology. Customer funds must flow directly from the customer through the merchant's eligible bank/payment relationship. PAYNEX must not pool, custody, lend, store, or settle customer funds in Phase A or Phase B.

### Independence stages

- **Phase A — PAYNEX Direct-to-Merchant:** merchant-owned business UPI ID; PAYNEX-generated QR, payment link and UPI intent; order and internal ledger; statement import and merchant-reviewed reconciliation. Lowest infrastructure dependency. Suitable for prototypes and the owner's own eligible merchant account. Public merchant activation requires bank/provider terms and applicable compliance.
- **Phase B — PAYNEX Independent Payment Orchestration:** PAYNEX-owned API, checkout, QR/link/intent engine, transaction state machine, routing, reconciliation, risk and ledger. Connectivity is through each merchant's approved bank/PSP/acquirer account or other authorised bank data interface. PAYNEX controls orchestration technology, not the regulated payment network.
- **Phase C — PAYNEX Licensed Independent Payment Operator:** a separate regulated business capability, only after all required RBI/NPCI/bank authorisations, network participation, compliance programme, audits and settlement arrangements are obtained. This is a future regulated programme, not an enabled feature or a shortcut.

Progression between phases is gated. Phase C must remain disabled until legal and regulatory authorisation is independently confirmed.

## 2. Platform surfaces and core control plane

- Public website and product documentation
- Merchant dashboard and merchant storefront
- Customer checkout and payment status page
- Admin portal and operations console
- Developer portal, API reference and sandbox
- API gateway, authentication, session management and RBAC
- Merchant onboarding, KYC/KYB and account ownership review
- Unified payment orchestrator
- Order engine and canonical transaction state machine
- Pricing, platform SaaS fee and merchant fee-display engine

The existing Worker/D1 backend, merchant/admin portals and public checkout remain the initial implementation foundation. New modules must integrate through versioned APIs and additive database migrations.

## 3. Collection and payment initiation

- Hosted checkout and reusable checkout sessions
- Payment links and payment requests
- Dynamic QR and merchant static QR
- UPI intent/deep link
- Merchant UPI address and bank-account ownership manager
- Invoice-linked payment requests
- Storefront cart/order checkout
- Customer return/status page and polling/SSE status updates

PAYNEX may generate a QR, link or intent from merchant-provided details. Generating an initiation payload is not proof that a payment was authorised, processed or settled.

## 4. Payment connectivity adapters

1. **Direct Merchant UPI:** merchant-owned business UPI ID/QR and intent; no PAYNEX custody. Bank statement import and merchant review are the initial confirmation workflow.
2. **Merchant Bank/PSP UPI API:** adapter contract for a merchant's own approved bank/PSP account, including create, fetch status, verify webhook and refund operations where supported.
3. **Acquirer adapter:** future integration for an eligible merchant/acquirer relationship.
4. **Optional merchant gateway adapter:** merchant-owned gateway account and credentials; never a shared PAYNEX collection account for unrelated merchants.
5. **Future licensed network adapter:** Phase C only after authorisation.

Adapters are replaceable, merchant-scoped and disabled by default until onboarding, credentials, provider permissions, signed webhook verification and contract tests pass. No provider is represented as live merely because an adapter interface or settings form exists.

## 5. Verification and risk engine

- Customer authorisation occurs inside the customer's UPI app; PAYNEX never collects or sees the UPI PIN, OTP or app credentials.
- Authenticated provider/bank webhooks with signature, timestamp and replay validation
- Bank-supported transaction-status verification where available
- Bank statement import and reconciliation
- UTR/reference matching as a reconciliation aid, not standalone proof
- Exact merchant, order, amount, currency, payee and provider-account validation
- Duplicate event/reference detection and idempotency
- Fraud/risk signals, velocity controls, abuse detection and manual review
- Audit evidence and reason-coded decisions

**Trusted evidence rule:** only authenticated server-to-server provider evidence or an authorised bank feed/status interface can automatically set a payment to verified. Direct UPI statement CSV may support a controlled merchant review process; the merchant's explicit review is recorded as an attestation, not represented as independent PAYNEX bank verification. Screenshots, client redirects, app callbacks and payer-entered UTR alone never mark a payment successful.

## 6. Financial core

- Immutable, append-only double-entry accounting journal
- Merchant-scoped transaction and order ledger
- Platform SaaS receivables tracked separately from merchant payment funds
- Reconciliation batches, statement parser and deterministic matching
- Settlement status tracking from trusted provider/bank evidence
- Refund request, approval and provider-confirmed refund lifecycle
- Dispute/chargeback evidence and deadline management
- Financial exports and immutable report snapshots

The PAYNEX ledger is an internal record. A ledger entry does not itself move funds or prove that bank settlement occurred. Merchant payables/settlement views must only describe externally evidenced amounts and states; PAYNEX must not create a pooled payable balance or promise to settle merchant funds.

## 7. Existing 10 systems retained and expanded

1. Payment Connectivity
2. All-in-One Collection
3. Merchant Security, KYC/KYB and Risk
4. Smart Payment Orchestration and Routing
5. Invoice, Accounting and Financial Exports
6. Developer Webhook Hub and Sandbox
7. PAYNEX SaaS Billing and Analytics
8. Reconciliation Intelligence
9. Refund and Dispute Operations
10. Storefront, Offers and Order Management

Existing payment links, offers, subscriptions, refunds, transactions, provider events, webhooks, merchant records, dashboards and analytics are preserved. New V2 capabilities extend these systems rather than replacing them.

## 8. Subscription and recurring billing

- PAYNEX SaaS plans and merchant usage billing
- Billing scheduler, invoice generation and payment reminders
- UPI AutoPay mandate integration only through a supported and authorised provider/bank flow
- Renewal links as the Phase A fallback where mandates are unavailable
- Upgrade/downgrade, proration policy and dunning
- Usage-based billing and plan entitlements

A scheduled renewal link is not an automatic debit. AutoPay must not be simulated or claimed without a real supported mandate lifecycle and authenticated mandate/payment status.

## 9. Merchant operations

- Merchant registration and onboarding
- KYC/KYB and business ownership verification
- Bank account/UPI ownership verification
- Admin review queue and auditable approval decisions
- Store settings, branding, roles and scoped permissions
- Transactions, orders, refunds, subscriptions and reconciliation
- Merchant analytics, reports and exports
- Live-mode eligibility and revocation

Identity approval, business approval, bank ownership approval and provider approval are separate controls. Public merchant live collection remains disabled until all required controls pass.

## 10. Developer platform

- Versioned public API and API keys
- Scoped, hashed, revocable API credentials
- Idempotency keys for payment/order mutations
- Signed webhook delivery, retries, dead-letter state and controlled replay
- Sandbox simulation for success, failure, pending, timeout, refund and duplicate events
- SDKs, API logs, versioned documentation and test credentials

Sandbox events must be visibly marked as test data and must never create live money movement or production settlement claims.

## 11. Security, privacy and compliance

- Encryption in transit and at rest; server-side secret storage
- Tenant isolation enforced in every merchant-scoped query and object lookup
- RBAC and identity-aware admin access
- Immutable audit logs for privileged and financial state changes
- Rate limits, abuse/fraud monitoring and incident alerts
- Data minimisation, retention controls, backup and disaster recovery
- Secure webhook signatures, timestamp tolerance and replay protection
- Regulatory/legal review gates for every new payment capability

No UPI PIN, OTP, card PAN/CVV or internet-banking password may be collected or stored. No Email Listener or App Notification Listener is part of this architecture. No notification/screenshot/UTR scraping may be used as authoritative payment confirmation.

## 12. Infrastructure and deployment

Initial low-dependency implementation:
- Cloudflare Worker for API and server-side orchestration
- Cloudflare D1 for current relational data foundation
- Durable queues/Queues or equivalent for webhook delivery and scheduled jobs where available
- Object storage for statements, invoices and evidence with strict access controls
- Monitoring, structured logs, alerting and audit trails
- CI tests, migration checks, staging deployment and controlled production release

PostgreSQL, Redis, dedicated queue infrastructure or other services may be introduced only when measured scale, consistency or operational requirements justify them. They are not mandatory dependencies for the Phase A prototype. Preserve current Cloudflare Worker/D1 deployment boundaries and keep staging and production isolated.

## 13. Canonical payment flow

Create Order → Create Payment Attempt → Generate QR/Link/Intent → Customer opens UPI app → Customer authorises with UPI PIN inside that app → Bank processes the payment → Obtain trusted provider/bank confirmation or statement evidence → Validate merchant/order/amount/currency/reference → Set verified/failed/pending/unknown/review → Post idempotent double-entry journal for verified event → Update order → Notify merchant/webhook → Track externally evidenced settlement.

### Confirmation decision

- Authenticated webhook: verify signature, timestamp, event uniqueness, merchant, order, amount and currency.
- Bank status API: authenticate the bank response and validate all transaction identifiers and values.
- Statement import: parse and match; unresolved or ambiguous items go to review. A merchant may attest after checking their own bank statement, with actor, timestamp, file/batch and evidence hash recorded.
- No trusted evidence: remain pending/unknown/review. Never infer success.

### State machine

Payment: created → pending → verified | failed | expired | unknown → review.

Only trusted evidence can move a payment to verified. A pending/unknown attempt blocks a second rail attempt until resolved or safely expired. Refund state is separate: requested → approved_waiting_provider → provider_pending → settled | failed.

## 14. Hard rules and non-negotiable boundaries

1. PAYNEX never collects UPI PIN, OTP or customer banking credentials.
2. PAYNEX never pools, holds, lends, stores or settles customer funds in Phase A/B.
3. Merchant funds flow directly to the merchant's own eligible bank/provider account.
4. Never mark payment successful from screenshots, client redirects, typed UTR or an internal ledger entry.
5. Never claim settlement solely because PAYNEX recorded a transaction.
6. Never use a shared PAYNEX gateway account to collect for unrelated merchants.
7. Never auto-fallback to another rail while an earlier attempt is pending/unknown.
8. Provider credentials remain merchant-scoped, encrypted and server-side.
9. SaaS invoices are separate from merchant collections; fees apply only to eligible verified transactions under the merchant's agreed plan.
10. SaaS overdue restrictions affect PAYNEX SaaS features only, never merchant funds or provider accounts.
11. Direct-to-Merchant functionality and regulated aggregation are separate products and permission gates.
12. No public merchant collection or settlement activity without applicable bank/provider approvals and legal compliance.
13. Phase C stays disabled until required RBI/NPCI/banking authorisations and operational controls are confirmed.
14. No Email Listener or App Notification Listener.

## 15. Delivery roadmap and acceptance gates

### Phase A — Direct-to-Merchant prototype
- Merchant-owned business UPI profile and ownership review
- QR, link and intent generation
- Orders, payment attempts and customer status page
- CSV statement import, matching and merchant review attestation
- Internal double-entry journal for verified/attested records with evidence type clearly distinguished
- Own-business mode and public merchant approval gates
- No automatic bank verification claim without a trusted bank data source

**Exit gate:** end-to-end test with a controlled merchant account; duplicate-attempt protection; tenant isolation; evidence and audit checks; no customer-fund custody.

### Phase B — Independent orchestration
- Stable versioned payment API and adapter contract
- Approved merchant-owned bank/PSP/acquirer adapters
- Authenticated webhook and status verification
- Routing, reconciliation, refunds and developer sandbox
- Reliability, rate-limit, incident, backup/restore and security tests

**Exit gate:** provider written approval, merchant onboarding, signed webhook/status tests, refund contract tests, reconciliation and authenticated end-to-end QA.

### Phase C — Licensed operator
- Legal feasibility and licensing plan
- Required RBI/NPCI/bank authorisations and network participation
- Approved settlement model and safeguarding controls if applicable
- Compliance, audit, risk, grievance, security and operational programmes

**Exit gate:** formal authorisations and independent legal/compliance sign-off. No Phase C implementation may be described as operational before this gate.

## 16. Implementation instruction

Upgrade the existing PAYNEX repository in place. Keep existing working modules and records. Use additive migrations, versioned APIs, feature flags and backward-compatible changes. Do not merge the architecture branch, deploy a Worker, run production migrations, activate a provider or enable public live collection merely because this document is added. Every implementation increment must include tests and a truthful status update.


### Provider adapter execution gate
Provider connection records are configuration metadata, not executable payment rails. Phase B routing may select an external UPI API or gateway rail only when a complete adapter is registered with create-payment, fetch-status, verify-webhook and refund methods and the merchant connection is approved. Until such an adapter is implemented and tested, the registry is empty and those external rails are excluded from live routing. Direct UPI remains the only Phase A rail and still requires approved business UPI ownership for public collection.
