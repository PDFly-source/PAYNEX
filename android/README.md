# PAYNEX Android apps

The Android workspace contains two separate applications:

- `app` — PAYNEX LocalProof companion for opt-in notification observation. It is not a payment gateway or bank-verification app.
- `ownerApp` — PAYNEX Native Owner operations app, with its own application ID and launcher.

## Build
- Android Studio, JDK 17 and Android SDK 35
- Open `android/`
- Build LocalProof: `./gradlew :app:assembleDebug`
- Build PAYNEX Owner: `./gradlew :ownerApp:assembleDebug`
- Run Owner unit tests: `./gradlew :ownerApp:testDebugUnitTest`

GitHub Actions workflow `PAYNEX Native Owner Android` builds both debug APKs and uploads separate artifacts. Debug APKs are for testing; production distribution requires a protected signing key and release validation.

## Native Owner app scope

The current Native Owner module is a **merchant-scoped operations client**, not yet a complete Owner/Admin control plane.

- Merchant-key connection over HTTPS; API key encrypted at rest using Android Keystore AES-GCM.
- Live merchant summary, transaction list and payment-link list via existing Worker endpoints.
- Direct UPI QR/Intent for the configured receiving UPI ID; opening UPI is never treated as proof of payment.
- Create hosted payment links, list/create/revoke merchant API keys where the backend permits, and access limited sandbox API key routes.
- LocalProof companion entry and truthful unverified-observation status.
- Refund/reconciliation entry points only where backend endpoints exist; unsupported endpoints are shown as unavailable, not simulated.
- Merchant administration and global admin controls are intentionally gated: a merchant API key is not an admin credential.
- Worker Better Auth endpoints exist under `/api/auth/*`; native owner authentication needs a separately reviewed secure browser/OAuth callback, session-cookie, CSRF, deep-link and revocation design. Do not embed Google client secrets or raw admin credentials in the APK.

## Native Owner validation status

- CI evidence recorded for reviewed PR head `bd439eecbb91c304cc4d44023ba1c24383c245a0`: Owner unit tests and both debug APK builds passed in run `48828808698`; Worker tests passed in run `48828808789`.
- The current source targets Android SDK 35. Android 16/API 36 build and physical-device QA are not yet verified.
- TalkBack/accessibility, owner acceptance, signed release and complete web-portal parity are not yet verified.
- See `docs/NATIVE-OWNER-ANDROID-STATUS.md`, `docs/DEVICE-QA-CHECKLIST.md` and `docs/PR31-REVIEW-REPORT.md` for evidence and remaining acceptance gates.

## LocalProof data minimisation

Notification text is processed locally only. The app uploads the source package, parser version, event ID, observation time and optional parsed amount/UTR. Full notification bodies, account numbers, contacts and inbox history are not uploaded. Configure an explicit package allowlist. The app does not read SMS inboxes.

## LocalProof limits

- Notification formats vary by UPI app, bank and language; parsing is best-effort and requires real-device testing.
- Notifications may be delayed, absent, duplicated or spoofed.
- A LocalProof observation never marks an order/payment paid, posts a verified ledger journal, activates a subscription, or triggers fulfilment.
- A bounded, device-local FIFO (maximum 100 items) persists minimized observations before network delivery. Android WorkManager drains it oldest-first when connectivity is available, retries transient failures with exponential backoff, and survives process restarts/reboots. A network-constrained retry does not guarantee immediate delivery; Android battery and background restrictions still apply.
- Stable event IDs suppress repeated callbacks for the same notification identity. Server-side idempotency remains required.
- Battery optimisation can delay notification callbacks or network delivery. Exempt PAYNEX LocalProof from battery optimisation only if you want more reliable background delivery; device vendors may still restrict background work.
- Queue storage contains only event payloads and device IDs, never API keys. Withdrawing consent cancels pending drain work and clears the local queue; revoking the device also clears queued events. An upload already in flight at the instant consent is withdrawn may complete.
- Do not use this as a substitute for checking the receiving bank/UPI app.

## Privacy and control

Disable notification access in Android Settings to stop observation. Revoke the device in-app to invalidate its API identity. Clear app data/uninstalling the app removes local settings; server-side device revocation should be done first where possible.

## Payment and security boundaries

- The current personal UPI QR/Intent is a direct payment request; customer funds are sent by the UPI network directly to the receiving account.
- UPI app launch, redirect, screenshot, notification, or customer-provided UTR never establishes bank-confirmed success.
- Only an authorised provider's authenticated server-to-server confirmation may establish provider-verified payment. LocalProof observations remain unverified hints.
- Do not embed live API keys in websites or APK resources. The app stores the entered merchant key encrypted locally; use a scoped, revocable key and rotate it if exposed.
- No production release or payment verification claim is implied by a successful debug build.
