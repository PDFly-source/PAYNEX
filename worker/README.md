# PAYNEX Worker

Cloudflare Workers API for the PAYNEX collection-only foundation.

## Local development

```bash
npm install
npx wrangler dev
```

## Deploy

```bash
npx wrangler deploy
```

The GitHub Actions workflow deploys this Worker on changes under `worker/**`. Configure the repository Actions secret `CLOUDFLARE_API_TOKEN` with a token scoped to the PAYNEX Cloudflare account and Workers Scripts:Edit.

## Database

Apply the schema to the configured D1 database:

```bash
npx wrangler d1 execute paynex-db --remote --file=./schema.sql
```

The schema is tracked in `schema.sql`. Run migrations deliberately; do not run destructive schema changes against production without a backup.

## API endpoints

- `GET /health`
- `GET /api/pay/:linkId`
- `POST /api/pay/:linkId/initiate` — creates a pending UPI-intent transaction; accepts optional `Idempotency-Key` to safely reuse the same initiation response for retries
- `POST /api/v1/payment-links` (merchant API key required)
- `GET /api/v1/payment-links` — list merchant payment links (merchant API key required)
- `POST /api/v1/payment-links/:linkId/disable` — disable an active payment link (merchant API key required)
- `GET /api/v1/transactions` (merchant API key required)
- `GET /api/v1/summary` — merchant-scoped transaction and payment-link KPIs plus five recent transactions (merchant API key required)
- `GET /api/v1/api-keys`, `POST /api/v1/api-keys`, `POST /api/v1/api-keys/:keyId/revoke` (merchant API key required; new keys are shown once)
- `POST /api/v1/webhooks` and `GET /api/v1/webhooks` (merchant API key required)
- `POST /api/v1/webhooks/:endpointId/disable` — disable a merchant-owned endpoint and stop its queued deliveries (merchant API key required)
- `GET /api/v1/webhook-deliveries` — list delivery history scoped to the authenticated merchant; supports `limit` and `offset`
- `POST /api/v1/webhook-deliveries/:id/retry` — requeue a failed delivery only when its endpoint is still enabled and owned by the merchant

## Current limitations

There is no public merchant registration or API-key provisioning endpoint yet. The database has no seeded merchant credentials. An operator must provision a merchant and API-key hash securely before the authenticated merchant endpoints can be used.

UPI intents are only payment initiation. The API intentionally keeps transactions in `pending`; no browser callback, screenshot, or UPI deep-link return can mark a transaction as paid. The signed UPI-partner webhook contract exists at `POST /api/providers/upi-partner/webhook`, but production verification is disabled until an authorised bank/PSP partner is contracted, provides this integration, and `UPI_PROVIDER_WEBHOOK_SECRET` is set. No SMS, email, screenshot, client redirect or UPI app return is accepted as settlement proof.

Do not expose API keys in frontend JavaScript. Set `CORS_ORIGIN` to a comma-separated list of exact dashboard origins; the API does not reflect arbitrary origins. API keys can be created and revoked per merchant; new plaintext keys are returned once only. Configure and verify the authorised provider integration, admin token, exact CORS origins, egress allowlist and production monitoring before live payment use.


## Provision the first merchant

Merchant provisioning is intentionally an operator-only local task; there is no public unauthenticated signup endpoint.

From the repository root:

```bash
node scripts/provision-merchant.mjs "Your Business" "owner@example.com" "yourname@upi"
```

The script prints a random API key once and SQL containing only its SHA-256 hash. Copy the API key into a secure password manager/server-side secret store, then apply the printed SQL to D1 using Wrangler. Never paste the key into frontend JavaScript, chat, or Git. Do not apply sample business details; use the actual merchant's verified details.

After provisioning, authenticated API calls use `x-api-key: <key>` or `Authorization: Bearer <key>`. The API key must only be used from a trusted server environment.

The provisioning script does not verify ownership of an email address or UPI ID and does not perform KYC. Complete applicable merchant verification outside this prototype before activating real collections.


## Webhook endpoint registration (foundation)

- `POST /api/v1/webhooks` — register an HTTPS endpoint; returns a random signing secret once.
- `GET /api/v1/webhooks` — list endpoint metadata without exposing secrets.
- `POST /api/v1/webhooks/:endpointId/disable` — disable an endpoint, fail its queued deliveries, and write an audit event.

