# PAYNEX LocalProof Android companion (experimental)

Target: Android 16 / API 36; minimum Android 8 (API 26).

## What it does

- Uses Android's user-enabled Notification Listener permission.
- Filters notifications to a small allowlist: Google Pay India, PhonePe, Paytm and BHIM.
- Parses only likely credit notifications and sends minimal structured observations.
- Uses a P-256 signing key in Android Keystore, short-lived server nonce, timestamp and event UUID.
- Keeps payment status as `DEVICE_OBSERVED`; it cannot verify or activate a subscription.

## Important limitations

- This is experimental source code, not a tested APK.
- Notification wording varies by app, language, version and bank; parsing is best-effort and may miss transactions or misclassify alerts.
- The four package names are initial known filters; verify actual installed package IDs and notification formats on the target device before enabling.
- Other bank apps are intentionally not collected until their package IDs are explicitly added and reviewed.
- A valid device signature authenticates the registered device, not the truth of the bank notification.
- The companion never asks for UPI PIN, OTP, bank password, SMS permission or Accessibility permission. The merchant API key is encrypted at rest with Android Keystore-backed AES-GCM; the device signing key is non-exportable in Android Keystore.
- No payment is made by the app.

## Build

Install Android Studio with Android SDK Platform 36 and JDK 17, then open this directory and build the `:app` debug variant. No paid SDK or API is required. A build has not yet been run in this environment.

## Setup

1. Deploy the PAYNEX Worker with the LocalProof migration applied after testing it on a disposable D1 database.
2. In the app, enter the HTTPS PAYNEX API base URL and an active merchant API key, then register.
3. Enable PAYNEX LocalProof under Android Settings > Notification access.
4. Confirm the app is installed and notifications are enabled for the desired UPI apps.
5. Review observations in `GET /api/localproof/observations` using the same merchant API key.
6. Verify actual payments only through an authorised provider's authenticated server-to-server confirmation.

## Backend endpoints

- `POST /api/localproof/devices/enroll` (merchant API key)
- `POST /api/localproof/devices/:id/nonce`
- `POST /api/localproof/devices/:id/observations` (device signature)
- `GET /api/localproof/devices` (merchant API key)\n- `GET /api/localproof/observations` (merchant API key)
- `POST /api/localproof/devices/:id/revoke` (merchant API key)

The backend routes must be deployed before this client can register. The app's device key remains on-device; the merchant API key is stored in app preferences and should only be used on a trusted personal device.
