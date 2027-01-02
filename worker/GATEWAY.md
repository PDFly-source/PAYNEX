# PAYNEX Gateway — Integration Guide

PAYNEX Gateway lets the owner's own apps/websites collect UPI payments into the
owner's own UPI account through a hosted checkout page. PAYNEX never holds,
pools or settles funds: the payer pays the owner's UPI ID directly.

Honesty rules that apply to every status you will ever see:

- Order status flow is `pending` → `observed_paid` → `confirmed`.
  `observed_paid` means a payment was *observed* (e.g. a device notification);
  only the owner's explicit attestation makes an order `confirmed`.
- `bank_verified` is always `false`. PAYNEX does not verify with any bank or
  payment provider, and a webhook, screenshot or SMS is never proof of bank
  settlement. Do not ship goods on `observed_paid` alone unless you accept
  that risk yourself.
- Test-mode orders move no money and never render a real `upi://` intent.

## Keys

Each gateway **app** has keys per **mode** (`test` / `live`) and **kind**:

| Kind          | Prefix shape      | Can do                                                        |
| ------------- | ----------------- | ------------------------------------------------------------- |
| `publishable` | `pk_test_…` / `pk_live_…` | Identify the app in a browser/app. **Cannot** create or confirm orders (403). |
| `secret`      | `sk_test_…` / `sk_live_…` | Create orders, read own orders, verify signatures.            |

> **⚠️ Secret keys are server-only.** A `secret` key (and the webhook secret)
> must live only on your server, in an environment variable / secret store.
> Never put it in browser JavaScript, a mobile app binary, a public repo, or
> a URL. Anyone holding it can create orders against your app. If it leaks,
> rotate it immediately from the owner dashboard — the old key stops working
> as soon as rotation/revocation succeeds.

Keys are shown **once** at creation/rotation. Only a hash is stored server-side,
so a lost key cannot be recovered — rotate to get a new one. Test keys only
see test orders; live keys only see live orders. Reading another app's order,
or an order from the other mode, returns `404` (existence is not leaked).

Owner-side management (native owner session required; gateway API keys get
`403 owner_only` here):

```http
POST /api/v1/owner/gateway/apps
     { "name": "My Shop",
       "allowed_origins": ["https://your-site.example"],
       "return_urls": ["https://your-site.example/payment/return"] }
GET  /api/v1/owner/gateway/apps
POST /api/v1/owner/gateway/apps/:appId/keys                      { "kind": "secret", "mode": "live" }
     -> 201 { "api_key": "sk_live_…", ... }        (shown once)
GET  /api/v1/owner/gateway/apps/:appId/keys        (metadata only, never the key)
POST /api/v1/owner/gateway/keys/:keyId/rotate
     -> 201 { "api_key": "sk_live_…", ... }        (shown once; old key dead)
POST /api/v1/owner/gateway/keys/:keyId/revoke
PUT  /api/v1/owner/gateway/apps/:appId/webhook     { "mode": "live", "url": "https://your-server.example/webhook" }
     -> 201 { "webhook_secret": "whsec_…", ... }   (shown once, on first set;
        re-PUTting the URL keeps the existing secret)
POST /api/v1/owner/gateway/apps/:appId/webhook/rotate   { "mode": "live" }
     -> 200 { "webhook_secret": "whsec_…", ... }   (shown once; old secret dead)
```

## Create an order (server-side only)

```http
POST /api/v1/gateway/orders
Authorization: Bearer sk_live_…
Idempotency-Key: <unique-per-order-attempt, e.g. your order id>
Content-Type: application/json

{ "amount_minor": 500, "receipt": "order_123", "return_url": "https://your-site.example/return" }
```

- `amount_minor` is integer paise (500 = ₹5.00), minimum 100.
- `return_url` / `cancel_url` must be inside the app's allowlisted
  `return_urls` (or `allowed_origins`), otherwise `400 return_url_not_allowed`.
- There is deliberately **no confirm endpoint for gateway keys** — publishable
  or secret. Only the owner confirms receipt. A UTR claim typed into the
  checkout page records the claim; it never confirms the order.
- `Idempotency-Key` is required. Retrying with the same key and same payload
  returns the same order/checkout; the same key with a different payload is
  `409 idempotency_conflict`. Safe to retry on network failure.
- Response `201` includes the order `id`, `status: "pending"`, `mode`, and
  `checkout_url` (`…/c/<token>`). Redirect the payer's browser to
  `checkout_url`. The checkout page shows a UPI QR, a Copy UPI button and
  payer guidance (test-mode pages are marked **TEST** and have no real
  `upi://` intent).

Read an order back (own app + mode only, otherwise `404`):

```http
GET /api/v1/gateway/orders/:orderId
Authorization: Bearer sk_live_…
```

## Signature verification (webhooks & return)

Status notifications are signed with your app's **webhook secret**
(`whsec_…`, shown once when you set the webhook URL). Two signed forms exist:

1. **Webhook deliveries** carry header
   `X-Paynex-Signature: t=<unix>,v1=<hex>` where
   `v1 = hex( HMAC-SHA256( webhook_secret, t + "." + raw_request_body ) )`.
   Verify against the **raw** body bytes, before JSON parsing.
2. **Return/cancel redirect params** (`order_id`, `status`, `timestamp`,
   `signature`) and the verify endpoint use:

```
signature = hex( HMAC-SHA256( webhook_secret, `${order_id}.${status}.${timestamp}` ) )
```

- `timestamp` is Unix seconds when the notification was produced.
- `status` is the exact order status string (e.g. `observed_paid`,
  `confirmed`).
