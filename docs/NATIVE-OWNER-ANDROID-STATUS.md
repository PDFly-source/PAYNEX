# PAYNEX All-in-One Native Android — current implementation status

**Audit date:** 12 December 2026
**Repository:** `PDFly-source/PAYNEX`
**Implementation branch:** `feat/native-owner-android-app`
**Pull request:** #31 — open, unmerged. Keep production deployment and signed distribution gated.

## 1. Final product requirement

Deliver ONE installed native PAYNEX Android app. Consolidate the current Owner app and LocalProof functionality into one application module and one final APK. The existing LocalProof APK remains a regression/reference artifact until feature parity and physical-device QA pass; it must not be a required companion app in the final workflow.

Visual direction is the Figma PAYNEX All-in-One design (deep forest/dark surfaces, electric-lime accent, Manrope typography, premium cards and native navigation):
https://www.figma.com/design/xT4fFifJV67L3gDCGSi0Ot

## 2. Authentication — corrected specification

The current authoritative design is `docs/NATIVE-OWNER-AUTH-DESIGN.md` (updated 12 Dec 2026). It explicitly requires:

- Native Google Auth using Android Credential Manager / Google Identity Services and a Google ID token validated by the PAYNEX Worker. No browser OAuth redirect, Custom Tab, callback URI or browser-cookie transfer.
- Separate Admin Key Auth, with the raw key sent only over HTTPS to a dedicated Worker exchange endpoint; server-side secret verification, rate limiting, audit, and no local persistence of the raw key.
- Both Owner methods exchange into a PAYNEX-owned, short-lived, revocable session with strict scopes, rotation and device/session audit.
- Merchant API keys remain merchant-scoped and cannot access Owner/Admin or cross-merchant routes.

This is a design requirement, not implemented functionality yet.

## 3. Verified existing implementation

- Separate native Owner module: `android/ownerApp`, package `com.paynex.owner`.
- Separate LocalProof module: `android/app`, package `com.paynex.localproof`.
- Owner app currently has native entry points for Overview, Collect, Transactions, Links, API Keys, LocalProof, Refunds, Reconcile, Merchants, Admin and Sign out.
- Current Owner connection is merchant API-key based; key storage uses Android Keystore AES/GCM.
- Direct UPI QR/Intent and hosted payment-link creation are present. QR/Intent is not payment confirmation.
- Owner/Admin and global reconciliation remain gated because privileged native authentication is not implemented.
- LocalProof notification listener, signed observation pipeline and offline behavior exist in the separate LocalProof module. They have not yet been integrated into the Owner module.
- API 36 debug build, unit tests, lint and separate Owner/LocalProof debug artifacts were reported passing on PR head `e513ef221835bd43250befdedaa7e4c0073083c3` (workflow runs 48843573186, 48843573071 and 48843573213). This evidence applies to that commit only; rerun all required checks on the current PR head before merge.

## 4. Required implementation work

1. **Single-app consolidation:** integrate LocalProof services, manifest declarations, consent/onboarding, Keystore signing, encrypted queue, retry worker, parser/filter settings and diagnostics into the final PAYNEX application module. Remove the separate-install dependency only after parity tests pass.
2. **Native Google Auth:** add Credential Manager dependencies and UI; obtain Google ID token; add Worker verification endpoint validating signature, issuer, exact audience, expiry, subject and verified email; enforce exact Owner allowlist.
3. **Admin Key Auth:** add a separate masked input and dedicated Worker exchange endpoint; rate-limit, audit and verify server-side secret without returning or storing it on device.
4. **PAYNEX session:** add hashed refresh-token storage, short-lived access tokens, rotation, replay rejection, logout, device revocation, strict scopes and audit. Keep merchant API-key validation completely separate.
5. **Portal parity:** fully implement Owner Overview/analytics/health, Collect, Transactions, Orders/Invoices, Payment Links, Merchants/onboarding, API keys, LocalProof, Admin approvals, Refunds, Reconciliation, Security/Audit and Settings. Existing placeholder/gated pages are not complete parity.
6. **Design implementation:** apply the Figma visual system and screen hierarchy to the native app; do not substitute a WebView or a basic connection screen.
7. **Quality:** API 36 unit/instrumentation tests, Worker security tests, lint, TalkBack, focus order, touch targets, contrast, text scaling, landscape, process-death and offline-recovery tests.
8. **Release:** build a single combined debug APK first. Signed release requires protected signing secrets and separate owner approval. No production Worker/D1 deployment is implied.

## 5. Security invariants

- Merchant API keys never grant Owner/Admin or cross-merchant access.
- Raw Admin Key and Google client secrets never ship in the APK.
- No browser OAuth redirect flow in the requested native Google sign-in UX.
- Notification, UPI Intent, QR, screenshot or UTR alone never sets bank_verified, confirms payment, posts verified ledger entries or triggers fulfilment.
- LocalProof uploads only minimised observation metadata, never raw notification content.
- PAYNEX does not hold, pool or settle customer funds.

## 6. Acceptance checklist

- [ ] One installable PAYNEX APK contains all modules.
- [ ] Native Google Auth works against the exact Owner allowlist.
- [ ] Admin Key Auth works with server-side secret verification.
- [ ] PAYNEX session rotation, expiry, logout and revocation tests pass.
- [ ] Merchant key is denied from every Owner/Admin endpoint.
- [ ] LocalProof consent, listener, signed observation, encrypted offline queue and retry work inside the same APK.
- [ ] All required portal screens and actions have native parity.
- [ ] API 36 build, tests, lint and artifact verification pass on current head.
- [ ] Accessibility and physical Android 16 device QA evidence recorded.
- [ ] Owner acceptance recorded; signed release approved separately.

**Current verdict:** design direction and existing separate modules are established. The final combined APK, native Owner authentication, full portal parity, physical-device QA and signed release are not complete. Do not merge or distribute on the basis of the earlier two-artifact CI run alone.
