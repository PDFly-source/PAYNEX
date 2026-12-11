# PAYNEX All-in-One Native Android — current implementation status

**Audit date:** 12 December 2026
**Repository:** `PDFly-source/PAYNEX`
**Implementation branch:** `feat/native-owner-android-app`
**Pull request:** #31 — open, unmerged. Production deployment and signed distribution remain gated.

## 1. Final product requirement

Deliver ONE installed native PAYNEX Android app. Owner and LocalProof functionality are being compiled into one application module and one final APK. LocalProof must not require a separately installed companion app.

Visual direction: https://www.figma.com/design/xT4fFifJV67L3gDCGSi0Ot

## 2. Authentication — corrected specification

The authoritative design is `docs/NATIVE-OWNER-AUTH-DESIGN.md`:
- Native Google Auth using Android Credential Manager / Google Identity Services; no browser OAuth redirect, Custom Tab or callback URI.
- Separate Admin Key Auth with server-side verification, rate limiting and audit; raw key is never stored in the APK.
- Both Owner methods exchange into PAYNEX-owned short-lived sessions with strict scopes, refresh rotation and revocation.
- Merchant API keys remain merchant-scoped and cannot access Owner/Admin or cross-merchant routes.

**Implementation status:** specification only. Native Google Auth, Admin Key exchange and PAYNEX session lifecycle are not yet implemented.

## 3. Implemented consolidation changes on this branch

- Owner application remains `android/ownerApp`, namespace/application ID `com.paynex.owner`.
- Owner app Gradle source set now includes LocalProof Java/Kotlin source and resources from `android/app/src/main`.
- Owner manifest now registers the LocalProof console activity and `LocalProofNotificationListener` service in the PAYNEX application.
- Owner workspace adds a LocalProof entry point and launches the LocalProof console as an internal activity in the same installed app.
- The LocalProof merchant credential is handed over in process memory and encrypted using LocalProof's Android Keystore AES/GCM store before being saved to its own preference namespace. It is not written in plaintext.
- LocalProof notification consent, package allowlist, parser, device enrollment, signing, encrypted observation queue, WorkManager retry and diagnostics are reused from the existing module.
- The LocalProof source activity references the unified Owner app resource namespace.
- Android app version is set to 0.4.0 / versionCode 4.
- Android workflow has been changed to test, lint and assemble the unified Owner APK, verify its APK archive structure, and upload one artifact named `paynex-all-in-one-debug-apk-api36`.

**Important:** these are source/configuration changes only. A successful current-head build, installation, service registration and one-APK physical-device test have not yet been verified. Do not describe the combined APK as build-verified until the workflow completes successfully.

## 4. Existing capabilities and known gaps

- Owner app has native entry points for Overview, Collect, Transactions, Links, API Keys, LocalProof, Refunds, Reconcile, Merchants, Admin and Sign out.
- Current Owner connection is merchant API-key based; local key storage uses Android Keystore AES/GCM.
- Direct UPI QR/Intent and hosted payment-link creation exist. QR/Intent is not payment confirmation.
- Owner/Admin and global reconciliation remain gated because privileged native authentication is not implemented.
- Several requested premium modules (CRM, catalog, subscriptions, disputes, team permissions, webhook center, reports, export, health, support and advanced settings) are product scope/backlog, not completed native features.
- Full Figma parity and unified bottom-navigation shell are not complete.
- Earlier CI success on separate APK artifacts applies only to its original commit, not the current combined-app source.

## 5. Required remaining implementation

1. **Build and fix single-APK integration:** run current API 36 workflow; fix manifest/resource/Gradle conflicts and verify exactly one APK installs and launches all areas.
2. **Native Google Auth:** add Credential Manager; obtain Google ID token; Worker validates signature, issuer, exact audience, expiry, subject and verified email; enforce exact Owner allowlist.
3. **Admin Key Auth:** masked native input and dedicated HTTPS Worker exchange; rate-limit, audit and verify server-side secret without returning or persisting it on device.
4. **PAYNEX session:** hashed refresh-token storage, short-lived access tokens, rotation, replay rejection, logout, device revocation, strict scopes and audit. Keep merchant API-key validation separate.
5. **Unified navigation and design:** replace horizontal text tabs with polished role-aware navigation and implement the Figma visual system.
6. **Operational parity:** complete Owner Overview/analytics/health, Collect, Transactions, Orders/Invoices, Payment Links, Merchants/onboarding, API keys, LocalProof, Admin approvals, Refunds, Reconciliation, Security/Audit and Settings with real API-backed states.
7. **Premium backlog:** Command Center/search, activity inbox, CRM, catalogue, subscriptions, team/approvals, disputes/evidence, webhook/developer center, reports/export, reconciliation workbench, device/session center, health/diagnostics, backup/restore, accessibility/localisation and help/support. Track each as a separately testable feature.
8. **Quality:** Worker security tests, Android API 36 unit/instrumentation tests, lint, TalkBack, focus order, touch targets, contrast, text scaling, process-death and offline recovery tests.
9. **Release:** combined debug APK first; signed release only with protected signing secrets and separate owner approval. No production Worker/D1 deployment is implied.

## 6. Security invariants

- Merchant API keys never grant Owner/Admin or cross-merchant access.
- Raw Admin Key and Google client secrets never ship in the APK.
- No browser OAuth redirect flow in the requested native Google sign-in UX.
- Notification, UPI Intent, QR, screenshot or UTR alone never sets `bank_verified`, confirms payment, posts verified ledger entries or triggers fulfilment.
- LocalProof uploads minimised observation metadata, never raw notification content.
- PAYNEX does not hold, pool or settle customer funds.

## 7. Acceptance checklist

- [ ] Current-head CI successfully builds exactly one combined PAYNEX APK.
- [ ] APK installs and launches Owner and LocalProof without separate app installation.
- [ ] Notification listener is registered under the PAYNEX package and consent/settings survive process restart.
- [ ] LocalProof signed observations, encrypted offline queue, retry, revoke and diagnostics work inside the combined APK.
- [ ] Native Google Auth works against exact Owner allowlist.
- [ ] Admin Key Auth works with server-side verification.
- [ ] Session rotation, expiry, logout and revocation tests pass.
- [ ] Merchant key is denied from every Owner/Admin endpoint.
- [ ] Required operational screens have real API-backed states; premium backlog has implementation/test evidence.
- [ ] Accessibility and physical Android 16 QA recorded.
- [ ] Owner acceptance recorded; signed release approved separately.

**Current verdict:** first source-level consolidation has been committed, and CI is configured for one combined APK. The combined build is not yet verified; native Owner authentication, full role-aware navigation, complete portal parity, physical-device QA and signed release remain open. Keep PR #31 draft and do not merge or deploy until gates pass.
