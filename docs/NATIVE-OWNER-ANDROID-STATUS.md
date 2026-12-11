# PAYNEX Native Owner Android — implementation status

Updated: 11 December 2026, 18:09 UTC
Branch: feat/native-owner-android-app
Latest verified branch head: e513ef221835bd43250befdedaa7e4c0073083c3.
PR: #31 — open, unmerged. Current main observed: 63fb5c7f214d1ad5983e7d27762ea3c97be91a99. PR branch is 36 commits ahead and 0 behind main at this check.
Owner direction: continue the separate Native Owner app. This does not waive security, physical-device QA, owner acceptance, or production release gates.

## Product boundary

A separate native Android app (android/ownerApp, package com.paynex.owner) alongside LocalProof (android/app, package com.paynex.localproof). This is not a WebView wrapper.

The present implementation is a merchant-scoped operations client, not yet a complete Owner/Admin control plane. A merchant API key must never be treated as an owner credential or grant cross-merchant access. Native Owner/Admin authentication requires a reviewed, server-backed session flow; never embed a raw admin secret or Google OAuth client secret in the APK.

## Implemented

- Native Views with Overview, Collect, Transactions, Links, API Keys, LocalProof, Refunds, Reconcile, Merchants, Admin and Sign out entry points.
- Merchant API key encrypted locally using Android Keystore AES-GCM; HTTPS Worker requests.
- Personal UPI QR/Intent and hosted payment-link creation. The app displays personal-UPI eligibility accurately; QR/app launch is not payment verification.
- Merchant summary, UPI profile, transaction, payment-link and API-key reads/actions where supported by existing Worker endpoints.
- Admin, cross-merchant and global reconciliation screens remain gated from merchant credentials.
- 12 OwnerCore JVM unit tests recorded by prior CI evidence, including paise parsing, UPI validation, HTTPS validation, session TTL, amount bounds, eligibility wording and current-entered-UPI regression.
- Both Android modules already declare compileSdk 36 and targetSdk 36. Root Android Gradle Plugin was updated to 8.10.1. CI was updated to install Android 16 platform/build-tools 36.0.0 and use Gradle 8.11.1, build both APKs and run both lint tasks.

## Latest CI evidence — verified 11 Dec 2026, 18:08 UTC

All three required workflow runs on the same latest PR head `e513ef221835bd43250befdedaa7e4c0073083c3` completed successfully:

| Workflow | Run | Conclusion |
| --- | ---: | --- |
| PAYNEX Native Owner Android (API 36) | 48843573186 | SUCCESS |
| PAYNEX Worker tests | 48843573071 | SUCCESS |
| Deploy PAYNEX GitHub Pages | 48843573213 | SUCCESS |

Android run 48843573186 uploaded two unexpired debug artifacts:
- `paynex-native-owner-debug-apk-api36` (2,581,930 bytes)
- `paynex-localproof-debug-apk-api36` (2,951,229 bytes)

Worker run 48843573071 also completed its `worker-tests` and `android-debug-apk` jobs successfully and uploaded `paynex-localproof-debug-apk`.

Failure history and fixes:
- Run 48841008562 exposed Android lint WrongConstant issues; Owner orientation now uses typed `LinearLayout.VERTICAL/HORIZONTAL` constants.
- Run 48842471438 exposed shared LocalProof Gradle/toolchain mismatch; worker workflow Android job now uses API 36 and Gradle 8.11.1.
- Maven Central transient 429 responses led to dependency caching and bounded retry loops in Android build/test jobs.
- Run 48843573071 and 48843573186 are the successful reruns after these fixes.

The CI proves compilation, configured unit tests, lint and debug artifact production. It does not prove signed-release readiness, real-device behavior, privileged native authentication, accessibility or owner acceptance.

## Remaining gates — not complete

1. Resolve and rerun the API 36 unit-test failure; finish both APK builds and lint; verify artifacts.
2. Reconcile the three main commits into the PR branch or otherwise prove the final merge base is current; rerun Worker tests and all required checks.
3. Implement native Owner/Admin authentication end-to-end only after backend contract/security tests for verified identity, PKCE/state, one-time codes, refresh rotation, revocation, strict scopes and audit logging. Existing docs/NATIVE-OWNER-AUTH-DESIGN.md is a design, not implementation.
4. Portal parity: current screens are thinner; Refunds, Reconcile, Merchants and Admin are not full portal workflows.
5. Accessibility: TalkBack, focus order, touch targets, contrast, text scaling and landscape remain unverified.
6. Physical-device QA on the owner's Android device: install, connect, UPI chooser/QR scan, rotation, process death/restart, offline recovery and sign-out. A repository-only agent cannot truthfully mark this complete.
7. Signed release APK and distribution require protected signing secrets and a separately approved release process.
8. Owner acceptance must be recorded before production distribution.

## Safety boundaries

- UPI Intent/QR, screenshot, notification or customer-provided UTR never establishes bank-confirmed success.
- LocalProof observations are unverified hints; do not create paid state, verified ledger journals, fulfilment or subscription activation from them.
- Merchant credentials never gain Owner/Admin or cross-merchant privileges.
- No production deployment, D1 write, real-money test, credential rotation, signed release or PR merge is claimed here.