Before using these endpoints, apply migration `migrations/0002_webhook_secret_encryption.sql` to D1, set the Worker secret `WEBHOOK_ENCRYPTION_KEY` to a strong random value using Wrangler secrets, and configure `WEBHOOK_ALLOWED_HOSTS` as a comma-separated exact hostname allowlist (no schemes, paths or wildcards). Registration rejects hosts not present in that allowlist. The signing secret is stored encrypted with AES-GCM; its SHA-256 hash is retained for lookup/audit purposes. Keep the encryption key backed up securely: losing it makes stored webhook secrets unrecoverable.

The Worker includes a scheduled delivery processor: it signs JSON payloads with HMAC-SHA256 (`x-paynex-timestamp` and `x-paynex-signature`), does not follow redirects, and retries failures with bounded exponential backoff (up to 8 attempts). Apply migration `migrations/0003_webhook_delivery_idempotency.sql` before enabling delivery. The outbox helper queues `payment.succeeded` only after the `/api/providers/upi-partner/webhook` handler validates an HMAC-SHA256 signature over the raw request body, a settled event, transaction ID, exact amount and currency, and provider event ID. The matching `UPI_PROVIDER_WEBHOOK_SECRET` is not configured in the current deployment; the route therefore returns HTTP 503 until an authorised bank/PSP partner is contracted and its shared signing secret is provisioned. This contract is an integration interface, not evidence that PAYNEX is connected to a bank or UPI network. Exact host allowlisting is defence-in-depth, not a substitute for network-level egress controls or DNS/IP validation; use only destinations you control.

## API rate limiting

Apply migration `migrations/0004_api_rate_limits.sql` to D1 before enabling the updated Worker:

```bash
npx wrangler d1 execute paynex-db --remote --file=./migrations/0004_api_rate_limits.sql
```

The Worker uses an atomic D1 counter keyed by a SHA-256 hash of the client IP and route class. Current limits are 120 API requests per IP per 60-second window and 20 payment-initiation requests per IP per 60-second window. Exceeded requests receive HTTP 429 and a `Retry-After` header. The counters are stored as hashes rather than raw IP addresses. The current implementation is a per-IP fixed-window abuse control, not a substitute for account-level quotas, bot detection, or a dedicated edge rate-limiting product. During migration rollout, D1 errors fail open to avoid taking the collection API offline; monitor D1 errors and confirm the migration is applied before treating rate limiting as active.

## Transaction filtering and analytics API

Authenticated merchants can filter `GET /api/v1/transactions` with optional `from=YYYY-MM-DD` and `to=YYYY-MM-DD` inclusive date parameters, alongside the existing status, search, and pagination parameters. Invalid calendar dates, reversed ranges, and ranges longer than 367 calendar days are rejected.

`GET /api/v1/analytics` accepts the same optional date parameters and returns daily transaction counts/verified volume, verified totals grouped by currency, and status breakdowns. All queries are scoped to the authenticated merchant. Monetary values are in the smallest currency unit and must not be summed across currencies.


## Universal offers, subscriptions and automatic fulfilment

The universal offer API lets an authenticated merchant create one-time products and subscription/membership offers without a third-party platform fee. Supported offer kinds are `subscription`, `product`, `digital_product`, `booking`, `wallet_topup`, `membership`, `donation`, `invoice` and `custom`. Subscription and membership offers require `duration_days` (1–3660). Amounts are integer minor units; INR ₹69 is `6900`.

- `POST /api/v1/offers` — create an offer and hosted payment-link record.
- `GET /api/v1/offers` — list this merchant's offers.
- `POST /api/v1/offers/:id/disable` — disable an offer and its checkout link.
- `GET /api/v1/subscriptions` — list activated subscriptions.
- `GET /api/v1/purchases` — list fulfilled purchases.

Example request:
```json
{"title":"Basic Pack","kind":"subscription","amount_minor":6900,"currency":"INR","duration_days":30}
```

A public checkout initiation may include `customer_ref` and `customer_email`. The resulting transaction remains pending. Only an authorised bank/PSP server-to-server integration using the PAYNEX UPI partner webhook contract can mark it verified and invoke idempotent fulfilment. Subscription rows and purchase records are created only after that trusted verification. A UPI intent/QR return, screenshot, client callback or SMS/Gmail alert does not activate access.

