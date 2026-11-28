# PAYNEX LocalProof — Observation-Only Android Companion Specification

Status: design specification; not implemented or deployed.

## Owner's current setup and scope

- Initial use: the PAYNEX owner's own subscription checkout.
- Receiving app reported in prior setup: Paytm UPI.
- Receiving account: personal UPI; no bank/PSP server verification API has been established.
- Cost constraint: no paid SDK, gateway, verification API, billing plan, or paid hosting dependency. Free-tier quotas and Android device requirements still apply.
- Future multi-user support must isolate each merchant, device, event stream, and transaction.

## Non-negotiable trust boundary

A UPI intent, QR, screenshot, payer-submitted UTR, SMS, email, Android notification, or device-originated event is not authoritative proof that the beneficiary account was credited. Notifications can be missing, delayed, altered, duplicated, replayed, or forged on a compromised/rooted device.

Therefore LocalProof is an **observation and reconciliation aid only**:

- It may record `DEVICE_OBSERVED` evidence for a human-visible activity feed.
- It must never set `transactions.status='verified'`, emit `payment.succeeded`, or call `fulfillVerifiedTransaction`.
- It must never activate a paid subscription, deliver a paid product, or grant a paid entitlement based only on notification evidence.
- A notification match may be labelled `possible_match` or `awaiting_bank_confirmation`; it is not payment success.
- Only an authorised provider's authenticated server-to-server status response or correctly verified webhook may produce `BANK_CONFIRMED` / `verified` and trigger fulfilment.
- If no authorised provider verification route is available, the payment remains pending. This is a hard technical limitation, not a feature that can be bypassed by local parsing.

This intentionally supersedes any earlier suggestion that notification-only events should provisionally activate paid entitlements.

## Android companion design

Native Android app, Kotlin, with an explicit user-enabled Notification Listener Service. The app must:

1. Explain exactly what notification access can read and request the user to enable it in Android Settings; never silently enable access.
2. Allowlist only the user-selected Paytm UPI notification package/channel after verifying the package identity at runtime. Do not scrape all notifications or read the SMS inbox.
3. Parse only visible payment-credit notifications; treat parsing as best-effort and versioned by app/locale format.
4. Extract the minimum available fields: amount, currency, observed time, app package, and UTR/reference only if present. Do not upload full notification text, sender phone numbers, balances, unrelated alerts, OTPs, or notification history.
5. Keep raw notification text on-device only long enough to parse, then discard it.
6. Show a local preview and allow the owner to disable monitoring, delete local observations, and revoke the registered device.
7. Send events only over TLS to the PAYNEX observation endpoint after device enrollment. Device signatures and nonce/timestamp checks protect transport integrity and replay; they do not make the notification itself bank-authenticated.
8. Clearly label the source as `android_notification_observation`, never as a bank or Paytm server verification.

Do not request UPI PIN, bank password, Paytm password, OTP, accessibility-service control, or SMS permissions. Do not automate UPI app taps or payments.

## Server-side event handling (future implementation gate)

Before adding an ingestion route, design and test:

- One-time, authenticated device enrollment bound to one merchant; no public unauthenticated enrollment.
- Per-device public-key registration and revocation. Private signing keys remain in Android Keystore where supported.
- Signed canonical event payload, short timestamp window, server nonce, unique event UUID, and database uniqueness for replay/idempotency.
- Strict payload size and schema limits; rate limits per device and merchant.
- Store only minimal parsed fields plus a hash of the canonical event; encrypt sensitive reference fields if retained.
- Merchant-scoped reads; never allow one device to submit or view another merchant's events.
- A separate observation table and audit event stream, not the authoritative transactions status field.
- Matching must be advisory only: amount, approximate time, and optional UTR are hints. A match must not mutate a payment's authoritative status.
- Retention and deletion controls, privacy notice, and device disconnect workflow.

## Acceptance tests required before release

1. Notification access disabled: app shows disconnected; no background collection.
2. Non-Paytm notification: ignored and not uploaded.
3. OTP, balance, personal message, and unrelated alert: ignored.
4. Malformed, locale-changed, or unknown notification format: stored as unparsed locally; no payment inference.
5. Duplicate notification and repeated network delivery: one observation only.
6. Expired timestamp, invalid signature, unknown device, revoked device, reused nonce, and oversized body: rejected.
7. Cross-merchant event/read attempt: denied.
8. Notification amount matches an open checkout: show only a possible match; transaction remains pending.
9. Fake notification with matching amount/UTR: transaction remains pending and no fulfilment/webhook occurs.
10. Only a valid authorised provider webhook/status response can set verified and trigger existing fulfilment exactly once.

## Release gate

This document is not evidence of a working app, API endpoint, database migration, deployment, or successful live payment test. Those require separate implementation, automated tests, Android device testing, reviewed D1 migration, and a verified deployment. A ₹1 live test must not be described as automatically verified unless the receiving bank/provider supplies trusted confirmation.
