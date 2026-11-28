# PAYNEX Paytm PG integration and ₹1 test plan

## Implemented in this branch

- Paytm's documented v1 Initiate Transaction API with a signed JSON body.
- Paytm's documented v3 Order Status API for server-to-server verification.
- Paytm checksum generation/verification using WebCrypto AES-128-CBC + SHA-256; no Node native crypto dependency.
- Signed Paytm callback validation. Callback data is only a trigger: PAYNEX still calls the v3 status API before changing payment state.
- One-minute scheduled polling of Paytm-pending transactions, with a 45-second per-transaction polling guard.
- Exact order ID, MID, INR amount and provider transaction ID checks.
- Automatic subscription fulfilment only after status API verification.
- Hosted Paytm JS Checkout UI in the PAYNEX checkout page.
- Paytm is restricted to the single PAYNEX-owned merchant record configured as `PAYTM_OWNER_MERCHANT_ID`. It is not a switch for collecting or settling funds for arbitrary PAYNEX merchants.

## Disabled by default

`worker/wrangler.toml` keeps:

- `PAYTM_ENABLED = "false"`
- `PAYTM_ENVIRONMENT = "staging"`
- `PAYTM_OWNER_MERCHANT_ID = ""`

Do not change these until Paytm has approved the business, merchant category, settlement account and PG product. Set the MID and merchant key only in the Cloudflare Worker environment; never commit or paste them into chat.

Required Worker configuration:
- `PAYTM_ENABLED=true` only after onboarding.
- `PAYTM_ENVIRONMENT=staging` for sandbox; use `production` only after successful staging sign-off.
- `PAYTM_OWNER_MERCHANT_ID=<PAYNEX owner merchant UUID>` from the approved PAYNEX merchant record.
- `PAYTM_WEBSITE_NAME` must match the exact website name issued/configured in the Paytm merchant dashboard (staging defaults to `WEBSTAGING`; production must be explicit).
- `PAYTM_MID` and `PAYTM_MERCHANT_KEY` as protected Worker secrets/variables.
- Public callback URL: `https://paynex-api.sbn50088.workers.dev/api/providers/paytm/callback` (must be registered/allowed in Paytm merchant configuration).

## D1 migration prerequisite

Apply and verify migration 0008 before deploying this branch. It adds verification tables and the `provider_code` / `provider_order_id` transaction columns.

From `worker/` after backup/review:

```sh
npm run db:migrate:verification
```

Do not run against production until the migration has been reviewed and the D1 database has a recoverable backup.

## Create the ₹1.00 subscription test offer

First open the Admin Console, create a pending merchant using the PAYNEX legal/display name and contact email, then approve it to issue a one-time API key. Connect the Merchant Dashboard with that key. Use the authenticated PAYNEX owner merchant API key to create the offer. This creates a one-time ₹1 payment that grants a 30-day subscription entitlement; it is **not** an AutoPay mandate or recurring debit.

```sh
curl -X POST "https://paynex-api.sbn50088.workers.dev/api/v1/offers" \
  -H "content-type: application/json" \
  -H "x-api-key: $PAYNEX_OWNER_API_KEY" \
  -d '{
    "title": "PAYNEX ₹1 Live Test Subscription",
    "description": "Controlled one-rupee payment verification test",
    "kind": "subscription",
    "amount_minor": 100,
    "currency": "INR",
    "duration_days": 30,
    "metadata": { "test_only": true, "test_amount_minor": 100 }
  }'
```

The response includes a `payment_link_id` and `checkout_url`. Open the returned checkout URL to test the complete flow.

## Staging acceptance checklist

- [ ] Paytm staging merchant credentials work and checksum vectors pass.
- [ ] Initiate API returns a txnToken and the Paytm checkout iframe opens.
- [ ] Successful ₹1.00 sandbox payment is found by v3 Order Status API.
- [ ] PAYNEX marks the exact transaction verified only after signed status response validation.
- [ ] Subscription entitlement is created once; duplicate callback/status polling does not duplicate it.
- [ ] Pending / NO_RECORD_FOUND remains pending.
- [ ] TXN_FAILURE does not activate subscription.
- [ ] Wrong order ID, MID, amount, checksum and provider transaction ID are rejected.
- [ ] Refund and refund-status flow is tested separately.
- [ ] Webhook delivery and audit records are checked.
- [ ] Paytm approves the intended live settlement account and the minimum permitted live transaction amount.

## Real ₹1 test gate

A real ₹1 payment is allowed only after Paytm confirms in writing that:
1. the PAYNEX merchant account is activated for production PG;
2. the settlement bank account is accepted for commercial settlements;
3. ₹1.00 is an allowed live transaction amount for this merchant/product category;
4. the applicable fees, GST and settlement timing are known.

Do not use a personal savings account for commercial settlements unless both the bank and Paytm explicitly confirm that it is permitted. No production payment is enabled by this code change.

## Important distinction

The one-time ₹1 test validates payment collection and a 30-day subscription entitlement. It does not validate recurring billing. UPI AutoPay / card recurring requires a separately enabled subscription product, mandate consent, pre-notification, renewal and cancellation APIs, and separate tests.

## Official Paytm references

- [Initiate Transaction API](https://www.paytmpayments.com/docs/api/initiate-transaction-api/)
- [Transaction Status API v3](https://www.paytmpayments.com/docs/api/v3/transaction-status-api/)
- [Checksum documentation](https://www.paytmpayments.com/docs/checksum/)
- [Callback and webhook documentation](https://www.paytmpayments.com/docs/callback-and-webhook)
- [Paytm JS Checkout invoke flow](https://www.paytmpayments.com/docs/jscheckout-invoke-payment)
