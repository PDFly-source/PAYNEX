# PAYNEX Native Owner Android — implementation status

**Updated:** 11 December 2026
**Branch:** `feat/native-owner-android-app`, rebased onto `main` (`4a2c6d7`)
**PR:** #31 (ready for review, not merged)
**CI:** run `48828808698` on `bd439ee` — **success** (unit tests, both debug APKs)
**Verdict:** builds, tested at the unit level, installable debug APK produced. Contract review
and its two fixes are in `docs/PR31-REVIEW-REPORT.md`; device steps are in
`docs/DEVICE-QA-CHECKLIST.md`. **Physical-device QA, portal parity and owner acceptance are NOT done.**

## 1. What this app is

A separate native Android application (`android/ownerApp`, package `com.paynex.owner`) for the
owner. It is not a WebView wrapper and it does not replace the LocalProof companion
(`android/app`, `com.paynex.localproof`), which stays a separate module and app.

## 2. Implemented and verified by CI

| Area | State |
| --- | --- |
| Module | `android/ownerApp`, `minSdk 26`, `compileSdk/targetSdk 35`, `versionName 0.2.0` (`versionCode 2`) |
| UI | Native programmatic Views, dark PAYNEX surface, 11 destinations: Overview, Collect, Transactions, Links, API Keys, LocalProof, Refunds, Reconcile, Merchants, Admin, Sign out |
| Branding | Vector lime-on-dark launcher icon (`ic_owner_launcher`), `Theme.PaynexOwner` whose window background is the splash, so launch has no white flash |
| Permissions | `INTERNET` only. `allowBackup=false`, `usesCleartextTraffic=false` |
| Auth material | Merchant API key entered by the owner, encrypted with an Android Keystore AES-GCM key, masked in the UI, never logged, never compiled in |
| Session | Local 12 hour session window recorded at connect, enforced on every workspace entry, explicit **Sign out** clears the encrypted key |
| Collect | Direct personal UPI: save receiving UPI, dynamic UPI QR (zxing), UPI Intent, hosted payment-link creation |
| Overview | Verified collection, transaction counts, payment-link counts, navigation shortcuts |
| Reads | `/api/v1/summary`, `/api/v1/merchant/upi`, `/api/v1/transactions`, `/api/v1/payment-links`, `/api/v1/api-keys`, `/api/v1/refunds` |
| Admin boundary | Merchants, Admin and Reconcile refuse to operate on a merchant key and state that a verified owner session is required |
| Unit tests | `OwnerCoreTest` — 12 JVM tests: money from minor units, paise parsing, UPI ID validation, HTTPS URL validation, UPI intent construction, key masking, session TTL boundaries, error description, payment-link amount bounds, collection eligibility wording |
| CI | `.github/workflows/native-owner-android.yml` runs `:ownerApp:testDebugUnitTest` then builds both debug APKs and uploads artifacts |

## 3. Install and test instructions

1. Open the successful workflow run for the branch:
   `https://github.com/PDFly-source/PAYNEX/actions/workflows/native-owner-android.yml`
2. Download the artifact **`paynex-native-owner-debug-apk`** (retained 14 days; the verified
   artifact from run `48828808698` is id `16546247749`, valid until 2026-12-25).
3. Unzip it and install `ownerApp-debug.apk` with `adb install -r ownerApp-debug.apk`, or copy
   it to the device and allow install from that source.
4. Launch **PAYNEX Owner**, keep the default Worker URL
   `https://paynex-api.sbn50088.workers.dev`, and paste an active merchant API key.
5. Expected: Overview loads live summary data. Wrong key -> "Unauthorised" style message, never
   a fabricated figure. No key -> the app refuses to connect.
6. Local build: `cd android && ./gradlew :ownerApp:testDebugUnitTest :ownerApp:assembleDebug`

## 4. Known limitations (not claimed as done)

- **No physical-device QA.** UPI app chooser, QR scanning by a second device, process
  recreation, rotation, offline transitions and API error rendering are untested on hardware.
- **No Android 16 (API 36) run.** The build targets API 35.
- **No accessibility pass.** Touch targets and contrast are reasonable but not audited with
  TalkBack.
- **No owner/admin session inside the app.** Merchant, admin, reconciliation and refund
  administration still need the web admin session; the app states this rather than faking it.
  Embedding the Google session in the app is a separate security design task.
- **No portal parity.** The web portal has richer tables, filters and forms than this app.
- **Refund and reconciliation screens are read-only** and call endpoints that may require the
  owner session; nothing is claimed about their backend behaviour.
- **No signed release APK, no Play distribution.** Debug artifact only.
- **UPI QR is a payment request.** Launching a UPI app or scanning the QR is never treated as
  verification, and no screen marks a payment bank-verified.

## 5. Release gates before this app can be called finished

1. Physical-device QA on Android 16 including notification/offline paths. **NOT TESTED.**
2. Owner/admin session integration designed and reviewed (no raw admin token in the app).
3. Accessibility and responsive-layout pass.
4. Owner installs the debug APK and accepts the journeys.
5. Separate approval for any signed release build.