The hosted checkout and merchant subscription dashboard are implemented. This is not yet a complete recurring billing product: UPI AutoPay mandates/automatic renewal charges and refund orchestration are not implemented. Production automatic verification remains inactive until an authorised bank/PSP partner provides a real webhook signing arrangement and the matching secret is configured. Apply both migrations on a fresh or previously un-migrated database before using these routes:
```sh
npx wrangler d1 execute paynex-db --remote --file=./migrations/0005_universal_offers_and_fulfillment.sql
npx wrangler d1 execute paynex-db --remote --file=./migrations/0006_booking_and_provider_reference.sql
npx wrangler d1 execute paynex-db --remote --file=./migrations/0007_refund_requests.sql
```

- `GET /api/v1/customer-entitlements?customer_ref=...` (or `customer_email=...`) — returns only unexpired active subscriptions belonging to the authenticated merchant. Use this server-side to gate access; never trust a browser-only success flag.
- The subscription listing derives `expired` when the stored expiry timestamp has passed. Paid offers are still fulfilled if an administrator disables the offer after the customer has already initiated payment.

## Authorised UPI bank / PSP adapter

`POST /api/providers/upi-partner/webhook` is an integration contract for a bank or PSP that is authorised to provide server-to-server payment status events. Configure `UPI_PROVIDER_WEBHOOK_SECRET` as a Worker secret. The adapter verifies HMAC-SHA256 over the exact raw request body using `x-paynex-bank-signature`, requires `x-paynex-bank-event-id`, and only accepts `payment.success` with `data.status="settled"`, the PAYNEX transaction ID, provider payment ID, exact integer `amount_minor`, and matching currency. It is idempotent by provider event ID and only then marks the transaction verified and fulfils an attached offer.

This is an adapter contract, not an existing bank connection. A bank/PSP must agree to send this exact contract or an adapter must be written for its official API/webhook. A UPI intent, QR scan, screenshot, SMS, email, or return-to-app is not settlement proof. Do not configure a secret or call this endpoint as though a bank connection exists unless an authorised partner has supplied the signing arrangement.

## Subscription lifecycle

Verified renewal purchases for the same merchant, offer and customer identity extend from the latest unexpired subscription end date instead of starting overlapping periods. Merchants can cancel active subscriptions using `POST /api/v1/subscriptions/:id/cancel`; cancellation revokes entitlement immediately. This does not create a UPI AutoPay mandate or automatically charge a renewal. Each renewal still needs a new payment and authoritative verification.

## Additional fulfilment safety

- Subscription first purchases create the initial entitlement; verified renewals for the same merchant, offer and customer extend from the latest active expiry. Cancellation revokes access immediately. Renewal charging still requires a new verified payment; no automatic mandate is created.
- Paid bookings create a `pending_schedule` reservation. Merchants can list them at `GET /api/v1/bookings`, confirm via `POST /api/v1/bookings/:id/confirm`, or cancel via `POST /api/v1/bookings/:id/cancel`.
- Wallet top-ups and digital products are deliberately placed into `review` after payment verification. PAYNEX does not create stored-value balances or claim digital content was delivered. Wallet crediting requires a legally appropriate structure and ledger; digital delivery requires a merchant-configured secure asset/delivery integration.
- A unique partial index prevents reuse of a non-empty provider payment reference for the same payment method.
- Apply migration `migrations/0006_booking_and_provider_reference.sql` to existing D1 databases. It has been applied to the configured production database. Apply `migrations/0007_refund_requests.sql` to enable refund requests.

- After the merchant has actually delivered a digital product through their own secure delivery channel, they can confirm it with `POST /api/v1/purchases/:id/mark-delivered`. The operation is merchant-scoped, only applies to digital-product review records, and is audited. PAYNEX does not host or expose the digital asset itself.

## Full-refund request and settlement lifecycle

- Merchant API: `POST /api/v1/refunds` with `transaction_id` and a non-empty `reason`; only verified transactions are eligible and only one full refund request per transaction is allowed. `GET /api/v1/refunds` lists the merchant's requests.
- Owner/admin API: `GET /api/admin/refunds?status=requested`; decide with `POST /api/admin/refunds/:id/approve` or `/reject`. Approval only moves the request to `approved_waiting_provider`; it does not move money or mark the payment refunded.
- Only the signed authorised partner webhook can settle a refund. Send `refund.success` with `data.status=settled`, `transaction_id`, full `amount_minor`, `currency`, and `refund_id`, signed in `x-paynex-bank-signature` and uniquely identified by `x-paynex-bank-event-id`. PAYNEX then marks the transaction refunded, revokes the linked subscription, cancels linked booking reservations, marks purchase records refunded, and emits `payment.refunded`.
- Partial refunds, chargebacks, refund initiation through a real partner API, and automated recurring UPI AutoPay mandates are not enabled. A real authorised partner integration and credentials are required before any real settlement action.

