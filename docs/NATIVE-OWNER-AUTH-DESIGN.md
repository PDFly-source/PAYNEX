# PAYNEX Native Owner authentication — security design

**Status:** DESIGN ONLY — not implemented, not deployed, not approved for privileged production use.  
**Date:** 11 December 2026  
**Related:** PR #31, `docs/NATIVE-OWNER-ANDROID-STATUS.md`

## 1. Goal and threat boundary

Enable the native PAYNEX Owner Android app to use the existing verified PAYNEX identity and owner allowlist without embedding a Google OAuth client secret, a Worker admin secret, or a long-lived browser cookie in the APK.

A merchant API key remains merchant-scoped. It must never be upgraded to Owner/Admin authority. A successful Google login alone is not sufficient: the Worker must verify the email, check the configured owner allowlist, and confirm the account is linked to the Google provider.

## 2. Existing server capabilities

The Worker already:
- Routes Better Auth requests under `/api/auth/*`.
- Creates a Better Auth session and exposes `auth.api.getSession({headers})`.
- Checks `emailVerified === true` and exact `ADMIN_EMAIL` equality for Google-admin access.
- Requires a linked Google account for the Google-admin path.
- Has a separate secret-key admin cookie path with `HttpOnly; Secure; SameSite=Strict`, same-origin checks and revocation tracking.

These are browser-oriented capabilities. The native app must not copy browser cookies out of Chrome Custom Tabs or embed the admin secret.

## 3. Proposed native authorization-code flow

1. Android creates a cryptographically random `state` and PKCE verifier (43–128 URL-safe characters), derives `S256` challenge and opens the system browser / Custom Tab.
2. The app opens a Worker authorization-start endpoint with the challenge, state, fixed native client identifier and exact registered redirect URI. The Worker stores a short-lived authorization transaction bound to the challenge, state and redirect.
3. Better Auth performs Google sign-in in the system browser. Google redirects only to the registered Worker callback, never directly to a custom app scheme.
4. After callback, the Worker verifies the Better Auth session, verified email, exact owner allowlist and linked Google account. It then issues a cryptographically random, one-time authorization code bound to the original PKCE challenge, client and redirect. Store only the code hash; expire in at most 2 minutes.
5. The Worker redirects to the fixed app link with code and state. Prefer verified Android App Links (HTTPS + assetlinks.json); if a custom scheme is unavoidable, use a unique reverse-domain scheme and strict exact matching. The app compares state before continuing.
6. Android posts the code and verifier to the token endpoint. The Worker atomically consumes the code, verifies PKCE and returns a short-lived access token plus a rotating refresh token. Never accept a code twice.
7. Android stores refresh material using Android Keystore-backed encryption. Access tokens stay in memory where practical. Requests use a dedicated owner bearer token, never a merchant API key.
8. The Worker validates token hash, expiry, revocation, audience, owner identity and required scope on every privileged request. Audit each privileged mutation.
9. Refresh rotates the refresh token atomically and invalidates the previous token. Logout/revoke invalidates the refresh family and active access token(s). Revoke-all is available from the web admin portal.
10. If the device is lost, revoke its session from the portal; do not rely on local sign-out alone.

## 4. Required backend controls

- New D1 tables for authorization transactions and native session/token families. Store hashes, never raw codes or refresh tokens.
- One-time code redemption using a conditional update/transaction to prevent replay.
- PKCE S256 mandatory; no plain verifier mode.
- Exact redirect allowlist; reject caller-supplied arbitrary redirect URLs.
- State and nonce validation; short transaction expiry; replay protection.
- Strict owner email allowlist and verified Google identity check at issuance and refresh.
- Token audience `paynex-native-owner`; narrow scopes (read-only by default; mutation scopes granted only as required).
- Rate limits on authorize, token, refresh and revoke endpoints.
- No wildcard CORS for native token endpoints; native app uses HTTPS and bearer headers.
- Do not log codes, tokens, authorization headers, PKCE verifiers, or sensitive query values.
- Audit log for issuance, refresh, revocation and privileged operations.
- Fail closed if required schema, secret, identity or session checks are unavailable.

## 5. Android controls

- Use system browser / Custom Tabs; do not use an embedded WebView for Google OAuth.
- Verify App Links with a Digital Asset Links file and exact package/signing certificate fingerprint.
- Keep client identifier public; no client secret in APK.
- Validate state and redirect host/path before accepting a callback.
- Store refresh token only in Keystore-backed encrypted storage; clear on logout and auth failure.
- No raw admin secret, Google client secret, browser cookie or merchant API key may be reused as an Owner token.
- Handle cancellation, app-not-installed callback, expired code, duplicate callback, clock skew and network loss.

## 6. Tests required before implementation is accepted

- Verified and unverified email; allowlisted and non-allowlisted identity; missing Google link.
- Wrong state, wrong verifier, wrong redirect, wrong audience, expired/replayed code.
- Concurrent redemption race (exactly one succeeds).
- Refresh rotation and old-token replay rejection.
- Logout, device revocation, revoke-all and expired sessions.
- Rate limiting, missing D1 tables/secrets, malformed payloads and error redaction.
- Android callback spoofing, app-link verification, process death, secure storage and sign-out.
- Worker integration tests plus Android unit/instrumentation tests.

## 7. Explicit non-goals

- Never place Google OAuth client secret or `ADMIN_ACCESS_KEY` in Android resources, BuildConfig, GitHub source, or APK.
- Do not transfer the browser's HttpOnly admin cookie to Android.
- Do not give a merchant API key global privileges.
- Do not enable payment confirmation, settlement, provider adapters or real-money actions through native login.
- Do not deploy D1 migrations, Worker code, or production app signing as part of this design-only document.

## 8. Acceptance sequence

Backend schema and endpoints -> security review -> Worker integration tests -> Android PKCE/App Link implementation -> API 36 and accessibility tests -> physical-device QA -> owner acceptance -> separate signed-release approval. Until all stages pass, the Native Owner app remains merchant-scoped and privileged screens stay gated.
