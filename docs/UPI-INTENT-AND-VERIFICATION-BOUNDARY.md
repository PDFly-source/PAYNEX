# UPI Intent: Payment and Verification Boundary

## What PAYNEX does

PAYNEX creates a UPI intent for the merchant-owned VPA associated with an active payment link. The intent contains:
- merchant VPA (`pa`)
- payee name (`pn`)
- exact INR amount formatted from integer paise (`am`)
- currency (`cu=INR`)
- PAYNEX transaction reference (`tr`)
- human-readable note (`tn`)

The builder validates the VPA shape, payee name, positive integer paise amount, INR currency and transaction reference before creating the intent. The hosted checkout may use the returned intent to open a UPI app or encode it as a QR payload.

## What this does NOT do

A UPI intent or QR is only a payment instruction. It does not:
- prove that the payer completed the payment;
- provide a trusted server-side payment status;
- guarantee that the bank/UPI app preserves the transaction reference;
- authorise PAYNEX to collect or settle funds for third-party merchants;
- replace an acquiring bank, authorised PSP, provider webhook or status API.

PAYNEX must keep the transaction `pending` until a trusted, authorised provider confirms the payment server-to-server and PAYNEX verifies the merchant, order, amount, currency, provider transaction ID and event authenticity. Customer screenshots, UTR entry, browser redirects, app-return signals, SMS and Android notification listeners are not sufficient evidence to mark a payment verified.

## Production verification options

1. Use an authorised bank/PSP integration that supports signed webhooks and/or authenticated status lookup for the merchant account.
2. For a merchant-owned account without an API, provide a clearly labelled manual reconciliation workflow. An operator must independently inspect bank/provider records; this is not instant automatic verification.
3. Keep unsupported providers disabled. Never infer payment success from matching amount or a customer-provided reference alone.

## Tests

`worker/test/upi-intent.test.js` covers valid intent construction, exact paise-to-rupee formatting, URL parameter encoding and rejection of malformed VPAs, invalid amounts, non-INR currencies and malformed references.
