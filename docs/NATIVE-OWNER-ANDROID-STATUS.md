# PAYNEX Native Owner Android — implementation status

**Current status: initial native app module and CI build workflow added on feature branch. Not yet merged or deployed.**

## Added
- Separate ownerApp Android application module; existing LocalProof app remains separate.
- Dark PAYNEX-styled native workspace navigation for Overview, Collect, Transactions, Links, API Keys, LocalProof, Refunds, Reconcile, Merchants and Admin.
- HTTPS Worker API client and Android Keystore AES-GCM encrypted local API-key storage.
- Merchant summary, transaction and payment-link API reads.
- Direct UPI QR generation and UPI Intent for the configured personal UPI ID.
- Hosted payment-link creation and merchant API-key create/list/sandbox access.
- LocalProof status boundary and explicit admin-session gating.
- CI workflow to build and upload separate Owner and LocalProof debug APK artifacts.

## Important scope boundaries / remaining work
- This first pass uses native programmatic UI, not a pixel-perfect port of every web portal. Full portal parity, responsive visual QA, Material components, navigation state, accessibility and screenshots remain follow-up tasks.
- Merchant and global admin management require the dedicated secure owner/admin session. A merchant API key must never bypass that boundary.
- Refund and reconciliation screens call candidate endpoints if available; backend support and full action workflows need verification before marking complete.
- QR currently uses the configured receiving UPI ID; production configuration must be verified against the owner's actual UPI profile before release.
- No real device QA, debug APK artifact, production deployment, signed release APK, or production payment verification is claimed yet.
- Physical Android device testing is required for UPI app chooser, QR scanning, process recreation, offline states, and API error handling.

## Release gates
1. CI build and tests pass.
2. Add backend contract tests for every screen/action and confirm route permissions.
3. Integrate owner/admin session using the existing secure auth flow; no raw admin token in app.
4. Load UPI profile from authenticated server config rather than hardcoding.
5. Implement full refund/reconciliation permissions and states.
6. Run Android 16 physical-device QA and accessibility checks.
7. User approves production rollout separately.
