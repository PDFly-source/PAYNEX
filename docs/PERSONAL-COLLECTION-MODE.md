# Personal Collection Mode (Route B)

Owner-operated collection into the owner's **own personal UPI ID**, with no PSP and no
third-party KYC. This is a self-use lane for a single operator, not a merchant acquiring
facility, and it does not change the merchant checkout gates.

## Why this lane exists

The merchant checkout path intentionally rejects personal UPI (migration `0019`). Loosening
that gate would expose every merchant to an unverified collection route. Instead this lane is
additive and isolated:

- Separate tables (`personal_collection_*`), separate routes (`/api/v1/personal/*`).
- Only the authenticated owner of the merchant record can operate it.
- Public merchant checkout still fails closed on a personal VPA.

## What it does

1. Owner saves a personal UPI profile with explicit caps and a risk acknowledgement.
2. `POST /api/v1/personal/orders` reserves a **unique payable amount**: base amount plus a
   paise offset (1–9), so two customers paying the same base amount stay distinguishable.
3. The order returns a UPI intent / QR payload built from the exact payable amount and a
   `PC…` reference. The customer pays into the owner's own UPI account.
4. A signed LocalProof Android observation (`direction=credit`, exact payable amount, inside
   the order window) moves the order to **`observed_paid`**.
5. The owner attests that the credit is visible in their own UPI/bank app, which moves the
   order to **`confirmed`**. Only then is fulfilment the owner's decision.

## What it does NOT do

- It never marks a payment **bank-verified**. `bank_verified` is `false` on every response.
- It never holds, pools, or settles customer funds.
- It never treats a screenshot, typed UTR, redirect, or customer claim as evidence.
- It never auto-resolves an ambiguous match: two plausible orders are reported for review.
- It never stores raw notification or SMS text. LocalProof stores minimised parsed fields
  only (`amount_minor`, `direction`, `observed_at`, hashed reference).

## Risk controls (why a personal VPA is safer here, not safe)

A personal VPA receiving repeated payments from unknown payers is effectively P2M traffic on
a P2A address, which banks may act on. This lane therefore enforces:

| Control | Default | Purpose |
| --- | --- | --- |
| `daily_cap_minor` | ₹2,000 | blocks a same-day spike |
| `monthly_cap_minor` | ₹20,000 | blocks sustained volume |
| `max_order_minor` | ₹2,000 | keeps single tickets small |
| `max_open_orders` | 5 | limits parallel exposure |
| `allowlist_only` | on | only known `customer_ref` values can create orders |
| `sweep_interval_hours` | 24 | surfaces a "sweep funds out" reminder |

Caps are measured on money already received or expected this day/month. A blocked request
returns `429` with a `reason` (`daily_cap_reached`, `monthly_cap_reached`,
`amount_above_per_order_cap`, `too_many_open_orders`).

**These controls reduce risk. They cannot make a personal UPI ID safe for commercial
collection.** The compliant route remains a bank-issued merchant UPI VPA (small-merchant QR),
which uses the sanctioned collection rail and needs no third-party PSP.

## Order state machine

```
pending ──credit observation (exact amount, in window)──▶ observed_paid ──owner attestation──▶ confirmed
   │                                                              
   ├── expires_at passes ──▶ expired
   └── owner cancels ──▶ cancelled
```

- Order TTL: 30 minutes (`ORDER_TTL_MINUTES`).
- Observation window: from 5 minutes before creation to 30 minutes after expiry.
- A cancelled or expired order releases its unique amount immediately.

## API

