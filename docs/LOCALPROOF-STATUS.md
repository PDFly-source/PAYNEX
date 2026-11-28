# PAYNEX LocalProof — implementation status and safe rollout

**Status: specification only; no Android companion APK is currently included in this repository.**

This document prevents a device-notification prototype from being mistaken for a bank-verified payment integration.

## What exists today

- The Worker has a provider-neutral verification contract and fail-closed payment state mapping.
- The Worker keeps UPI-intent transactions pending until an authorised provider verifies the payment.
- A signed UPI-partner webhook contract exists, but it is disabled until an authorised partner and its secret are configured.
- Paytm server-side initiation, checksum validation, status lookup and scheduled reconciliation code exist, but Paytm is disabled by default and requires approved merchant onboarding and production credentials.
- No LocalProof Android source, Android build configuration, device-registration endpoint or device-event ingestion endpoint is present in this repository.

## LocalProof must not become a payment-verification authority

Android notification or SMS content is an observation from a device, not an authenticated bank-to-server payment confirmation. Notifications can be delayed, missing, duplicated, modified by apps, or generated from untrusted sources. Android 13+ notification access also requires explicit user-granted notification-listener access; the app must disclose this clearly and process the minimum necessary information.

A future LocalProof client may be used only as a **reconciliation-assistance signal**:

- Store a device-observed event separately from a payment-provider event.
- Never transition a transaction to `verified` from a notification, SMS, screenshot, UTR entered by a customer, or UPI app return.
- Never activate subscriptions or deliver paid entitlements from device-observed evidence alone.
- Require explicit merchant device pairing, revocable credentials, short-lived request authentication, timestamp/replay checks, event deduplication and merchant-scoped access.
- Minimise data: parse only the minimum fields needed on-device; do not upload notification bodies, contact lists, inbox history or unrelated app content.
- Provide a clear disconnect/revoke action and an audit trail.
- Keep device-observed status visibly distinct from provider-confirmed status.

## Required implementation sequence

1. Build an Android 16 companion app with an explicit disclosure and user-controlled notification-listener permission. Support multiple UPI/bank apps without assuming their notification formats are stable.
2. Add an operator-controlled device-pairing flow. Do not put merchant API keys or admin tokens in the APK.
3. Add a dedicated device-event API and D1 tables for paired devices, event IDs, timestamps, observed fields and audit records. Authenticate each device independently and scope every record to one merchant.
4. Add replay protection, rate limits, revocation, clock-skew handling, schema validation and tests for forged, duplicated, stale and cross-merchant events.
5. Display device observations only in a separate reconciliation panel. They must not alter the payment state or trigger fulfilment.
6. Build and test a debug APK in CI, then distribute it privately for device testing. A release APK requires a protected signing key; never commit that key to GitHub.
7. Keep authoritative payment verification on an approved provider's signed webhook and/or authenticated status API.

## Release acceptance criteria

- [ ] Android 16 install and permission flows tested on a physical device.
- [ ] Multiple UPI/bank notification formats tested, with unsupported formats safely ignored.
- [ ] No notification or SMS content is uploaded wholesale.
- [ ] Device pairing, revocation and merchant isolation tested.
- [ ] Duplicate/replayed/stale/forged event tests pass.
- [ ] Device events cannot mark payments verified or activate subscriptions.
- [ ] APK signing and release artifact handling reviewed.
- [ ] Separate provider-side payment verification has passed sandbox and production onboarding gates.

## Current user-facing truth

PAYNEX has no LocalProof APK available yet. A successful GitHub Pages or Worker deployment does not mean an Android APK has been built, notification access has been tested, or real UPI payments can be verified. Real payments must remain pending unless an authorised provider confirms them server-to-server.
