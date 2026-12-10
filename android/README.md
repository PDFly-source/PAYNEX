# PAYNEX LocalProof Android companion (early access)

This is an opt-in notification observation companion, not a payment app or bank integration.

## Build
- Android Studio with JDK 17 and Android SDK 35
- Open the `android/` folder and build the `app` debug variant.
- The CI workflow builds a debug APK and stores it as a GitHub Actions artifact.

## Pairing
1. Sign in to the PAYNEX merchant dashboard and create/use an active merchant API key.
2. Enter the Worker URL and API key in the app.
3. Add only the exact package names of UPI apps you choose to observe.
4. Tap Enroll this device.
5. Tap Enable notification access and explicitly enable PAYNEX LocalProof in Android Settings.
6. Keep the phone unlocked/online when notifications arrive.

The P-256 private key is generated and held by Android Keystore; it is not exported. The server receives only the public key. The app signs timestamp + nonce + exact JSON request bytes.

## Data minimisation
Notification text is processed locally only. The app uploads the source package, parser version, event ID, observation time and optional parsed amount/UTR. Full notification bodies, account numbers, contacts and inbox history are not uploaded. Configure an explicit package allowlist. The app does not read SMS inboxes.

## Limits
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