All routes require merchant authentication, except the `/public/` routes described in
[Public checkout path](#public-checkout-path).

| Method | Route | Purpose |
| --- | --- | --- |
| `GET` | `/api/v1/personal/profile` | profile, caps, usage, sweep due |
| `POST` | `/api/v1/personal/profile` | save VPA + caps (requires `risk_acknowledged: true`) |
| `GET`/`POST` | `/api/v1/personal/allowlist` | list / add an allowed `customer_ref` |
| `DELETE` | `/api/v1/personal/allowlist/{ref}` | remove an allowed `customer_ref` |
| `POST` | `/api/v1/personal/orders` | create an order (unique payable amount + intent) |
| `GET` | `/api/v1/personal/orders?status=` | list orders |
| `GET` | `/api/v1/personal/orders/{id}` | order + event timeline |
| `POST` | `/api/v1/personal/orders/{id}/cancel` | cancel a pending order |
| `POST` | `/api/v1/personal/orders/{id}/confirm` | owner attestation → `confirmed` |
| `POST` | `/api/v1/personal/reconcile` | match unmatched credit observations |
| `GET` | `/api/v1/personal/unmatched` | credits with no matching order |
| `POST` | `/api/v1/personal/checkout-links` | mint a public payment link (fixed amount + customer ref) |
| `GET` | `/api/v1/personal/checkout-links` | list links with remaining uses |
| `DELETE` | `/api/v1/personal/checkout-links/{id}` | disable a link |

`confirm` requires `{"owner_attests_credit_visible": true}` and an existing signed
observation; it cannot be used to confirm an order with no device evidence.

## Public checkout path

A website, web app or Android app cannot hold the merchant API key. Instead the owner
mints a link whose amount and `customer_ref` are fixed server-side, and the payer only
ever sees that one link.

| Method | Route | Auth | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/v1/personal/public/checkout/{token}` | none | preview amount, label and remaining uses |
| `POST` | `/api/v1/personal/public/checkout/{token}/orders` | none | create one order from the link's fixed amount |
| `GET` | `/api/v1/personal/public/orders/{public_token}` | none | order status for the payer |

`dashboard/pay.html?t={token}` is the ready-made payer page: it previews the link,
creates the order, renders the UPI QR and polls the status until the order leaves
`pending`.

Rules that keep the public path narrow:

- The caller cannot choose an amount or a customer reference. Both come from the link,
  so caps, the allowlist, the unique paise offset and the audit events behave exactly
  as they do for an owner-created order.
- Each link has a `max_uses` budget and an optional `expires_at`. A use is reserved with
  a conditional `UPDATE` before the order is attempted and released again if the order
  is refused, so two payers cannot both consume the last slot.
- The status is readable only through a random 48 character `public_token` stored in
  `personal_collection_public_orders`. The view carries no merchant id, no internal
  customer reference and no observation id, and the UPI intent is withheld once the
  order is no longer payable.
- No public route can reach `confirmed`. A payer polling a status can never attest a
  payment; only the owner can, and only against a signed device observation.

Order creation is shared: `createPersonalOrder()` in `worker/src/personal-lane.js` is
used by both the owner route and the public route, so the two doors cannot drift.

## Deployment

```bash
cd worker
npm run db:migrate:personal:local      # local D1 (0031 lane, 0032 public links)
npm run db:migrate:personal:staging    # staging D1 (paynex-v2-staging)
```

`0032_public_checkout_links.sql` is additive and idempotent (no `ALTER TABLE`), so it is
safe to re-apply. Both deploy workflows apply it and then verify the two new tables.

Apply the migration before deploying the Worker bundle. Never deploy the Worker first.

## Verification levels

| Level | Meaning | Set by |
| --- | --- | --- |
| `pending` | intent issued, nothing observed | order creation |
| `observed_paid` | signed device observation, exact amount, in window | LocalProof + matcher |
| `confirmed` | owner saw the credit in their own app | owner attestation |
| `bank_verified` | authorised provider/bank server-to-server confirmation | not available in this lane |

## Tests

`worker/test/personal-lane.test.js` covers offset allocation and exhaustion, every cap
branch, credit/debit direction handling, exact-amount matching with the paise offset, the
time window and grace period, ambiguity reporting, and route authentication.

`worker/test/public-checkout.test.js` covers token shape, link validation, the disabled /
exhausted / expired link states, the public order view (no internal identifiers, intent
withheld after `pending`), the atomic use reservation and its release on refusal, and
token-scoped status reads.
