# PAYNEX 10-System API — Phase 1

Base URL: your deployed PAYNEX Worker URL. All merchant routes require the header x-api-key: <merchant key> (or Bearer token). Amounts are integer minor units (INR paise). All endpoints are HTTPS.

## Implemented in the foundation branch

| Method | Endpoint | Purpose |
|---|---|---|
| POST | /api/v1/orders | Create a merchant-owned order |
| GET | /api/v1/orders | List the authenticated merchant's orders |
| POST | /api/v1/payment-attempts | Create an idempotent attempt using configured live rails |
| GET | /api/v1/payment-attempts | List payment attempts |
| POST | /api/v1/payment-attempts/:id/confirm-direct-upi | Record merchant manual bank-statement confirmation for an eligible Direct UPI attempt |
| POST | /api/v1/provider-connections | Save per-merchant provider connection; credentials encrypted server-side |
| GET | /api/v1/provider-connections | List connection metadata; never returns credentials |
| POST | /api/v1/routing-rules | Create amount/currency/rail routing rule |
| GET | /api/v1/routing-rules | List merchant routing rules |
| GET | /api/v1/reconciliation | List reconciliation batches |
| GET | /api/v1/reconciliation/:id | Read a merchant-owned batch and its matched/unmatched rows |
| POST | /api/v1/reconciliation/rows | Import up to 500 statement rows for exact-reference matching |
| GET | /api/v1/saas/billing | Read SaaS billing profile and invoices |
| GET | /api/admin/merchants/:id/reviews | Admin-only review records |
| POST | /api/admin/merchants/:id/reviews | Admin records identity/business/bank ownership review |
| POST | /api/admin/merchants/:id/saas-billing | Admin configures separate SaaS fee/subscription/exemption |

Existing API routes remain available for payment links, offers, subscriptions, webhooks, analytics, refunds, merchant UPI and transaction listing.

## Create an order

    POST /api/v1/orders
    x-api-key: pn_live_...
    content-type: application/json

    {
      "order_number": "INV-10021",
      "amount_minor": 159900,
      "currency": "INR",
      "customer_ref": "customer-42",
      "description": "Annual membership"
    }

## Create a payment attempt

    POST /api/v1/payment-attempts
    x-api-key: pn_live_...
    idempotency-key: order-INV-10021-attempt-1
    content-type: application/json

    { "order_id": "ORDER_UUID" }

The API selects only rails that are active for that merchant in live mode. Direct UPI is eligible only when the merchant account is typed as business and bank ownership review is approved. Personal UPI IDs are excluded from public checkout. A created attempt is not a successful payment. An unresolved created, pending or unknown attempt blocks a second rail attempt.

## Configure a merchant provider

    POST /api/v1/provider-connections
    x-api-key: pn_live_...
    content-type: application/json

    {
      "provider_code": "merchant-provider",
      "rail_type": "upi_api",
      "environment": "test",
      "credentials": { "api_key": "..." },
      "public_config": {}
    }

The response is pending_review. Secret material is encrypted using the Worker's WEBHOOK_ENCRYPTION_KEY; it is never returned by the read endpoint. Live use requires an approved merchant, provider account and operator activation. Never send production secrets to a test environment.

## Add a routing rule

    POST /api/v1/routing-rules
    x-api-key: pn_live_...
    content-type: application/json

    {
      "priority": 10,
      "min_amount_minor": 0,
      "max_amount_minor": 500000,
      "currency": "INR",
      "allowed_rails": ["upi_api", "direct_upi"],
      "fee_mode": "merchant_absorbs"
    }

Rules are preferences only. They do not grant payment network access or override provider availability.

## Import bank statement reconciliation rows

    POST /api/v1/reconciliation/rows
    x-api-key: pn_live_...
    content-type: application/json

    {
      "file_name": "statement-2026-11.csv",
      "rows": [
        { "external_reference": "PROVIDER-REF-123", "amount_minor": 159900, "currency": "INR", "posted_at": "2026-11-29T10:30:00+05:30" }
      ]
    }

Rows match only existing transactions with an exact provider reference, amount and currency. This endpoint does not turn a customer-submitted UTR into payment success. Unmatched or mismatched rows go to review.

## Merchant approval gate

An administrator records separate approved reviews for identity, business and bank_ownership at /api/admin/merchants/:id/reviews. Merchant approval and live API-key issuance are blocked until all three are approved. Evidence is reviewed by the operator; this API does not perform automated KYC or identity-document verification.

## Operational configuration

- WEBHOOK_ENCRYPTION_KEY: required to encrypt provider credentials.
- ADMIN_API_TOKEN: required for admin routes.
- CORS_ORIGIN: exact allowed dashboard origins.
- Provider credentials and live activation remain disabled until merchant onboarding, provider approval, webhook signatures and status API contract tests pass.

## Not yet implemented in this phase

