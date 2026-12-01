# PAYNEX LocalProof — implementation status and safe rollout

**Status: integrated into main and deployed to isolated staging; Worker tests and Android debug-APK CI passed. Production rollout and physical Android 16 validation are still pending.**

## Implemented on main and isolated staging

Android companion source is maintained in `android/`; the CI-built debug APK is available from the current main workflow artifact.

- Merchant-authenticated device enrollment, listing and revocation.
- Public-only P-256 JWK registration; the Android private signing key is generated and retained by Android Keystore.
- ECDSA signed event requests over `timestamp.nonce.raw_request_body`, with five-minute request freshness, one-time per-device nonce storage, event UUID uniqueness and revoked-device checks.
- Strict payload allowlist; full notification body/text is never sent. The server stores only parsed amount, currency, source package, parser version, observed time, untrusted parsed direction (credit/debit/unknown), UTR hash and canonical payload hash.
- Merchant dashboard panel to list paired devices, view recent observations and revoke a device.
- Android companion with explicit consent checkbox, package allowlist, local-only notification parsing, HTTPS-only Worker URL, encrypted API-key storage using Android Keystore and revoke control.
- Idempotent D1 migration 0028 and schema snapshot; staging/production workflow wiring and Android debug-APK CI workflow.
- Initial Worker route tests and syntax checks.

## Trust and payment authority boundary

Every device observation is returned as `OBSERVED_UNVERIFIED`. It is not bank confirmation. The feature must never set payment/order status to paid, post a verified ledger journal, emit `payment.succeeded`, activate subscriptions, or trigger fulfilment. Notifications may be delayed, missing, duplicated, modified or spoofed. Only an authorised provider's authenticated server-to-server webhook or status API can establish provider-verified payment.

## Android privacy and operation

- Notification-listener permission is requested only after the user checks an explicit disclosure/consent checkbox and opens Android Settings.
- The user must manually allowlist exact app package names. No SMS inbox permission is requested.
- Notification text is parsed locally and discarded; only allowlisted structured metadata is uploaded.
- The private signing key is non-exportable in Android Keystore. The merchant API key is encrypted at rest with an Android Keystore AES-GCM key.
- Revoke the device in the app/dashboard to invalidate its server identity. Disable notification access in Android Settings to stop the OS listener as well.
- Notification formats vary by bank, UPI app, language and OS version; unsupported formats are ignored.
- The first companion version has no durable offline retry queue; failed network submissions are not guaranteed to be delivered later.

## Remaining release gates

- [x] GitHub Actions Worker suite, local D1 migration validation and Android debug APK build pass on main (run #831: https://github.com/PDFly-source/PAYNEX/actions/runs/46606075869).
- [ ] Physical-device tests on the user's Android 16 device, including permission, pairing, signature, notification parsing, revocation and network loss.
- [ ] Adversarial Worker regression tests for stale signature, revoked device, cross-merchant key ownership and no payment-state mutation passed (run #830: https://github.com/PDFly-source/PAYNEX/actions/runs/46605167711).
- [ ] APK artifact reviewed and privately installed; no release signing key committed.
- [ ] Production migration/Worker rollout separately approved and guarded.

## API

- `POST /api/v1/localproof/devices` — merchant API key/session authenticated enrollment.
- `GET /api/v1/localproof/devices` — merchant-scoped device list.
- `DELETE /api/v1/localproof/devices/{deviceId}` — merchant-scoped revocation.
- `POST /api/v1/localproof/events` — signed device observation ingestion.
- `GET /api/v1/localproof/events` — merchant-scoped observations.

## Current user-facing truth

This feature is deployed only to the isolated staging Worker, not the live production Worker. The latest Android debug APK is available as the `paynex-localproof-debug-apk` artifact from Actions run #831. It is not a payment gateway or a bank feed. Real payment verification continues to require an authorised provider's server-side confirmation.
