# PAYNEX LocalProof — implementation status and safe rollout

**Status: backend and initial Android companion source implemented on a feature branch; CI APK build and physical-device validation are pending. No production release has been made.**

## Implemented on the feature branch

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

- [ ] GitHub Actions Worker suite and Android debug APK build both pass on the current PR head.
- [ ] Physical-device tests on the user's Android 16 device, including permission, pairing, signature, notification parsing, revocation and network loss.
- [ ] Adversarial integration tests for replay, stale signature, revoked device, cross-merchant access and no payment-state mutation.
- [ ] APK artifact reviewed and privately installed; no release signing key committed.
- [ ] Production migration/Worker rollout separately approved and guarded.

## API

- `POST /api/v1/localproof/devices` — merchant API key/session authenticated enrollment.
- `GET /api/v1/localproof/devices` — merchant-scoped device list.
- `DELETE /api/v1/localproof/devices/{deviceId}` — merchant-scoped revocation.
- `POST /api/v1/localproof/events` — signed device observation ingestion.
- `GET /api/v1/localproof/events` — merchant-scoped observations.

## Current user-facing truth

This feature is not yet deployed to the live Worker. The Android source is on a draft PR; the APK is not available until the CI artifact build passes. It is not a payment gateway or a bank feed. Real payment verification continues to require an authorised provider's server-side confirmation.
