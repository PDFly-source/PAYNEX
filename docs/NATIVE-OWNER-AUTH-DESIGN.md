# PAYNEX Native Owner authentication — revised product requirement

**Status:** DESIGN ONLY — implementation and security review are still pending.  
**Updated:** 12 December 2026  
**Related:** PR #31 and Figma design: https://www.figma.com/design/xT4fFifJV67L3gDCGSi0Ot

## 1. Owner's explicit authentication requirement

The all-in-one PAYNEX Android app must provide two separate Owner/Admin sign-in methods:

1. **Google Auth** — native Google account sign-in. Do not implement a browser-based Google OAuth redirect / authorization-code / PKCE flow as the product sign-in UX.
2. **Admin Key Auth** — Owner enters the provisioned PAYNEX admin key and authenticates against a dedicated server endpoint.

These are distinct authentication methods. Do not relabel the requested Google Auth as Google OAuth. If the selected Google native sign-in SDK returns an ID token, the Worker must validate that token as a signed identity assertion (issuer, audience, expiry, signature, subject and verified email) and then apply the PAYNEX Owner allowlist. Do not treat the token itself as a PAYNEX admin session.

The user-facing native design contains both options. No Google OAuth browser redirect flow is part of the requested design.

## 2. Shared authorization model

- A merchant API key is strictly merchant-scoped. It cannot access global Admin or other merchants.
- Google Auth is accepted only for the configured Owner identity / allowlist and only after the server verifies the identity assertion.
- Admin Key Auth is accepted only by a dedicated Worker endpoint with constant-time secret comparison, rate limiting, lockout/backoff, audit logging and revocation/session expiry.
- Neither method may put a raw admin key or Google credential in app resources, source code, logs, analytics or crash reports.
- Successful Google authentication or admin-key validation must be exchanged for a PAYNEX-owned, short-lived, revocable Owner session with narrow scopes.
- Privileged mutations require server-side authorization on every request and immutable audit records.

## 3. Native Google Auth flow (not browser OAuth redirect)

1. Use Android Credential Manager with the supported Google sign-in credential option. Keep any client identifier public; never embed a client secret.
2. Request the identity token for the exact configured PAYNEX Android audience/client configuration.
3. Send the token over HTTPS to a dedicated Worker Google-auth exchange endpoint. Do not put the token in a URL or log it.
4. Worker verifies the JWT signature using Google's published signing keys and checks exact issuer, audience, expiry, issued-at, subject, and `email_verified=true`.
5. Worker checks the exact normalized email against the configured Owner allowlist. The app cannot self-assert Owner status.
6. Worker issues a PAYNEX Owner session only after all checks pass. Store a hash of refresh material server-side; return only short-lived access and rotating refresh credentials.
7. Android stores refresh material using Android Keystore-backed encryption; access token remains in memory where practical.
8. Refresh rotates tokens atomically and rejects replay. Logout/device revoke invalidates the session family.

## 4. Admin Key Auth flow

1. Owner enters the admin key into a password-masked field. Never prefill or persist the raw key.
2. Android sends it over HTTPS to the dedicated Admin Key Auth endpoint. No query-string transport.
3. Worker applies rate limiting and constant-time comparison against the provisioned server-side secret. Reject malformed, revoked or rotated keys and fail closed.
4. On success, issue the same class of short-lived PAYNEX Owner session with narrow scopes, server-side revocation and audit metadata. Do not return or echo the raw key.
5. Android clears the input field after exchange and stores only the session refresh material encrypted with Android Keystore.
6. Logout, session expiry, key rotation and device revocation must invalidate access.

## 5. Server-side controls

- Separate endpoints and explicit auth method identifiers for Google Auth and Admin Key Auth.
- Exact Google audience allowlist; validate JWT signature, issuer, audience, expiry, subject and verified email.
- Exact Owner email allowlist; never trust a client-supplied role or email alone.
- Constant-time Admin Key comparison, rate limits, progressive delay / lockout, key rotation and revocation.
- PAYNEX-owned session audience `paynex-native-owner`; short access expiry; rotating refresh token family; hashed server-side storage.
- Strict scopes: read-only default; separate mutation scopes for merchant administration, refunds, reconciliation and system settings.
- Every privileged action re-authorized server-side and audited with actor, auth method, scope, action, target and timestamp.
- No wildcard CORS requirement; Android communicates over HTTPS bearer headers.
- Redact identity tokens, admin keys, access/refresh tokens and authorization headers from logs.
- Fail closed if secrets, D1 tables, identity verification or revocation checks are unavailable.

## 6. Android requirements

- Single all-in-one PAYNEX app shell; Owner, Admin, Merchant operations and LocalProof are feature areas inside one installed app.
- Native Google Auth via Credential Manager; no browser OAuth redirect flow.
- Separate Admin Key Auth form with password masking and clear-on-submit.
- Merchant workspace connection remains separately scoped; a merchant API key must not unlock privileged routes.
- Encrypted session storage using Android Keystore; clear session on sign-out or failed refresh.
- Handle cancellation, expired identity token, network loss, process death, key rotation and device revoke.
- No WebView wrapper for the native Owner experience.

## 7. Security tests required

### Google Auth
- Valid token for the exact audience and allowlisted verified Owner.
- Invalid signature, issuer, audience, expiry, subject, unverified email and non-allowlisted account.
- Token replay, network failure and identity-provider key rotation.

### Admin Key Auth
- Correct, incorrect, revoked and rotated key.
- Rate-limit / lockout behavior and constant-time comparison review.
- Key never appears in logs, analytics, local preferences or crash output.

### PAYNEX Owner session
- Expiry, refresh rotation, old-token replay rejection, logout and device revocation.
- Merchant key cannot call Owner/Admin routes.
- Scope escalation, cross-merchant access and unauthorized mutation all rejected.
- Audit records for all privileged actions.
- Android process death, secure storage and sign-out.

## 8. Non-goals and release gates

- No browser-based Google OAuth redirect/authorization-code/PKCE flow in the requested sign-in UX.
- No Google client secret, raw Admin key or merchant API key in APK resources or source.
- No browser cookie sharing between web and native apps.
- No merchant-key elevation to Owner/Admin.
- No payment is marked bank-verified from UPI Intent, QR, notification, LocalProof or UTR alone.
- This document is a design only. Backend endpoints, D1/session implementation, security review, Worker tests, Android integration tests, physical-device QA and owner acceptance must pass before signed release.
