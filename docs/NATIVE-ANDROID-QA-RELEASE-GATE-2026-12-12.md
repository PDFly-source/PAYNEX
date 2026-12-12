# PAYNEX Native Android — QA and release status

**Updated:** 12 December 2026  
**Main implementation PR:** [#31](https://github.com/PDFly-source/PAYNEX/pull/31)  
**Login/configuration and UI fix PR:** [#70](https://github.com/PDFly-source/PAYNEX/pull/70)

## Verified repository state

- PR #31 is open and draft, targeting `main`; it contains the unified native Owner + LocalProof application source and PAYNEX native session authentication source.
- PR #70 is open and draft, stacked on PR #31's head. It changes the login screen presentation, reuses the configured Google Web OAuth client ID as a fallback for native sign-in, aligns Worker config and ID-token audience selection, and adjusts the production secret-presence gate.
- A follow-up Kotlin source correction fixed the malformed security-note padding call in the premium login screen.
- No PR has been merged as part of this work. No production deployment, remote D1 migration, or secret mutation was performed.

## What the Google Auth fix does — and does not do

The native app reads `native_google_client_id` from `GET /api/config`. The Worker now selects `NATIVE_GOOGLE_CLIENT_ID` first and falls back to `GOOGLE_CLIENT_ID`; the ID-token verifier uses the same selected audience. Google is reported enabled only when a client ID and `ADMIN_EMAIL` are configured.

This fixes a configuration mismatch when the existing `GOOGLE_CLIENT_ID` is the intended Web OAuth client used as the server audience. It does **not** create an OAuth client, configure Worker secrets, register Android signing fingerprints, or prove a real Google sign-in. If the existing `GOOGLE_CLIENT_ID` is not the correct server/Web client ID, the fallback must not be used as-is.

The production workflow no longer requires duplicate `NATIVE_GOOGLE_CLIENT_ID` and `NATIVE_GOOGLE_ANDROID_CLIENT_ID` secrets to exist merely as separate entries. Existing Google client configuration and Admin email remain prerequisites. The Android client ID may still be needed for the Google Cloud / Credential Manager setup and must be verified against the app's package and signing certificate.

## Security and configuration gates

- Confirm `GOOGLE_CLIENT_ID` is the correct OAuth Web client ID for the ID-token audience.
- Confirm `ADMIN_EMAIL` exactly matches the intended Owner account.
- Confirm Android OAuth client registration for package `com.paynex.owner` and the SHA-1 fingerprint of the APK signing certificate used for the test build.
- Confirm `ADMIN_ACCESS_KEY` is provisioned as a 64-hex-character Worker secret; never place it in source, APK resources, or local preferences.
- Never put Google Client Secret in the Android APK.
- Do not expose secret values in logs, screenshots, CI output or support messages.

## Physical Android QA checklist

- [ ] Install the newly built APK on the owner's Android 16 device.
- [ ] Open login screen; confirm no clipped fields, horizontal overflow, or keyboard overlap.
- [ ] Confirm Worker config status distinguishes configured, not configured, and network failure.
- [ ] Complete real Google sign-in with the registered account.
- [ ] Confirm a non-allowlisted Google account is denied.
- [ ] Test Admin Key sign-in; confirm invalid key is rejected and input is cleared.
- [ ] Confirm access-token expiry, refresh rotation, replay rejection, process-death restore and logout revocation.
- [ ] Confirm Merchant API key cannot access Owner/Admin routes.
- [ ] Test LocalProof notification-listener consent, background delivery, offline queue/retry and revoke flow.
- [ ] Verify each privileged screen calls the correct API and enforces server-side scope.
- [ ] Test TalkBack, large font, small screen, loading, empty, offline and error states.

## Product completion status

The premium login screen is an incremental UI improvement, not completion of the full PAYNEX product. The Owner Dashboard, Admin Control Center, merchant workspace, UPI collection, transactions/orders, payment links/invoices, API management, LocalProof, reconciliation/refund workflows, security/audit, reports and settings still require screen-by-screen operational verification. Advanced modules (CRM, catalogue, subscriptions, roles/approvals, disputes, webhooks, export studio, device/session center, diagnostics, backup/restore, personalisation and support) remain in the planned scope until their implementation and API tests are demonstrated.

Financial safety boundaries remain unchanged: PAYNEX must not claim bank-confirmed payment from UTR, screenshots or notification observations; no customer funds are held or pooled; regulated payment/settlement/refund execution requires the applicable authorised provider integrations and approvals.

## CI / release decision

The current PR #70 head is `c1fd47cfc0a13786ad86aa7741ff1a92b4addfd7`. The GitHub connector did not return associated workflow runs or commit status checks at the time of this update, so CI for this exact head is **not verified here**. Do not call the change build-passing until the Android and Worker workflows report success on GitHub.

**Decision: NOT production-ready.** Keep PR #31 and PR #70 as drafts. Do not merge, deploy production, apply remote migrations, or publish a release APK until CI, real Google configuration, physical device QA, security authorization tests and owner acceptance pass.


## CI workflow trigger correction (12 December 2026)

The stacked native PR base branch was added to the Android and Worker pull-request workflow branch filters on the parent implementation branch. The updated parent branch has started fresh CI runs:
- Native unified Android build run: 48917927554 (in progress at last check).
- Worker regression + LocalProof Android build run: 48917927553 (in progress at last check).
- GitHub Pages build run: 48917927573 (success).

These run results are tied to the parent implementation branch head, not yet proof of PR #70's own head. PR #70 must receive its own checks after its branch is updated and its pull-request event is observed. Do not infer a pass from an in-progress run.


## Latest CI recheck

At the latest audit:
- Worker regression job in run `48918177016` completed successfully, including migration validation, release-gate checks, syntax checks and Worker tests.
- LocalProof Android debug APK job in that run was still building; no artifact was available yet.
- Unified Owner APK job in run `48918177063` was still building; no artifact was available yet.
- GitHub Pages run `48918177020` completed successfully.
- PR #70 had no workflow runs attached to its head at this check.

These are parent PR #31 checks, not PR #70 checks. Physical device QA and real Google sign-in remain pending.


CI trigger: PR #70 received a documentation-only refresh to create a new pull_request event after its base-branch workflow filters were corrected. This is intended to start the PR #70 Android and Worker checks; verify actual run records before treating them as started or passed.
