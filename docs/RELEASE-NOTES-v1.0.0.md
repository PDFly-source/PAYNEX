# PAYNEX Owner 1.0.0 — Release Notes

**Application:** PAYNEX Owner (all-in-one)
**Package:** `com.paynex.owner`
**versionName / versionCode:** `1.0.0` / `8`
**minSdk / targetSdk / compileSdk:** 26 / 36 / 36 (Android 16)
**Single APK:** yes — the Owner workspace and PAYNEX LocalProof are compiled into one
application with one application id, one launcher icon and one splash identity.

## What this release contains

- **60 native Owner workspace routes** rendered with Jetpack Compose (no WebView, no
  website wrapper, no `/workspace` shell). The route registry lives in
  `PremiumModuleCatalog.kt`; coverage is verified by `PremiumModuleCatalogTest` and
  published in `docs/NATIVE-60-SCREEN-ACCEPTANCE-MATRIX.md`.
- **Live Owner data** on 49 of 60 routes, read from the existing authenticated Worker
  endpoints. Native create forms for Products & Services, Customers, Discounts,
  Support Inbox, Merchant Integrations and Loyalty. Native record actions (status
  change, edit, reply, revoke) for those plus Webhooks and LocalProof devices.
  Audited review actions for Reconciliation and Risk/Fraud queues.
- **Embedded LocalProof**: notification-listener onboarding, device enrollment,
  background observation drain with offline queue and retry, delivery diagnostics and
  the LocalProof console, all inside the same APK.
- **Honest capability gaps**: 11 routes have no owner-scoped backend endpoint. Those
  screens state the missing capability and render no data. They never show sample
  metrics, fake records or invented payment state.
- **Session handling**: Worker-issued short-lived access token held in memory only,
  rotating refresh token encrypted with an AES-256-GCM key in the Android Keystore,
  transparent single refresh on 401, local clear on unauthorized session.
  The Admin Key is never stored in the APK.

## What this release does not do

- It does not enable third-party payment aggregation, escrow, settlement or payout.
  PAYNEX remains collection-only and non-custodial: funds move to the merchant's own
  permitted UPI account, and PAYNEX never holds, pools or settles customer funds.
- It does not set `bank_verified=true`. Notification and UTR evidence remain
  observation only: `pending → observed_paid → confirmed` requires trusted
  confirmation that does not yet exist.
- It does not create UPI mandates; the Worker refuses mandate creation until a
  provider adapter is configured.

## Verification status

See `docs/RELEASE-READINESS-2026-12-14.md` for the item-by-item PASS / FAIL / BLOCKED /
NOT TESTED report, including CI run ids and the APK checksum.
