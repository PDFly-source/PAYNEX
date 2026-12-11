# PR #31 review report — Native Owner app vs the real Worker contracts

**Reviewed:** 11 December 2026 against `main` `63fb5c7f214d`
**Branch:** `feat/native-owner-android-app` at `962801e`
**Verdict:** **review-ready, NOT merged.** Two contract defects were found and fixed. Device
QA, accessibility and owner acceptance are outstanding and are not claimed.

## 1. Contract matrix (app call -> backend handler)

| App call | Backend handler | Contract check | Result |
| --- | --- | --- | --- |
| `GET /api/v1/summary` | `worker/src/index.js` summary handler | App reads `transactions.total/verified/pending` and `transactions.verified_volume_minor`, `payment_links.total/active`; all are produced | PASS |
| `GET /api/v1/merchant/upi` | `index.js:1724` | Returns `upi_id`, `business_name`, `currency`, `account_type`, `ownership_verified`, `public_collection_eligible`, `collection_mode`, `note` | PASS after fix 2 |
| `POST /api/v1/merchant/upi` | `index.js:1740` | App sends `{upi_id, account_type}`; backend validates the UPI id, forces `account_type` to `personal` unless it is exactly `business`, and resets `upi_ownership_verified=0` | PASS (app sends `personal`, which is the only scope it may claim) |
| `GET /api/v1/transactions?limit=50&offset=0` | `index.js:2146` | Backend clamps `limit` to 1..100 and validates `status`; `limit=50` is inside the range | PASS |
| `GET /api/v1/payment-links` | `index.js:1973` | Merchant-scoped list | PASS |
| `POST /api/v1/payment-links` | `index.js:1954` | Backend requires `title` <= 120 chars and `amount_minor` **100..100000000**, `currency` matching `^[A-Z]{3}$` | **DEFECT 1, fixed** |
| `GET /api/v1/api-keys` | `index.js:1765` | Merchant-scoped list | PASS |
| `POST /api/v1/api-keys` | `index.js:1773` | Backend takes `label` <= 80 chars, returns the key once | PASS |
| `GET /api/v1/refunds` | `index.js:1817` | Returns `{refunds, note}`; note states approval is not a money movement | PASS |
| `POST /api/v1/refunds` | `index.js:1823` | Requires `transaction_id` and a non-empty `reason` | Not called by the app (see 4) |

## 2. Defects found and fixed

**Defect 1 — payment link amount bounds.** The app accepted any amount above zero and sent
it straight to the Worker, which rejects anything outside 100..100000000 minor units. An
owner entering ₹0.50 or ₹20,00,000 would get a raw `HTTP 400` string. Fixed with
`OwnerCore.linkAmountError`, which enforces the same bounds and returns "Payment links start
at ₹1.00" or "Payment links are capped at ₹10,00,000.00". Two unit tests pin both edges.

**Defect 2 — collection eligibility was invisible.** `GET /api/v1/merchant/upi` returns
`ownership_verified`, `public_collection_eligible` and a scope note saying personal UPI is
private testing only. The Collect screen ignored all three, so it looked as though a personal
UPI profile were ready for public collection. Fixed with
`OwnerCore.collectionEligibilityLine`, which now prints one of three truthful lines, plus the
backend `note`. A test asserts that a personal profile never renders as eligible.

**Also changed:** payment link creation shows the returned `url`/`id` instead of dumping raw
JSON.

## 3. Security and product constraints held

- Only the `INTERNET` permission; `allowBackup=false`; cleartext traffic disabled.
- The merchant key is encrypted with an Android Keystore AES-GCM key, masked in the UI,
  never logged and never compiled in. No admin token and no OAuth secret exists in the app.
- The app cannot reach admin, cross-merchant, reconciliation or refund-approval routes: those
  need a verified Google/email session, and the app states that instead of faking it.
- A QR render or UPI app launch is never treated as payment verification, and no screen marks
  a payment bank-verified.
- Nothing in the app can activate Phase C, a provider, pooling, escrow or settlement.

## 4. Known gaps (deliberately not built)

- No refund submission UI, although `POST /api/v1/refunds` exists and is merchant-scoped.
  Adding it needs its own review of the reason/transaction UX.
- No owner/admin session inside the app.
- No portal parity: tables, filters and forms are thinner than the web portal.
- No signed release build and no Play distribution.

## 5. Evidence

- CI on `962801e`: `:ownerApp:testDebugUnitTest` (12 tests), `:ownerApp:assembleDebug`,
  `:app:assembleDebug`, both APK artifacts uploaded.
- APK artifact: `paynex-native-owner-debug-apk`, run `48828808698`, id `16546247749`,
  valid until 2026-12-25.
- Device steps: `docs/DEVICE-QA-CHECKLIST.md`. **Not run.** No device is available here.

## 6. Owner acceptance checklist

1. Install the debug APK and connect with a scoped merchant key.
2. Confirm Overview shows live counts and no fabricated figure.
3. Confirm Collect shows "Not eligible for public collection: personal UPI is private
   testing only" while the merchant profile stays personal and unverified.
4. Create a payment link at ₹1.00, ₹500.00 and try ₹0.50 and ₹20,00,000 (both must be refused
   locally, before any network call).
5. Rotate the screen, background and resume, then sign out and confirm the key is gone.
6. Reply with accept or reject. **Nothing is merged until you accept.**
