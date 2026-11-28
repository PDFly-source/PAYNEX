# Personal UPI ID: safe PAYNEX setup

The owner supplied a personal UPI VPA. PAYNEX can store the VPA for generating a UPI intent/QR, but this is **not** a merchant acquiring integration and does not provide payment-status confirmation.

## Configuration

Authenticated endpoint:

```http
POST /api/v1/merchant/upi
content-type: application/json
x-api-key: <merchant-api-key>

{"upi_id":"your-vpa@bank","account_type":"personal"}
```

The response explicitly labels the collection mode `upi_intent_unverified`. The UPI ID is public payment-address data; never send a UPI PIN, OTP, Paytm password, bank login, or card credentials.

## Important restrictions

- A personal UPI ID is not automatically approved for commercial collections. Check with the bank and comply with applicable tax, consumer, and payment rules before using it for public business payments.
- A UPI deep link or QR only starts a payment in the payer's UPI app (Paytm, PhonePe, Google Pay, BHIM, etc.). It is not proof that funds were received.
- UPI intent checkout transactions remain `pending` until an authorised PSP/bank server-to-server integration confirms the exact transaction, amount, currency, payee, and reference.
- Do not activate subscriptions, issue paid entitlements, or mark an order successful based on a screenshot, payer claim, app-return event, SMS/notification parsing, or UTR typed by the payer.
- Do not use notification-listener automation as a substitute for a provider API/webhook.
- A real ₹1 test must wait until the receiving bank/provider confirms the collection route and a trusted verification mechanism is available.

## Recommended next step

Obtain a bank-approved merchant collection facility or an authorised PSP's UPI collect/intent integration with server-side status API/webhooks. Then configure provider credentials as server secrets and run sandbox, duplicate-event, mismatch, refund, and reconciliation tests before production.
