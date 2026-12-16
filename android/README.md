# PAYNEX Android — one installable app

The final installable Android product is **one application: PAYNEX Owner — All-in-One** (`applicationId: com.paynex.owner`).

- `ownerApp` is the only distributable app and the only launcher.
- The LocalProof module's Kotlin sources, resources, notification listener service and device console are compiled/registered inside `ownerApp`.
- LocalProof is opened from the PAYNEX navigation; it is not a second install and must not be distributed as a companion APK.
- The `:app` Gradle module remains only as a source/test compatibility module for LocalProof engineering. CI may compile/test it, but must never upload or publish its `app-debug.apk` as a user artifact.

LocalProof is consent-based notification observation, not a payment gateway or bank-verification app.

## Build

- Android Studio, JDK 17 and Android SDK 36 (Android 16)
- Open the android/ folder
- Build the single PAYNEX APK: ./gradlew :ownerApp:assembleDebug
- Run Owner + embedded LocalProof unit tests: ./gradlew :ownerApp:testDebugUnitTest
- Compile/test the LocalProof source compatibility module (no APK distribution): ./gradlew :app:testDebugUnitTest :app:compileDebugKotlin
- Run lint: ./gradlew :ownerApp:lintDebug

GitHub Actions must upload only `ownerApp-debug.apk` as `paynex-all-in-one-debug-apk-api36`. The LocalProof workflow job is test/compile-only and must not upload an APK artifact. Debug APKs are for testing; production distribution requires a protected signing key and release validation.

## Native Owner app scope

The current Native Owner module is a merchant-scoped operations client, not yet a complete Owner/Admin control plane.

- Merchant-key connection over HTTPS; API key encrypted at rest using Android Keystore AES-GCM.
- Live merchant summary, transaction list and payment-link list via existing Worker endpoints.
- Direct UPI QR/Intent for the configured receiving UPI ID; opening UPI is never treated as proof of payment.
- Create hosted payment links, list/create/revoke merchant API keys where the backend permits, and access limited sandbox API key routes.
- LocalProof companion entry and truthful unverified-observation status.
- Refund/reconciliation entry points only where backend endpoints exist; unsupported endpoints are shown as unavailable, not simulated.
- Merchant administration and global admin controls are intentionally gated: a merchant API key is not an admin credential.
- Worker Better Auth endpoints exist under /api/auth/; native owner authentication needs a separately reviewed secure browser/OAuth callback, session-cookie, CSRF, deep-link and revocation design. Do not embed Google client secrets or raw admin credentials in the APK.

## Native Owner validation status

- Both Android modules declare compileSdk 36 and targetSdk 36; CI now installs Android 16 platform/build-tools.
- Latest API 36 CI run 48843573186 on commit `e513ef2`: PASS. Owner and LocalProof debug APK artifacts were uploaded successfully.
- Latest Worker tests run 48843573071: PASS (Worker test job and shared LocalProof debug APK job).
- Latest GitHub Pages workflow run 48843573213: PASS.
- CI evidence proves API 36 compilation, configured unit tests, lint and debug artifacts; it does not prove signed-release readiness, physical-device QA, privileged native authentication, accessibility or owner acceptance.
- TalkBack/accessibility, owner acceptance, signed release and complete web-portal parity are not yet verified.
- See docs/NATIVE-OWNER-ANDROID-STATUS.md, docs/DEVICE-QA-CHECKLIST.md and docs/PR31-REVIEW-REPORT.md for evidence and remaining acceptance gates.

## LocalProof data minimisation and limits

Notification text is processed locally only. The app uploads the source package, parser version, event ID, observation time and optional parsed amount/UTR. Full notification bodies, account numbers, contacts and inbox history are not uploaded. Configure an explicit package allowlist. The app does not read SMS inboxes.

Notification formats vary by UPI app, bank and language; parsing is best-effort and requires real-device testing. Notifications may be delayed, absent, duplicated or spoofed. A LocalProof observation never marks an order/payment paid, posts a verified ledger journal, activates a subscription, or triggers fulfilment. A bounded, device-local FIFO (maximum 100 items) persists minimized observations before network delivery. Android WorkManager drains it oldest-first when connectivity is available, retries transient failures with exponential backoff, and survives process restarts/reboots. A network-constrained retry does not guarantee immediate delivery; Android battery and background restrictions still apply. Stable event IDs suppress repeated callbacks for the same notification identity; server-side idempotency remains required.

Disable notification access in Android Settings to stop observation. Revoke the device in-app to invalidate its API identity. Withdrawing consent cancels pending drain work and clears the local queue; an upload already in flight at the instant consent is withdrawn may complete.

## Payment and security boundaries

- The current personal UPI QR/Intent is a direct payment request; customer funds are sent by the UPI network directly to the receiving account.
- UPI app launch, redirect, screenshot, notification, or customer-provided UTR never establishes bank-confirmed success.
- Only an authorised provider's authenticated server-to-server confirmation may establish provider-verified payment. LocalProof observations remain unverified hints.
- Do not embed live API keys in websites or APK resources. The app stores the entered merchant key encrypted locally; use a scoped, revocable key and rotate it if exposed.
- No production release or payment verification claim is implied by a successful debug build.