## Operator secrets and live payment readiness

- Configure the owner-only dashboard/API token with `npx wrangler secret put ADMIN_API_TOKEN`. Use a newly generated high-entropy random value and store it in an approved password manager. Without this secret, `/api/admin/*` deliberately returns HTTP 503 and the admin dashboard cannot sign in.
- `UPI_PROVIDER_WEBHOOK_SECRET` must be provisioned only after a real authorised bank/PSP partner agrees to the PAYNEX webhook contract. The partner must send `POST /api/providers/upi-partner/webhook` with `x-paynex-bank-signature` equal to the lowercase hex HMAC-SHA256 of the exact raw JSON body, and a unique `x-paynex-bank-event-id`. Never enable this by inventing a secret without a partner.
- Current Cloudflare Worker bindings include `WEBHOOK_ENCRYPTION_KEY` but do not include `ADMIN_API_TOKEN` or `UPI_PROVIDER_WEBHOOK_SECRET`. Admin operations and bank/PSP auto-verification are therefore not enabled in the current deployment.
- The provider contract supports settled payment events and full-refund settlement notifications. It does not create UPI credentials, bank connectivity, settlement accounts, NPCI membership, or a payment-aggregator licence. PAYNEX is the software orchestration layer; the bank/PSP/NPCI rails remain external.
- UPI AutoPay mandates, automated recurring debit, partial refunds, chargebacks, bank-side refund initiation and merchant payout/settlement APIs are not implemented. Subscription renewal extends access only after a separate verified payment; it does not automatically debit the customer.

## PAYNEX V2 merchant ledger

- Apply the additive migration with `npm run db:migrate:v2-ledger:local` in local development. No remote migration shortcut is provided: the default Worker config points to the production database, and staging deployment must first be integrated with the separately reviewed auth/staging branch and an explicit staging-only config.
- Merchant APIs: `GET /api/v1/ledger/journals` and `GET /api/v1/ledger/journals/:id`. Both require the owning merchant API key.
- Verified Direct UPI bank-review attestations, authenticated settled partner webhook events and Paytm status-API confirmations post an immutable two-line balanced journal with evidence-source metadata and evidence hash.
- A scheduled repair retries journal posting for verified transactions that have a persisted verified evidence hash but no journal yet.
- The journal is an accounting mirror of money already credited to the merchant's own external account. It is not a wallet, custody account, pooled balance or settlement service.
- The merchant dashboard shows journal history and debit/credit details after migration 0011 is applied.

## Direct-to-Merchant UPI profile and QR

- `GET /api/v1/merchant/upi` returns the authenticated merchant's UPI ID, account type and bank-ownership approval state.
- `POST /api/v1/merchant/upi` saves the merchant-owned UPI ID and account type. Any change resets ownership approval to pending.
- Public Direct UPI checkout requires a business UPI ID and administrator-approved bank ownership. Personal UPI is private-test-only and cannot be used for public checkout.
- Hosted checkout renders the generated UPI intent as a dynamic QR with the locally vendored QRCode.js library at `dashboard/vendor/qrcode.min.js`; no external QR API/CDN is used. The library's MIT notice is included in `dashboard/vendor/QRCODE-LICENSE.txt`.
- A QR scan or UPI app launch is not payment confirmation. Trusted bank/provider evidence or explicit merchant review after checking the bank statement remains required.

- After business UPI ownership is approved, the Merchant Dashboard generates a static UPI QR (customer enters amount) and supports PNG download. Hosted checkout renders a separate dynamic transaction QR with exact amount/reference.

## Provider adapter registry

- External payment rails are selected only when a server-side adapter is registered for the merchant's exact provider code and rail.
- Every adapter must implement create-payment, status fetch, webhook verification and refund operations.
- The current registry is intentionally empty. Provider connection rows are metadata only and cannot activate an external payment rail. Do not add live provider credentials until official provider approval, documented contracts and end-to-end sandbox tests are complete.


## PAYNEX V2 migration ordering

The consolidated branch reserves migrations `0009`–`0012` for Better Auth, legacy import and merchant UPI profile; `0013`–`0016` for billing; `0017` for unified checkout; and `0018`–`0020` for the 10-system foundation, Direct UPI ownership gate and V2 merchant ledger. Apply only the ordered, reviewed staging migration workflow. Do not use production-targeted remote shortcuts for feature migrations.