- Compare in **constant time**, and reject timestamps more than ~5 minutes
  from your server clock to limit replay.
- You can also ask PAYNEX to check a redirect-form signature for you:
  `POST /api/v1/gateway/verify-signature` with your secret key and
  `{ "order_id", "status", "timestamp", "signature" }` → `{ "valid": true|false }`.
  It accepts the webhook-secret form above, and also the same message HMACed
  with `sha256(your_full_secret_key)` hex as the key. Prefer verifying
  locally with the helper below — it works even if PAYNEX is unreachable,
  and your webhook secret never leaves your server.

### Verification helper (JavaScript, Web Crypto — Workers / browsers / Node ≥ 18)

```js
// Server-side only: `webhookSecret` must never ship to a browser or app binary.
export async function verifyPaynexSignature({ webhookSecret, orderId, status, timestamp, signature, toleranceSeconds = 300 }) {
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(Number(timestamp)) || Math.abs(now - Number(timestamp)) > toleranceSeconds) {
    return false; // stale or malformed timestamp: possible replay
  }
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(webhookSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const mac = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${orderId}.${status}.${timestamp}`)
  );
  const expected = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const given = String(signature || "").toLowerCase();
  if (given.length !== expected.length) return false;
  let diff = 0; // constant-time compare
  for (let i = 0; i < expected.length; i++) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}
```

Node.js alternative with `node:crypto`:

```js
import { createHmac, timingSafeEqual } from "node:crypto";

export function verifyPaynexSignatureNode({ webhookSecret, orderId, status, timestamp, signature }) {
  const expected = createHmac("sha256", webhookSecret)
    .update(`${orderId}.${status}.${timestamp}`)
    .digest("hex");
  const a = Buffer.from(String(signature || "").toLowerCase());
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
```

## Full integration example (Node.js server)

```js
// server.js — secret key + webhook secret stay on the server, in env vars.
const PAYNEX_BASE = "https://paynex.example"; // your PAYNEX worker origin
const SECRET_KEY = process.env.PAYNEX_SECRET_KEY;       // sk_live_… (server-only!)
const WEBHOOK_SECRET = process.env.PAYNEX_WEBHOOK_SECRET; // whsec_… (server-only!)

// 1) Create an order and send the payer to hosted checkout.
export async function startCheckout({ amountMinor, receipt }) {
  const res = await fetch(`${PAYNEX_BASE}/api/v1/gateway/orders`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${SECRET_KEY}`,
      "content-type": "application/json",
      "idempotency-key": receipt // retry-safe: same receipt => same order
    },
    body: JSON.stringify({
      amount_minor: amountMinor,
      receipt,
      return_url: "https://your-site.example/payment/return"
    })
  });
  if (!res.ok) throw new Error(`PAYNEX order failed: ${res.status} ${await res.text()}`);
  const order = await res.json();
  return order.checkout_url; // redirect the payer's browser here
}

// 2) Receive the signed status webhook. Verify BEFORE trusting the status,
//    and remember: observed_paid != bank-verified; confirmed = owner attested.
import { createHmac, timingSafeEqual } from "node:crypto";

export function handleWebhook(body) {
  const { order_id, status, timestamp, signature } = body;
  const expected = createHmac("sha256", WEBHOOK_SECRET)
    .update(`${order_id}.${status}.${timestamp}`)
    .digest("hex");
  const ok =
    Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) <= 300 &&
    signature?.length === expected.length &&
    timingSafeEqual(Buffer.from(signature.toLowerCase()), Buffer.from(expected));
  if (!ok) return { httpStatus: 400, note: "bad signature" };

  if (status === "confirmed") {
    // Owner attested receipt. Fulfil the order (idempotently!).
  } else if (status === "observed_paid") {
    // Payment observed, NOT bank-verified. Show "verifying", do not fulfil yet
    // unless you consciously accept the risk.
  }
  return { httpStatus: 200, note: "ok" };
}
```

## Test mode checklist

1. Create `test` secret + publishable keys and a test webhook.
2. Create an order with the test secret key; open `checkout_url` — it must say
   **TEST** and contain no real `upi://` payment intent.
3. Confirm your publishable key gets `403` on order creation, and that a live
   key reading a test order gets `404`.
4. Verify a webhook signature locally with the helper above; tamper with the
   status and confirm verification fails.
5. Only then switch to `live` keys — in server environment variables, never
   in client code.


## Hosted checkout: verification priority + Merchant Intent Mode

Hosted checkout (`/c/:token`) waiting state is **1) notification
first (instant), 2) UTR ID only if the notification fails, 3)
screenshot only if the UTR has a problem** (downscaled in-browser;
no client/server OCR; screenshot-only uploads queue for owner-app
OCR). UTR/screenshot may auto-confirm with label
`Auto-confirmed • Screenshot/UTR matched`, `bank_verified:false`
(stated exact amount + globally unique UTR; screenshot also OCR
payee+success; duplicate/replay/mismatch/rate-limit go to
suspicious review with audit log). Any one proof confirms exactly
once — later proofs of the same payment never double-ledger or
double-webhook; the `order.confirmed` webhook fires once.

When the owner enables Merchant Intent Mode, new live orders snapshot
`collection_mode:"merchant_intent"` and checkout uses the merchant
VPA with merchant intent parameters (`pa/pn/mc/tr/tn/am/cu/mode/orgid`):
Open UPI App primary, QR fallback. Otherwise personal QR-first
remains, with honest may-be-blocked intent copy (NPCI personal-VPA
rule; PAYNEX cannot override it).