- Live SMEPay, Razorpay, Cashfree or other provider adapters for merchant-owned credentials.
- Automatic bank feed integration; Direct UPI reconciliation requires merchant statement import/manual review.
- Provider-confirmed refund API execution and chargeback submission.
- PDF tax invoice renderer, Tally-specific export certification, mobile SDKs, and full mini-storefront UI.
- A successful end-to-end live transaction.

PAYNEX does not hold, pool, route or settle customer funds. Provider agreements, KYC, commercial terms and payment-network permissions belong to each merchant and its chosen authorised provider.

## Confirm a Direct UPI payment after bank review

    POST /api/v1/payment-attempts/ATTEMPT_UUID/confirm-direct-upi
    x-api-key: pn_live_...
    content-type: application/json

    {
      "merchant_confirmed_in_bank_statement": true,
      "bank_reference": "BANK-UTR-123456",
      "bank_posted_at": "2026-11-29T17:00:00+05:30",
      "bank_amount_minor": 159900,
      "currency": "INR"
    }

This route is restricted to an unresolved Direct UPI attempt and requires exact amount/currency plus a unique bank reference. It records the merchant's explicit attestation after the merchant checks its own bank statement, then marks the order paid. PAYNEX does not independently access the bank account; do not use a customer-provided screenshot or typed UTR as proof without checking the actual bank credit.

## Configure SaaS billing (admin only)

    POST /api/admin/merchants/MERCHANT_UUID/saas-billing
    x-admin-token: <admin token>
    content-type: application/json

    {
      "billing_mode": "transaction_fee",
      "fee_basis_points": 100,
      "grace_days": 7,
      "own_business_exempt": false
    }

The scheduled monthly invoice cycle reads only verified INR transactions from the previous calendar month. It creates a separate PAYNEX SaaS invoice and per-transaction fee lines. It does not deduct fees from customer payments or merchant settlements. The merchant's own account can be exempted by an administrator. Tax is not calculated by this cycle; GST treatment and invoice tax configuration must be completed separately before issuing tax invoices.

## PAYNEX V2 merchant ledger

The merchant ledger is an immutable accounting mirror for verified merchant receipts. It does not move funds and must not be represented as a PAYNEX-held balance or settlement.

    GET /api/v1/ledger/journals
    x-api-key: pn_live_...

Returns the authenticated merchant's latest journals, including transaction ID, evidence type, currency, amount and posting time.

    GET /api/v1/ledger/journals/JOURNAL_UUID
    x-api-key: pn_live_...

Returns one merchant-owned journal and its debit/credit lines. The API returns 404 for journals belonging to another merchant.

A journal is posted only for a transaction already in `verified` state and requires a SHA-256 evidence hash from the trusted provider event/status response or the merchant's explicit bank-statement review attestation. The current standard mirror posts a debit to the external merchant bank/UPI cash account and a credit to merchant collection clearing. This is bookkeeping for a receipt already made to the merchant; it does not initiate a transfer, hold customer money, or prove a settlement beyond the supplied verification evidence.

Apply the additive migration `worker/migrations/0020_v2_double_entry_ledger.sql` to the target D1 database before enabling the new ledger endpoints. The Worker test workflow validates a clean local schema plus migrations 0009, 0010 and 0011.

## Merchant UPI address manager

    GET /api/v1/merchant/upi
    x-api-key: pn_live_...

Returns the authenticated merchant's UPI ID, account type, ownership-review state and whether public Direct UPI checkout is eligible.

    POST /api/v1/merchant/upi
    x-api-key: pn_live_...
    content-type: application/json

    { "upi_id": "business@bank", "account_type": "business" }

Saving or changing the UPI ID resets bank-ownership approval. A personal UPI profile is for private testing only and cannot be used for public merchant checkout. Public Direct UPI requires a business UPI account plus administrator-approved bank ownership. The merchant dashboard exposes this profile and readiness state.

## Dynamic UPI QR

When hosted checkout creates a Direct UPI intent, it now renders that exact intent as a dynamic QR using a locally vendored QRCode.js library. The QR payload is generated in the browser from the Worker's UPI intent; no third-party QR API or CDN receives payment details. Scanning or opening the intent still does not confirm payment; the customer must authorise inside their UPI app and payment remains pending until trusted evidence or merchant bank-statement review.

The Merchant Dashboard also renders a **static UPI QR** (no preset amount) only after the business UPI profile is ownership-approved. Merchants can download the PNG for display/printing. The hosted checkout separately renders a transaction-specific dynamic QR containing the exact amount and reference.

## Provider adapter readiness

Provider connection records are onboarding/configuration metadata. The orchestrator only considers a provider connection if the server has a registered adapter for that exact provider code and rail. A complete adapter must implement create-payment, fetch-status, webhook verification and refund methods. The current V2 registry is intentionally empty; external UPI API/gateway rails remain unavailable until an approved, tested adapter is added. Do not mark a connection active as a substitute for adapter implementation.
