# PAYNEX Native Premium Workspace — continuation status

**Date:** 13 December 2026  
**PR:** [#88 — Add native Owner create workflows to Premium Workspace](https://github.com/PDFly-source/PAYNEX/pull/88)  
**Branch:** `feat/native-premium-create-forms-20261213`  
**Status:** Draft; no merge or production deployment.

## Verified baseline

- 60 unique module route IDs are defined in `PremiumModuleCatalog`.
- The current feature adds a Jetpack Compose workspace and native create forms for Products & Services, Customers, Discounts & Coupons, and Support Inbox.
- The workspace calls the authenticated Owner bearer API and does not persist the access token.
- The Worker premium API already supports audited list/create/status-update operations for products, customers, discounts, and support tickets; ticket detail, replies and status changes; integration status changes; webhook endpoint toggles; and LocalProof device revocation.
- Prior CI on the previous PR head passed: Android unified APK workflow #170 and Worker CI #1137. Those results do not certify the later continuation commits.

## Continuation changes on this branch

- Added native list-row actions after loading the four create-workflow modules:
  - Products: toggle active/disabled.
  - Customers: toggle active/archived.
  - Discounts: toggle active/disabled.
  - Support tickets: advance status and send an audited reply.
- Added native controls for:
  - Merchant integration activation/deactivation.
  - Webhook endpoint enable/disable.
  - LocalProof device revocation using the API's explicit `REVOKE` confirmation contract.
- All actions use the existing authenticated Owner request helper and refresh the current module after a successful response.

## Important implementation limits still open

- 60 routes are not 60 complete native product screens yet. Many are still metadata cards or generic JSON views.
- Native Owner/Admin/Merchant role-separated workspaces and complete navigation/permission UX remain incomplete.
- The four create forms are not complete general-purpose CRUD: delete is not exposed by the current premium API; customer updates are limited; discount/product updates currently support status only.
- Several module catalog paths are not yet wired to rich module-specific UI. Some are intentionally external or read-only.
- Native Google/Admin Key sign-in and session lifecycle code exists in the wider branch/source, but real device end-to-end sign-in, role-isolation and replay/process-death tests remain unverified.
- Payment verification must never infer bank confirmation from UPI app launch, screenshots, notifications or user-entered UTR. LocalProof is observation-only unless a trusted bank/provider evidence source confirms payment.
- Provider-gated mandates, settlement execution, refunds and regulated payment capabilities must remain unavailable until the required authorised adapters/approvals exist.

## CI and release status

- Previous verified runs: Android #170 and Worker CI #1137 — PASS on the previous PR head.
- Verified continuation head before latest overview enhancement: `eae327c6f64cd2c2f16a3b04bfc89131a0ebdbce`.
- Android unified APK workflow #178 precursor: [run 49116502747](https://github.com/PDFly-source/PAYNEX/actions/runs/49116502747) — PASS; unit tests, Android 16 SDK, assemble, lint, APK structure check and artifact upload.
- Worker CI [run 49116502746](https://github.com/PDFly-source/PAYNEX/actions/runs/49116502746) — PASS; worker tests, auth/syntax, migration validation and LocalProof debug APK.
- Pages build [run 49116502750](https://github.com/PDFly-source/PAYNEX/actions/runs/49116502750) — build PASS; deploy job skipped.
- APK artifact ID `16677296498`, ZIP size 12,841,623 bytes; contained `ownerApp-debug.apk` (13,716,826 bytes). APK SHA-256: `511f63ae0b90f000ba8c28164d4849cbeddde0fc35f9f784bfb090133dbee6f9`.
- Additional native Owner Overview live-data panel was committed at `688cd51b86d7b88d88be987fe66fadfa04085baf`. Fresh Android workflow [run 49117272579](https://github.com/PDFly-source/PAYNEX/actions/runs/49117272579) is queued/running for that newer head; do not treat the previous APK artifact as containing this latest change.
- No production deployment, production D1 migration/write, secret change, credential rotation or real-money test is authorized or performed by this continuation.

## Next implementation priorities

1. Inspect and fix Android #173 results; require fresh Worker CI for the exact continuation head.
2. Replace generic JSON output with typed, module-specific native list/detail/form screens and filters.
3. Add tested edit/update workflows where the API contract supports them; do not invent delete endpoints.
4. Implement/verify role-specific navigation and enforce server authorization for every privileged action.
5. Build native analytics charts and reports from verified API fields.
6. Complete auth/session tests, offline/process-death/accessibility tests and LocalProof regression tests.
7. Update the physical Android 16 acceptance checklist; owner device testing remains an external gate.
8. Keep PR draft and production untouched until all code-side gates pass and owner explicitly approves release.


## Follow-up hardening — native form validation

- Extracted native create-form validation into `NativePremiumFormValidation.kt` so it can be unit tested independently.
- Client-side validation now checks merchant UUID shape, product kinds/positive minor-unit amount/subscription duration, discount code and percent bounds, customer reference/email shape, support subject/priority/message, HTTPS-only integration endpoint hints, and non-zero bounded loyalty point adjustments.
- Added unit tests for valid and invalid cases across all six create forms.
- Server-side Worker validation remains authoritative; this client validation is usability only.
- Latest code commits: `2c3412a` (native record labels and stricter form validation), `c2b7806` (extract validation helper), `e10c877` (helper source), `0421cc7` (unit tests).
- Fresh Android build for the validation changes must pass before producing a release artifact. No production deploy, D1 production write, or secret change.

## Analytics correctness hardening — 13 December 2026

- Owner Live Analytics now treats absent, null, non-numeric and negative count fields as unavailable instead of silently rendering fabricated zeroes.
- A real API-provided numeric zero remains a valid zero.
- Metric bars render only for valid returned values; unavailable fields are labelled as not returned by the API.
- Added unit coverage for valid positive counts, true zero, missing fields, negative values, non-numeric values and a missing counts object.
- Commits: `961efe96844e90447060692cd45df6edbd002120` (testable parser) and `30142cd2248e3cc9c22bb38dc3e38bcbf9098bfc` (analytics edge-case tests).
- CI for this exact head must be checked before claiming PASS or distributing an APK. No production deployment or production data write.

## Native CRUD list filtering and analytics parser tests — 13 December 2026

- Added a reusable case-insensitive native record filter across ID, title, kind, display name, customer reference, coupon code, subject, label, URL and status.
- Added unit coverage for empty query, case-insensitive matching, multiple record fields and no-match behavior.
- Tightened analytics count parsing: only finite, non-negative integer values are accepted; fractional, invalid and out-of-range values remain unavailable rather than being truncated.
- Added analytics test cases for fractional and string-encoded numbers.
- These are code and unit-test changes only. CI is required before marking them verified; no production deployment or live payment operation was performed.

## Additional Worker input hardening — 13 December 2026

- Premium module integer parsing now accepts only JavaScript safe integers. Fractional values and values outside the safe integer range are rejected instead of being silently truncated.
- Added Worker regression tests covering fractional product amount, unsafe product amount and fractional fixed-discount value; tests assert no corresponding business rows are written.
- This protects minor-unit amounts, discount values and integer limits from precision/truncation surprises.
- Commits: `53f6fae3191fa44a05c82a1d732d4073e5f5c112` (Worker parser) and `2e42baaa4632c5c9b89afc311f62b6511564a230` (regression tests).
- CI triggered for the new PR head; Android, Worker and Pages workflows were queued at last check. No production deployment or payment-state mutation.

## Discount optional integer validation — 13 December 2026

- Hardened optional `min_amount_minor` and `max_redemptions`: omitted values retain the documented zero default; supplied values must be non-negative safe integers.
- Fractional, unsafe, negative or otherwise invalid supplied limits now return HTTP 400 rather than silently defaulting to zero.
- Added Worker regression coverage for fractional and unsafe optional discount limits, including an assertion that invalid requests create no discount rows.
- Code commits: `837ce2fa0ca4bf2fcc0efd761843b707ec20d1a8` and `a44d494fb8fee976fc73e97e8b7ce83a2211f1a2`.
- Verification remains dependent on CI for the final PR head. No production deployment or live payment-state mutation.

## Android JVM test failure diagnosis and fix — 13 December 2026

- Android workflow run `49125397924` failed at `:ownerApp:testDebugUnitTest`; Kotlin compilation completed, but two new tests threw `RuntimeException` at JSON construction/access.
- Root cause: local JVM tests were using Android's mockable `org.json` stubs without a real JSON implementation. The production Android runtime still uses the platform implementation.
- Added test-only dependency `org.json:json:20240303` so JVM tests execute real JSON parsing methods.
- No production dependency or app runtime behavior changed. Re-run Android CI on the new head before treating the fix as verified.

## Native record search coverage — continuation

- Expanded the local native record filter across merchant ID, requester reference, email, phone, channel, priority, amount, message count and created/updated timestamps in addition to ID/title/status fields.
- Added JVM regression tests for support requester, urgent priority, merchant ID, amount and date searches.
- Search remains client-side over records returned by the authenticated API; it does not imply server-side pagination or access to records outside the caller's authorization.
- Change commits: `df66468db47077ca3f30f2eb9f034fdb8324b5f2` and `76e3902da0a062fcaea9481c0e52f898a11b50dc`.
- Fresh CI is required for this latest head. Production remains untouched.

## Discount redemption-limit native field — 13 December 2026

- Added the optional maximum-redemptions field to the native discount form and request payload.
- Client validation accepts omitted or non-negative integer limits and rejects negative, fractional or malformed values. Worker validation remains authoritative.
- Added JVM tests for unlimited/default, positive, negative and fractional values.
- Commits: `bf8515dab1528f9d288ccf233dea12b274c9b7c4`, `3552e11d887ebbef513b94ba366a147c2193f293`, `1d9676787318c4d39fbe0054a68f6c9a1bf38bb8`.
- CI for the resulting head must pass before the APK is considered verified. PR remains Draft; no production deployment.


## Continuation checkpoint — 13 December 2026, 15:49 UTC

- PR #88 remains open and Draft; latest reviewed head is `51c6dc24932641cda26c45db3eeb18c8fee8b67b`.
- Exact-head Worker CI run `49129745334`: Worker test job passed. The separate LocalProof Android debug APK job initially failed during Gradle dependency resolution because multiple artifacts (including Guava, protobuf, Kotlin stdlib and ASM) could not be resolved from configured repositories. This was an infrastructure/dependency-resolution failure, not a reported source compilation or test assertion failure.
- Requested a retry of failed jobs. At the latest status read, the LocalProof Android job was running; do not claim it passed until a completed run and artifact are verified.
- Exact-head unified Owner Android run `49129745370`: still running at the latest status read. Its unit tests, assemble, lint, APK structure verification and artifact upload are not yet certified for this head.
- GitHub Pages build run `49129745287` completed successfully; this is not production deployment authorization.
- No production deployment, production D1 migration/write, secret change, credential rotation, or real-money test was performed.
- Next engineering work remains module-specific native list/detail/edit forms, role-separated workspaces and server-enforced authorization tests, analytics/report screens, payment verification E2E, auth/session E2E, LocalProof runtime regression, and physical Android 16 acceptance. The 60 route catalog must not be represented as 60 completed native modules.


## Unified Owner APK verification — 13 December 2026, 15:50 UTC

- Exact-head Android workflow run `49129745370` completed successfully for commit `51c6dc24932641cda26c45db3eeb18c8fee8b67b`.
- Completed steps: Android 16 SDK setup, Gradle dependency setup, test/assemble task, exactly-one-application-APK structure verification, artifact upload and lint-report diagnostics.
- Artifact: `paynex-all-in-one-debug-apk-api36`, artifact ID `16682424645`, ZIP size 12,866,659 bytes, SHA-256 `70977a6222fb948522c77993ce6854ccc22aa1d3b286ea2bd15b8045b97467a3`.
- Downloaded archive was inspected: it contains exactly one file, `ownerApp-debug.apk`, 13,749,594 bytes.
- This is a CI-built debug APK, not a signed production release and not proof of physical Android 16 runtime acceptance.
- Worker test job in run `49129745334` passed. Its separate LocalProof Android debug APK job was still running at the latest status check; no LocalProof artifact is claimed.
- PR #88 remains Open and Draft. Production deployment, production D1 writes/migrations, secret changes and real-money testing remain unauthorized and untouched.


## Latest-head CI refresh — 13 December 2026, 15:53 UTC

- Documentation/head commit: `747c2615192850ce635e76619318324b3e71fd98`.
- Worker CI run `49130217406` completed successfully: Worker tests, release-gate checks, migration dry-runs/validation and LocalProof debug APK build all passed.
- Latest-head LocalProof artifact: `paynex-localproof-debug-apk`, artifact ID `16682598161`, ZIP size 2,951,224 bytes, SHA-256 `a2636038d3df50482ca844f9d1996a3d9e1c0e078735445e59789957e660a4cc`.
- Pages workflow `49130217439` completed successfully; it is not evidence of an authorized production application deployment.
- Unified Owner Android workflow `49130217448` was still executing its test/assemble step at this checkpoint. No APK artifact for this exact head is claimed yet.
- Previous-head Owner APK remains a successful debug build only; physical device validation remains outstanding.
- PR #88 remains open and Draft. No production deployment, production D1 write/migration, secrets change, credential rotation, or real-money test.


## Native workspace session-context hardening — 13 December 2026, 15:59 UTC

- Fixed the Compose activity-context dependency: `worker_base` and `owner_access_token` are now read directly from the Activity intent in `onCreate` and passed as explicit immutable parameters into `PremiumWorkspace`.
- This avoids relying on `LocalContext.current as? NativePremiumWorkspaceActivity`, which can fail when Compose supplies a wrapped context.
- Change commit: `ab83cb8b601d44cdf6abaccdc2f9709fd89ae2f0`.
- Parent-head validation before this fix: unified Owner Android workflow #242 PASS (run `49130587989`); Worker CI #1181 PASS (run `49130588024`), including LocalProof debug APK.
- Parent-head Owner APK artifact ID `16683047862`; archive SHA-256 `875b321722f80d17a2d7da875ecba49d43780da238e34b08bd9ad6090b4f328a`. This artifact predates the session-context fix and must not be represented as containing it.
- New commit-triggered validation is pending/not yet returned at this checkpoint.
- This is source-level hardening; authenticated live API behaviour still needs a device/session test. PR remains Open + Draft. No production deployment, D1 writes/migrations, secrets changes, or real-money tests.


## Owner-session refresh hardening — 13 December 2026, 16:04 UTC

- Native Premium Workspace now uses the encrypted `NativeOwnerSessionStore` refresh token before Owner-scoped data reads, CRUD actions and create requests.
- Refresh calls `POST /api/native/owner/refresh`, validates both returned tokens and persists the rotated refresh token using the existing encrypted store. A coroutine Mutex serializes refresh operations in this Activity.
- The access token is not written to preferences or passed through another Intent; the original short-lived in-memory access token is used only as a fallback when no refresh token is present.
- Implementation commits: `0aff63f89bbf5ba156f15aa4a7ec555c6aeb90c8` plus missing coroutine extension import `545ef51b1c45a1d97a8166338d09128809c3b6e0`.
- This addresses session expiry for the Premium Workspace requests, but end-to-end refresh rotation/reuse and expired/revoked-session behaviour still require runtime tests.
- Exact-fix-head Android CI for these two commits has not yet been returned. Prior Worker CI #1182 passed, but it predates this Android-only refresh change.
- PR #88 remains open and Draft. No production deploy, production D1 write/migration, secrets change, or real-money testing.


## Exact-head APK and CI verification — 13 December 2026, 16:07 UTC

- Verified PR head: `fc118b2270ec7dbf574bd59508c364668dac4b4d`.
- Unified Owner Android workflow #250, run [49131652267](https://github.com/PDFly-source/PAYNEX/actions/runs/49131652267): PASS. Android 16 SDK setup, Gradle setup, unit test/assemble, exactly-one-application-APK verification, artifact upload and lint diagnostics all completed successfully.
- Owner artifact `paynex-all-in-one-debug-apk-api36`, ID `16682914792`, ZIP size 12,870,175 bytes; ZIP SHA-256 `440b1cf198068006b51be50cbe5ca92216633d3d46f00baf202182ffaa6e6164`.
- Downloaded Owner ZIP inspected: exactly one file, `ownerApp-debug.apk`, 13,749,594 bytes. Extracted APK SHA-256 `634694e923eea5aa8d479388adb47f93cb399fbdc0c3e8ad8d32f15bae907c6f`.
- Worker CI #1186, run [49131652246](https://github.com/PDFly-source/PAYNEX/actions/runs/49131652246): PASS. Worker tests, release gate, syntax/auth checks, migration dry-runs/validation through 0033–0036, and LocalProof Android build all completed successfully.
- LocalProof artifact `paynex-localproof-debug-apk`, ID `16682979305`, ZIP size 2,951,222 bytes; ZIP SHA-256 `9d490121e8fde11433759128172be8061d3ff517b3c567fbec3d705ee39bc207`.
- Downloaded LocalProof ZIP inspected: exactly one file, `app-debug.apk`, 3,030,012 bytes. Extracted APK SHA-256 `3e8010d4fcd6e0300c5d2e50afd864d648ff35eac0d1555fda7891ffc1faf509`.
- These are debug APKs, not signed production releases. CI success does not establish physical Android 16 runtime acceptance or live account/session behaviour.
- Remaining gates: refresh-token rotation/reuse/expiry/revocation runtime tests; role isolation and full module-specific CRUD/UI; device acceptance including sign-in, process death and LocalProof notification/offline regression. The 60 route IDs remain a navigation foundation, not 60 completed native modules.
- PR #88 remains Open + Draft. No production deployment, production D1 writes/migrations, secrets changes, credential rotation, or real-money testing was performed.


## Single-APK distribution correction — 13 December 2026

- Confirmed the Owner application is the only installable launcher package: `com.paynex.owner`.
- `ownerApp` compiles LocalProof Kotlin sources and resources through its source sets, and its manifest registers the LocalProof device console Activity and notification-listener service. LocalProof is opened from PAYNEX navigation; it does not require a second install.
- The prior Worker CI also uploaded a separate `app-debug.apk` from the LocalProof source-compatibility Gradle module. That artifact was a build/test convenience, not the final product architecture, and was confusing as a second installable app.
- Updated `.github/workflows/worker-tests.yml`: the LocalProof job now only compiles/tests the source compatibility module and no longer uploads a LocalProof APK. The unified Owner workflow remains the sole distributable APK artifact producer.
- Updated `android/README.md` to state the one-app rule and the build/test commands.
- Change commits: `261cd6e7c6a3389470f303ea0f17e4777afd435f`, `962642ee0dd771586d271c924db48f38a293a6c0`, `aadf42ece351eb0c9f4d811c976adba0a1e282dd`.
- Fresh CI must pass on the resulting head before the single combined APK is treated as verified. The previous Owner artifact on run #250 was built before this workflow/documentation correction, though the Owner source set already included LocalProof.
- Still required: inspect the next combined APK's DEX/manifest to confirm LocalProof listener and UI classes are packaged; physical Android 16 install/permission/background/offline tests; Owner auth/session runtime tests; and the remaining module-specific UI/CRUD. No production deploy, D1 writes/migrations, secret changes or real-money tests.


## Combined APK verification and LocalProof navigation — 13 December 2026

- Worker CI #1191 passed: Worker regression tests, release gate, local migration dry-runs and LocalProof source module compile/unit tests. The LocalProof source module no longer publishes a second APK.
- Unified Owner Android run #256 passed all steps and uploaded the single Owner APK artifact (artifact ID 16684417257). Artifact ZIP SHA-256: `82b2e481d5d9e7a77add8ba5f611c9de00b60629617460fbe6d55b3d133c2897`. ZIP contains exactly one file: `ownerApp-debug.apk`, 13,749,594 bytes. Extracted APK SHA-256: `adb06cffa1b468d350049f58b0f89a02c122c2f449077deaf79cdde3b3f84b88`.
- Extracted APK inspection found Owner launcher and both LocalProof classes (`com/paynex/localproof/MainActivity`, `LocalProofNotificationListener`) in DEX. This artifact was built from source head `a408659c7c0f301671dbbab9b705e1327efe6416` and predates the subsequent stricter DEX/manifest CI assertion and navigation callback change; use it as packaging evidence, not the final updated navigation build.
- Added CI verification to assert exactly one APK in the output directory and assert Owner + LocalProof DEX classes and manifest registrations. This change is commit `21c519ed2a27a78d83f5ba689e5ef05ed4380baf`.
- Fixed the Premium Workspace LocalProof route and sidebar item to open the embedded LocalProof device console directly, handing off the Worker URL and merchant key which is re-encrypted with LocalProof's own Android Keystore alias. No companion APK is needed. Commit `0e4de7a48529151812f546e968ae9176788e651f`.
- Exact latest source-head Android run #259 is in progress: https://github.com/PDFly-source/PAYNEX/actions/runs/49134143307. Do not call the latest navigation change verified until this run passes and its APK is inspected.
- Remaining product gaps are still substantial: 60 catalog routes are navigation entries, not 60 completed native modules. Module-specific screens/actions, full CRUD where backend routes exist, authenticated runtime, physical Android 16 acceptance, signed release and security review remain open. No production deployment, production D1 writes/migrations, secrets changes or real-money tests.


## Native reconciliation and risk review queue — 13 December 2026

- Added native Owner review queues for Reconciliation, Bank Reconciliation, Risk & Fraud Rules and Fraud Review Queue.
- Reconciliation cards expose transaction/merchant/reason/amount context, search and the existing audited Investigate / Resolve / Ignore actions. Each action requires a non-empty audit note and posts to the existing `/api/admin/reconciliation/{id}/{action}` endpoint.
- Risk cards expose open risk flags with search and existing Mark reviewed / Dismiss actions through `/api/admin/risk-flags/{id}/{action}`; both require an audit note.
- Queue actions use the Owner session refresh path and refresh the list after success. They do not assert bank settlement, auto-confirm a payment or modify customer funds.
- Source commit: `0496174b1e4bb92e52042173197ef1584ba31187`.
- Build/test verification for this exact commit is pending; previous verified APK #262 does not contain these latest review queue changes.
