# PAYNEX Native Owner Android — implementation status

**Updated:** 11 December 2026, 17:35 UTC  
**Branch:** `feat/native-owner-android-app` at `bd439eecbb91c304cc4d44023ba1c24383c245a0`  
**Base:** current `main` `b32ab2ab695ca2ca27d19973c60d52b332106702`  
**PR:** #31 — open, ready for review, not merged  
**Ancestry:** current-main comparison is `ahead` by 16 commits and `behind` by 0.  
**CI evidence on this exact head:** Owner Android run `48828808698` SUCCESS; Worker tests `48828808789` SUCCESS; GitHub Pages run `48828808702` CANCELLED.  
**Owner direction:** on 11 December 2026 the owner instructed continuation and completion of the separate Native Owner app. This records product direction; it does not waive security, physical-device, owner-acceptance or production release gates.

## 1. Product boundary

A separate native Android application (`android/ownerApp`, package `com.paynex.owner`) alongside the LocalProof companion (`android/app`, package `com.paynex.localproof`). It is not a WebView wrapper.

The present implementation is a **merchant-scoped operations client**, not yet a complete owner/admin control plane. A merchant API key must never be treated as an owner credential or grant cross-merchant access. The Worker already exposes Better Auth routes under `/api/auth/*` and secret-key admin login at `POST /api/admin/key-login`; native integration requires a reviewed session/cookie/CSRF and deep-link design, not storing a raw admin secret in the APK.

## 2. Implemented and CI-verified

| Area | State |
| --- | --- |
| Android module | `android/ownerApp`, minSdk 26, compileSdk/targetSdk 35, version 0.2.0 (versionCode 2) |
| UI | Native Views; Overview, Collect, Transactions, Links, API Keys, LocalProof, Refunds, Reconcile, Merchants, Admin, Sign out |
| Branding | Lime-on-dark vector launcher icon and native splash theme |
| Permissions | INTERNET only; allowBackup=false; cleartext disabled |
| Credential storage | Merchant API key encrypted with Android Keystore AES-GCM |
| Local session | 12-hour local timeout and explicit sign-out; this is not a server-side owner session |
| Collection | Personal UPI profile, dynamic QR, UPI intent and hosted payment-link creation |
| Safety | QR/UPI launch and LocalProof observation never imply payment confirmation or bank verification |
| API scope | Merchant summary, UPI profile, transactions, payment links, API keys and refunds reads |
| Admin boundary | Admin, merchants and global reconciliation routes are gated; merchant key cannot elevate privileges |
| Tests | 12 OwnerCore JVM unit tests, including paise parsing, UPI validation, HTTPS validation, session TTL, amount bounds, eligibility wording and current-entered-UPI regression |
| CI | `:ownerApp:testDebugUnitTest`, `:ownerApp:assembleDebug`, `:app:assembleDebug` passed in run `48828808698`; Worker tests passed in `48828808789` |

## 3. Exact CI evidence

- Owner Android workflow run: https://github.com/PDFly-source/PAYNEX/actions/runs/48828808698
- Worker test workflow run: https://github.com/PDFly-source/PAYNEX/actions/runs/48828808789
- GitHub Pages workflow run `48828808702` was cancelled; do not count it as a pass.
- Owner debug APK artifact id `16546247749`, retained until 2026-12-25 per the run report. Artifact availability must be checked at download time.

## 4. Remaining acceptance gates — not complete

1. **Physical-device QA:** install and exercise the APK on the owner's Android device, including QR scan from a second device, UPI chooser, rotation, process death/restart, offline recovery and sign-out. Not executable by a repository-only agent.
2. **Android 16/API 36:** current module targets API 35. No API 36 build/device result is claimed.
3. **Accessibility:** TalkBack, focus order, touch targets, contrast, text scaling and landscape testing remain unverified.
4. **Owner/admin authentication:** design and implement a native-safe Better Auth session flow with secure browser/custom-tab OAuth, verified callback/deep-link handling, secure cookie/session storage, CSRF protections and logout/revocation. No raw admin secret or Google client secret may be embedded in the APK.
5. **Portal parity:** define and implement owner workflows screen-by-screen against the live portal; current screens are thinner and some are informational/gated.
6. **Signed release:** no signed release APK or Play distribution is produced. Release signing needs an explicit separate approval and protected signing secrets.
7. **Owner acceptance:** owner must install the build and confirm the real journeys; unit tests and CI do not substitute for this.

## 5. Safe next sequence

1. Complete the native authentication design and backend contract tests before enabling owner-only actions.
2. Add API 36 build coverage and accessibility checks, then rerun all Android and Worker CI.
3. Complete owner-device QA and record actual device/model/OS results.
4. Obtain explicit owner acceptance of the debug APK.
5. Only then request separate approval for signed release and distribution.
6. Merge PR #31 only after the above acceptance decision and all required checks are green. Production Worker deployment remains separately gated by the exact release workflow approval.

**No production deployment, D1 write, real-money test, key rotation, signed release or PR merge is claimed by this document.**
