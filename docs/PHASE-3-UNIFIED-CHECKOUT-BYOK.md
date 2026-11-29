# PAYNEX Phase 3 — Unified Checkout, BYOK and Direct UPI

## Scope and release posture

This phase adds a portable checkout-session contract shared by browser checkout, WebApps and native mobile clients; a short-lived capability-token SSE status stream; merchant-controlled optional unique-paise offsets for direct UPI; and a secure BYOK credential-onboarding registry.

This is a Draft/staging foundation. It does not enable any new live PSP adapter, Account Aggregator connection, automatic UTR verification, or money movement. A stored credential is always `pending_review`; the provider registry currently marks every BYOK adapter as not checkout-enabled. Existing platform Paytm configuration is unchanged.

## Unified Checkout Session API

### Create

`POST /api/checkout-sessions`

Request:
```json
{
  "payment_link_id": "32-character-payment-link-id",
  "customer_ref": "optional-customer-reference",
  "customer_email": "optional@example.com"
}
```

The response retains the existing pending transaction semantics and adds:
```json
{
  "transaction_id": "transaction-uuid",
  "status": "pending",
  "amount_minor": 10001,
  "base_amount_minor": 10000,
  "unique_paise_offset_minor": 1,
  "checkout_session": {
    "id": "session-uuid",
    "token": "one-time-capability-token",
    "events_url": "/api/checkout-sessions/session-uuid/events"
  }
}
```

All amounts are integer paise. The session token is returned once, stored only as a SHA-256 hash, and expires after 30 minutes. Clients must keep it private and must not place it in analytics or application logs.

### Status stream

Open an EventSource to `GET /api/checkout-sessions/{id}/events?token={token}`. The stream emits `status` events with the same status shape as the existing status API. It sends heartbeat comments and closes after a bounded connection window; clients should reconnect while the session is still valid. Polling `GET /api/pay/status/{transaction_id}` remains a fallback for clients that do not support SSE.

SSE is a status transport, not a payment-verification source. Only the existing authorised server-to-server provider confirmation can move a transaction to `verified`.

## Direct UPI unique-paise offset

The merchant preference is opt-in and disabled by default. An enabled merchant can choose a maximum offset of 1–9 paise. PAYNEX reserves a unique offset for the same merchant and base amount using a D1 primary key and a 15-minute reservation expiry. If all slots are occupied, checkout fails closed with a capacity error; it does not silently reuse an occupied offset.

The actual UPI intent and transaction amount include the offset. The checkout response exposes both base and payable amounts. The offset is not a payment confirmation and must never be used to mark a transaction verified. It is not applied to PSP checkout.

## BYOK adapter onboarding

Merchant credentials are encrypted with the existing Worker AES-GCM secret before storage. The API never returns credentials. New connections remain `pending_review`; they are not used for checkout. The registry defines the provider-neutral conformance contract for Paytm, PhonePe, Razorpay and Cashfree, but the entries are not live BYOK adapters in this phase.

A provider may only be enabled after its official merchant API access is confirmed, credentials are validated server-side, signed webhooks and authoritative status lookups are implemented, amount/currency/order/merchant references are matched, refund behaviour is tested, and the commercial/legal onboarding is reviewed. Never paste provider secrets into chat or commit them to Git.

## Safe fallback, refunds and billing

- Never route a second payment attempt while the first provider attempt is pending or unknown.
- UPI Intent, QR, screenshots, SMS/email notices and a UTR typed by a customer are not authoritative payment proof.
- Refund requests do not move money. Only a provider/bank-confirmed refund event can mark a transaction refunded.
- Commission accrues only after authoritative verified payment and reuses Phase 2's separate invoice ledger.
- Account Aggregator is a future adapter only; it requires an eligible AA/FIU/FIP arrangement and explicit consent. It is not a payment execution rail or a guaranteed instant payment notification.

## Required before live use

Provider-specific onboarding, security review, credential rotation/revocation, authenticated browser and mobile QA, staging payment/refund conformance tests, D1 migration on isolated staging, and a legal review of PAYNEX's actual funds-flow and commercial model. No production migration, production deployment or production money movement is authorised by this PR.
