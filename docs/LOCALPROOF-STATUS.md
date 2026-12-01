# PAYNEX LocalProof — implementation status and safe rollout

**Backend implementation in review; Android companion app/APK is not yet implemented.**

## Implemented on feature branch

- Merchant-authenticated device enrollment stores a public-only P-256 JWK. The private key must remain on the Android device.
- Device events require ECDSA signatures over `timestamp.nonce.raw_request_body`, a five-minute clock window, per-device nonce uniqueness, event UUID uniqueness, and active-device status.
- Merchant-scoped device listing and revocation.
- Event ingestion accepts only parsed metadata (source package, parser version, amount, currency, observed timestamp, optional UTR); raw notification text is rejected.
- UTRs and full payloads are hashed before persistence. The event endpoint returns `OBSERVED_UNVERIFIED`, `bank_verified:false`, `payment_marked_paid:false`, and `fulfilment_triggered:false`.
- D1 migration `0028_localproof_device_observation.sql` is idempotent and adds indexes for merchant/status, observation chronology and nonce expiry.

## Security and authority boundary

Android notification/SMS content is a device observation, not authenticated bank-to-server confirmation. Notifications may be delayed, missing, duplicated, modified or spoofed. LocalProof must never set a payment to paid, transition an order, post a verified ledger entry, activate a subscription or trigger fulfilment.

The Android app must request notification-listener access only after clear disclosure and explicit user action. Parse the minimum fields locally; never upload full notification bodies, inbox history, contacts or unrelated app content. Keep device credentials out of the APK; use a hardware-backed Android Keystore key where supported and provide revoke/disconnect controls.

## Not yet implemented / required before real-device rollout

- Android project, notification-listener UI and Android Keystore P-256 key generation/signing.
- Pairing UI to call the merchant-authenticated enrollment API.
- Android event queue, retry/backoff and event delivery.
- Physical-device tests across supported UPI/bank notification formats and Android 16.
- CI debug APK build and private artifact distribution.
- End-to-end tests for cross-merchant isolation, replay, stale signatures, revoked devices, duplicate event IDs and proof that no payment/order/ledger/fulfilment state changes.
- Production migration and Worker deployment after PR review and explicit release approval.

## API contract (feature branch)

- `POST /api/v1/localproof/devices` — merchant-authenticated public-key enrollment.
- `GET /api/v1/localproof/devices` — merchant's device list.
- `DELETE /api/v1/localproof/devices/{deviceId}` — revoke own device.
- `POST /api/v1/localproof/events` — signed device event; device-authenticated.
- `GET /api/v1/localproof/events` — merchant's observations.

Do not describe LocalProof as a bank integration or payment verification gateway. Authoritative payment verification remains an approved provider's signed webhook or authenticated server-side status API.
