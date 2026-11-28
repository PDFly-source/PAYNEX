# Merchant-owned UPI ID setup

An active PAYNEX merchant can save its own UPI VPA using the authenticated API:

```http
POST /api/v1/merchant/upi
content-type: application/json
x-api-key: <merchant-api-key>

{"upi_id":"merchant@bank"}
```

The API validates the VPA shape, stores it on that merchant's profile, and writes an audit event. It does not validate bank-account ownership or merchant eligibility; the operator must independently verify that the VPA belongs to the merchant and that the bank permits the intended business use.

After setup, payment-link checkout can return a UPI intent/QR payload for the merchant's VPA. The payer may choose a compatible UPI app such as Paytm, PhonePe, Google Pay or BHIM. Having Paytm installed does not turn a personal UPI ID into a merchant account, provide a payment-status API, or authorize automatic confirmation. The transaction remains pending until an authorised PSP/bank integration confirms it server-to-server.

Do not submit a Paytm password, UPI PIN, OTP, full bank credentials, or API secrets to this endpoint. Only the merchant's public UPI ID/VPA is accepted.
