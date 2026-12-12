# PAYNEX All-in-One Native Android — implementation status

**Audit date:** 12 December 2026  
**Repository:** `PDFly-source/PAYNEX`  
**Implementation branch:** `feat/native-owner-android-app`  
**Pull request:** [#31](https://github.com/PDFly-source/PAYNEX/pull/31) — open, draft, unmerged.  
**Latest unified APK CI:** [run #48853359953](https://github.com/PDFly-source/PAYNEX/actions/runs/48853359953) — SUCCESS.

## 1. Product requirement

Deliver ONE installed native PAYNEX Android app with one application ID and navigation shell. Owner, Admin, Merchant Workspace and LocalProof are feature areas in one installed app; LocalProof must not require a companion installation.

Visual direction: https://www.figma.com/design/xT4fFifJV67L3gDCGSi0Ot

## 2. Verified progress in this update

- The unified Owner + LocalProof Android source consolidation is committed on `feat/native-owner-android-app`.
- GitHub Actions run `48853359953` completed successfully. All nine job steps completed, including Android API 36 setup, unit tests, debug APK assembly, archive verification, artifact upload and lint report.
- The workflow's archive-verification step passed for exactly one application APK.
- Artifact: `paynex-all-in-one-debug-apk-api36` (3,256,669 bytes; SHA-256 `43816960a18c301f5286b43c1216de2295176c118bbf9b9980fcc3d1761ea5cd`). It was created 11 December 2026 and is set to expire 25 December 2026.
- Download the artifact from the Actions run page above (Artifacts section). This is a debug APK artifact, not a signed production release.
- Owner app application ID / namespace: `com.paynex.owner`; version `0.4.0`, versionCode `4`; minSdk 26, target/compile SDK 36, Java 17.
- LocalProof Java/Kotlin source and resources are compiled from `android/app/src/main` into the Owner app source set. The Owner manifest registers the LocalProof console activity and notification listener service.
- LocalProof credential hand-off is process-memory only and is re-encrypted using LocalProof's Android Keystore-backed store.
- Current Owner app source includes Overview, Collect, Transactions, Links, API Keys, LocalProof, Refunds, Reconcile, Merchants and Admin entry points. Direct UPI QR/Intent and payment-link creation code exists.

## 3. Authentication — not implemented in the native app

The revised requirement is authoritative in `docs/NATIVE-OWNER-AUTH-DESIGN.md`:

- Native Google Auth via Android Credential Manager / Google Identity Services; no browser OAuth redirect UX.
- Separate Admin Key Auth.
- Both methods must exchange into PAYNEX-owned short-lived sessions with refresh rotation, revocation and strict scopes.
- Merchant API keys remain merchant-scoped and must never grant Owner/Admin access.
- Raw Admin Key, Google credentials and tokens must not be embedded in the APK or logged.

**Current source audit:** the Android login screen still accepts a merchant API key and calls merchant-scoped endpoints. It records a local `auth_at` timestamp; that is not a PAYNEX-issued Owner session. The current Worker has browser-oriented Better Auth session handling and an Admin Key login route at `POST /api/admin/key-login` that requires a same-origin request and issues an HttpOnly cookie. This is not yet a native bearer-token exchange contract. No native Google ID-token exchange, native Admin Key exchange, PAYNEX native access/refresh token lifecycle, or native session storage/rotation has been implemented. The auth design remains design-only.

## 4. Consolidation source changes

- Owner application remains `android/ownerApp`, package `com.paynex.owner`.
- Gradle source set includes LocalProof source and resources from `android/app/src/main` and LocalProof unit tests.
- Unified manifest registers the LocalProof console activity and `LocalProofNotificationListener`.
- LocalProof source activity uses the unified Owner app resource namespace.
- Android workflow tests, lints, assembles and verifies the single debug APK, then uploads the artifact.

## 5. Functional gaps and product backlog

The following are not yet complete merely because the APK compiled:

1. Native Google Auth, Admin Key exchange and PAYNEX native session lifecycle.
2. Role-aware unified navigation and premium Figma-level visual implementation; current navigation is a basic horizontal tab strip.
3. API-backed privileged Owner/Admin screens and server-side scope enforcement for every mutation.
4. Complete operational parity for Orders/Invoices, merchant onboarding, global reconciliation, refund approval/execution boundaries, security/audit and settings.
5. Command Center/global search; activity and notification inbox; CRM; products/services catalogue; subscriptions; team roles and maker-checker approvals; disputes/evidence; webhook/developer center; reports/export; reconciliation workbench; device/session center; health/diagnostics; backup/restore; accessibility/localisation; help/support.
6. Instrumentation tests, accessibility/TalkBack and process-death/offline QA.
7. Physical Android 16 device verification of installation, LocalProof listener registration, consent, background delivery, encrypted queue, retry, revoke and diagnostics.

The additional premium modules are scoped in PR #31 and remain planned, not completed.

## 6. Financial and privacy boundaries

- PAYNEX does not hold, pool or settle customer funds.
- UPI QR/Intent launch, screenshots, notifications, LocalProof observations or typed UTRs are not bank confirmation.
- Only trusted bank/provider evidence may set `bank_verified`.
- LocalProof must upload minimised observation metadata only, never raw notification content.
- Refund execution, recurring UPI mandates, settlement and regulated PA/PSP/TPAP capabilities remain gated by authorised integrations and approvals.

## 7. Release gates

- [x] Current-head GitHub Actions run completed successfully for the single combined debug APK.
- [x] Workflow verified exactly one application APK archive.
- [x] Debug APK artifact uploaded.
- [ ] Install and launch verification on a physical Android 16 device.
- [ ] LocalProof in-app service/notification/queue physical QA.
- [ ] Native Google Auth and Admin Key Auth implementation + security tests.
- [ ] PAYNEX native session expiry, rotation, replay rejection, logout and device revocation tests.
- [ ] Prove merchant API key is denied from every Owner/Admin endpoint.
- [ ] Role-aware navigation and real API-backed operational screens.
- [ ] Accessibility, offline recovery and process-death QA.
- [ ] Owner acceptance and separate signed-release approval.

**Current verdict:** source consolidation is now build-verified by GitHub Actions and a single debug APK artifact exists. It is not yet physical-device verified or release-ready. Native Owner authentication and the premium application experience remain incomplete. Keep PR #31 draft; do not merge, deploy to production, or distribute as a production release until the remaining gates pass.


## 2026-12-12 continuation — native owner auth and CI hardening

- Added/extended the native Owner session API with Admin Key exchange, Google ID-token verification, one-time nonce challenges, hashed refresh-token rotation, logout revocation, and session audit writes.
- Native Android uses Credential Manager, requests a server nonce before building the Google credential option, stores the refresh token in the Owner session store, and refreshes short-lived access tokens before Owner API requests.
- Rate-limit classification covers Admin Key, Google nonce/login, refresh, and Owner session routes separately.
- Migration 0037 creates native Owner sessions and Google nonce storage. Worker tests and local migration CI include these objects.
- Production deploy workflow now verifies native_owner_google_nonces with a read-only D1 query before Worker rollout; staging workflow now also verifies the nonce table.
- Android unified debug build previously passed as run 48858222228 and published paynex-all-in-one-debug-apk-api36. A later Android build was still in progress at the last status check.
- Worker CI previously failed because the production schema gate omitted the executable nonce-table verification. That gap has been patched; a fresh green Worker CI run is still required.
- Google sign-in is not production-ready until the Android and Web OAuth client IDs are configured in Worker secrets/vars, package/SHA-1 credentials are registered in Google Cloud, and a real device sign-in is verified.
- No PR merge, production deployment, or release signing was performed.
