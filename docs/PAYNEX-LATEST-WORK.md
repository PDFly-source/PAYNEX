> **Historical record.** This document preserves the state as it was written at the time.
> It is not current status. For current verified status see
> `docs/POST-MERGE-STATUS-2026-12-11.md`.

# PAYNEX — Latest Work and Decision Log
**Last updated:** 10 December 2026  
**Repository:** [PDFly-source/PAYNEX](https://github.com/PDFly-source/PAYNEX)  
**Main commit reviewed:** `35c70837c5c2bb41b51cad20b02e7f6bfa9a0bbc`

This log consolidates the supplied agent reports and the user's explicit decisions. It separates completed work, reported deployment evidence, outstanding tasks and decisions still needed.

## Production release incident - 11 December 2026

Merging PR #60 released production without approval at 10:03:40Z from `7f24c814af`.
The release gate matched the approval phrase inside a 64-line squash commit body that
quoted the gate's own documentation, and the `production` environment has no required
reviewers. Full record: `docs/INCIDENT-2026-12-11-PRODUCTION-GATE.md`.

Current state: production runs `7f24c814af` (behind `main`), public checkout and the CSP
collector route are live, migrations `0034`-`0036` were not applied because the
production workflow did not reference them. Corrective change: dispatch-only gate, CI
guard script with nine regression tests, and production migration coverage extended to
`0036`. Release rules: `docs/PRODUCTION-RELEASE-SAFETY.md`.

## Executive status

| Area | Status | Evidence / limitation |
| --- | --- | --- |
| Personal collection lane / migration 0031 | Implemented; earlier production deployment reported | PRs #32–#34 rollout notes |
| LocalProof premium Android UI | Merged | PR #35 → main `1a51670` |
| PR #35 staging deployment | Reported successful | Manual dispatch; 24 migration steps; health `ok:true, mode:collection-only` |
| Public checkout links / payer page | Merged | PR #36 → main `35c7083` |
| PR #36 staging deployment | Reported successful | Migration 0032 + table verify, Worker, tests and GitHub Pages |
| Public checkout staging smoke tests | PASS | Payer page served; bogus token → `link_not_found`; owner route without key → `401` |
| Worker CI after PR #36 | PASS | Run #851; PR #36 reports 219 passing tests |
| PR #36 production deployment | Not confirmed | Production remains guarded; manual dispatch/approval required |
| Owner dashboard for orders/unmatched/sweep | Open | Not a complete screen yet |
| Daily sweep automation | Open | 12-hour reminder field is not automation |
| Android physical-device validation | Open | Debug APK CI is not device testing |
| Credential rotation | Open / security priority | Old merchant key and Cloudflare token flagged in report |
| ₹2.02 bookkeeping decision | Waiting for owner | Two ₹1.01 credits; no LocalProof observation |
| Old PR triage | Waiting for fresh inventory and owner decision | Historical report mentioned 11 open PRs |

## 1. Chronological record of user instructions and agent outcomes

### PR #35 — LocalProof UI

**Agent asked:** PR #35 was open, mergeable and checks were green; asked user to say “merge” before merging, following the user's standing approval rule.

**User instruction:** “Merge and deployed”.

**Agent-reported outcome:**
- PR #35 merged to `main` at `1a51670`.
- PAYNEX worker tests succeeded.
- PR #35 changed only `android/**`, so the normal staging path filter did not automatically run.
- Agent manually dispatched `Deploy PAYNEX Staging API`.
- Staging deploy reported 24 migration steps, Worker deployment and health smoke test green.
- Staging health: `{"ok":true,"mode":"collection-only"}`.
- Production was reported healthy; this does not mean PR #35 was deployed to production.
- Both PAYNEX documents were reported updated after this deployment.

### User asked what remained

**User instruction:** “Atiya ki ki koribo ase” (what remains now?).

**Agent's reported backlog at that time:**
1. Public checkout path so payer websites/apps can create orders without exposing merchant key.
2. Owner dashboard for orders, unmatched credits and sweep status.
3. Sweep automation; the current 12-hour reminder field was not an automatic bank transfer/sweep.
4. Install the newest Android debug APK instead of the older v0.2.0 build.
5. Decide how to account for two real ₹1.01 payments (₹2.02 total) that were not recorded after a package-name issue.
6. Review 11 old PRs from 28 Nov–1 Dec; #15/#16 were reported as same-branch duplicates and #31 overlapped LocalProof work.
7. Rotate the old `pn_live_...` merchant key and Cloudflare token. The report says the merchant key had been pasted into a phone.

The agent also said it could not find `paynex_api_key.txt` in its sandbox, so it could not inspect live orders, unmatched credits or devices. No live API account inspection should be inferred from that report.

### User asked to continue

**User instruction:** “Continue kora and complete kora”.

**Agent-reported outcome:**
- Public checkout path implemented and PR #36 opened.
- Fixed-amount checkout link minted by the owner; amount and customer reference are fixed server-side.
- Payer page uses `dashboard/pay.html?t=token`.
- Public path cannot choose arbitrary amount or confirm payment.
- 219 Worker tests reported passing, including 11 new tests.
- Migration 0032 was applied twice against scratch SQLite and reported idempotent.
- Agent waited for explicit merge approval, following the standing rule.

### PR #36 — public checkout

**User instruction:** “Merge and all 2 docs update o koriba”.

**Agent-reported outcome:**
- PR #36 merged to `main` at `35c7083`.
- Push triggered staging because Worker files were changed.
- Migration 0032 and table verification succeeded.
- Staging Worker deploy and health smoke test succeeded.
- Worker tests and GitHub Pages deploy succeeded.
- Live staging checks: payer page served; invalid token returned `link_not_found`; owner route without key returned `401`.
- Public sharing URL is `/pay?t=<token>`; the report says Cloudflare redirects `/pay.html` to `/pay`.
- Production release remained guarded and requires manual dispatch/approval.
- Agent reported updating both handover and latest-work documents.

## 2. Implementation details now in main

### Personal collection lane

- Owner saves personal UPI profile with risk acknowledgement and configured caps.
- Order creation reserves a unique payable amount using a paise offset.
- Exact amount, direction and observation time are used for matching.
- Valid signed credit observation can produce `observed_paid`.
- Only owner attestation after seeing the actual credit can produce `confirmed`.
- `bank_verified` remains false.

### LocalProof Android — PR #35

- Premium dark PAYNEX design language.
- Connection, Consent, Observation scope, Device and Diagnostics cards.
- Adaptive launcher icon and app theme.
- Merchant API key encrypted using Android Keystore; private signing key retained by Android Keystore.
- Consent gate remains before notification access.
- Notification body is parsed locally; only minimised structured metadata is uploaded.
- CI builds the debug APK; physical-device tests remain open.

### Public checkout — PR #36

Owner routes:
- `POST /api/v1/personal/checkout-links`
- `GET /api/v1/personal/checkout-links`
- `DELETE /api/v1/personal/checkout-links/{id}`

Public routes:
- `GET /api/v1/personal/public/checkout/{token}`
- `POST /api/v1/personal/public/checkout/{token}/orders`
- `GET /api/v1/personal/public/orders/{public_token}`

Payer UI:
- `dashboard/pay.html?t={token}`
- Public user cannot select amount or customer reference.
- Link use count is atomically reserved; failed order creation releases the reservation.
- Public response is token-scoped and omits internal identifiers.
- Public payer cannot attest/confirm a payment.

## 3. Remaining work — current priority

### P0 — production release verification

PR #36 staging deployment is reported successful, but production is still guarded. Confirm the actual production workflow, migration 0032 in production D1, Worker deployment, GitHub Pages payer page and post-release smoke tests. Do not bypass the explicit production approval gate.

### P1 — owner dashboard

Implement a usable owner dashboard with:
- Orders, statuses and event timeline.
- Unmatched credit observations and safe manual review.
- Checkout links, expiry, remaining uses and disable action.
- LocalProof paired devices and revocation.
- Sweep status, due reminders and failure visibility.

### P1 — daily sweep automation

Build a genuine reminder/automation with delivery status and owner acknowledgement. Existing 12-hour reminder field alone is not automation. Do not claim automated bank transfer or movement of funds without an authorised banking integration.

### P1 — Android physical validation

Install the latest `android-debug-apk`, not the old v0.2.0 APK referenced by the report. Test consent, notification permission, exact package allowlist, parsing, signatures, duplicate notifications, revocation, battery restrictions and offline/network recovery.

### P1 — rotate potentially exposed credentials

The report flags an old `pn_live_...` merchant key and Cloudflare token, and says the merchant key was pasted into a phone. Rotate both through secure provider controls, update only required secrets, and verify old values are rejected. Never paste credentials into chat or documentation. No credential has been rotated as part of this documentation update.

### P1 — review old PRs

The earlier agent report mentioned 11 open PRs (28 Nov–1 Dec):
- #15 and #16 reportedly share branch `feature/pay-nex-10-system-foundation`.
- #31 reportedly overlaps the LocalProof Android work now merged through #35.

This is not a current live inventory. Fetch current PR state and compare diffs before recommending merge/close. PR #35 and #36 are already merged. No old PR was merged or closed as part of this documentation update.

### P2 — two unrecorded ₹1.01 credits (₹2.02 total)

The agent report says two actual ₹1.01 credits reached the owner's account before the package name was corrected. They have no LocalProof observation and cannot be automatically matched.

- Do not invent observations or auto-match them.
- Do not create confirmed payment orders without evidence and owner review.
- If the owner chooses manual accounting, keep it clearly labelled as a manual reconciliation note and preserve bank statement evidence privately.
- **Owner decision still pending:** whether to create a manual bookkeeping record for the two credits.

## 4. Explicit decisions still required

1. **₹2.02:** Should the two real ₹1.01 credits be recorded as a manual reconciliation/bookkeeping entry (not as LocalProof-verified payments)?
2. **Old PRs:** After a fresh live inventory and diff review, should duplicate/overlapping PRs be closed, or are any to be retained/merged?
3. **Production:** When the guarded release checks are ready, the required production approval must still be explicitly provided. A previous “merge” instruction for PR #36 is not automatic approval for a later production release.

## 5. Safety and release constraints

- Customer funds are not held, pooled or settled by PAYNEX.
- LocalProof notification is an unverified observation, never bank confirmation.
- Do not trust screenshots, typed UTRs, redirects or payer claims as proof.
- Keep personal collection caps and allowlist restrictions.
- Personal UPI use for repeated commercial collections can carry bank/account risk.
- Never expose merchant keys in payer-facing browser code, Android source or public URLs.
- Apply and verify D1 migrations before deploying Worker code that depends on them.
- Staging success is not production deployment.

## 6. Related documents

- [Project handover](PAYNEX-HANDOVER.md)
- [Personal Collection Mode](PERSONAL-COLLECTION-MODE.md)
- [LocalProof status](LOCALPROOF-STATUS.md)


### Staging integration and scheduled-sweep follow-up — 10 December 2026

The post-merge staging deployment workflow **48548429871** completed successfully on main commit `94533f7a378b2081e872dedfa1dd8da949c02d16`. Its job uploaded the `/personal.html` asset to the staging Worker, deployed `paynex-api-v2-staging` version `26ddde5b-6f96-4877-bf33-7fccf250b51f`, and passed the staging `/health` contract check (`ok:true`, `mode:collection-only`, `pending_until_authorised_verification`). The production guarded workflow from the same main push was **skipped**.

The staging environment's configured cron was found to be monthly-only (`0 2 1 * *`), so the new personal sweep could not be verified on a minute cadence. PR #44 (`fix/staging-sweep-cron`) changes only the staging Wrangler cron to include `* * * * *` while retaining the monthly invoice cron. This is a staging-only configuration change; it does not deploy production or alter payment records. PR #44 CI is running and must pass before the change can be merged/deployed.

The owner console static asset is confirmed uploaded to the staging Worker by the deployment log. A full authenticated owner-dashboard browser/API flow and live scheduled-sweep execution have not yet been evidenced; do not treat asset upload and health check as those end-to-end tests.

The GitHub Pages deployment workflow for the documentation branch completed its build job, but the deploy job was skipped for the non-main branch. The canonical Pages site was not changed by that docs branch workflow.



### Final staging sweep-cron integration and CI verification — 10 December 2026

PR #44 (`fix/staging-sweep-cron`) merged into `main` as `679981303f10a80f39d934eada23a474962dd8ba`. It enables minute-level cron only under `[env.staging.triggers]`, retaining the monthly invoice schedule. Production cron configuration was not changed by this PR.

Staging deployment workflow **48554344679** completed successfully from the merged main commit. All staging migrations completed, including LocalProof schema and personal collection / public checkout schema verification; the staging Worker deployed and the workflow health + pending-only payment policy smoke-test step passed. Cloudflare reports staging Worker version **99**, version ID `f1bf506f-1a8e-43c8-9cdc-893a1507ffa3`, deployment ID `6063a3f2-559a-47be-be79-7f4940374b22`, created `2026-12-10T13:17:17Z`. Script handlers include `fetch` and `scheduled`.

Read-only staging D1 counts: `personal_collection_profiles=0`, enabled profiles `0`, `personal_sweep_runs=0`, `personal_sweep_reminders=0`, `personal_collection_orders=0`. Therefore the scheduled handler is deployed, but there is no staging merchant profile to produce a live sweep run/reminder. End-to-end scheduled reminder execution remains unverified until a legitimate staging profile and due test data exist. No payment/order rows were inserted or modified.

Main CI workflow **48554344688** completed successfully on main SHA `679981303f10a80f39d934eada23a474962dd8ba`: Worker regression test job passed; Android job passed `:app:testDebugUnitTest` and `:app:assembleDebug`; APK artifact `paynex-localproof-debug-apk` uploaded (2,591,614 bytes; SHA-256 `3addebb5e192c1d6de59524257b6dec385829bdb2aedea910602296215f928e9`). CI/unit-test evidence only; emulator and physical-device verification remain outstanding.

GitHub Pages workflow **48554344630** completed both build and deploy jobs successfully. This was an automatic Pages deployment; PR #44 changed only staging Wrangler cron configuration, not dashboard source. The guarded production Worker workflow **48554344683** completed as `skipped`; production Worker and production D1 were not deployed or migrated.

Documentation PR #43 remains open for review. Its branch's Pages deploy job was skipped; merging it to main may trigger another GitHub Pages deployment. Credential rotation, physical Android testing, old PR cleanup, and the historical ₹2.02 bookkeeping decision remain outstanding. No credentials were rotated and no ₹2.02 bookkeeping entries were created.


### Physical-device validation and PR #46 — 10 December 2026

The user confirmed that all three LocalProof checks were completed successfully on a physical Android device after installing the PR #46 debug APK:

- **Notification access:** incoming notifications were detected by LocalProof.
- **Battery/background delivery:** after removing battery-optimization restrictions, background delivery worked.
- **Offline retry:** while network connectivity was unavailable, the observation was queued; after connectivity returned, retry/delivery succeeded.

**Evidence classification:** these are user-confirmed physical-device results, not telemetry independently collected by CI or by this repository integration. The checks validate notification detection, background delivery and retry behavior only. They do not prove bank settlement or authorize payment confirmation. LocalProof remains an observation source; owner verification remains the only confirmation authority and `bank_verified` remains false.

PR #46 (`feat/android: harden LocalProof parsing and background delivery UX`) was open at the time of this pass and has since been merged; the paragraph below is the historical record of that review window. Head commit: see the live PR branch; this document intentionally avoids pinning a moving branch SHA. GitHub Actions run **48575329604** completed successfully:
- `worker-tests`: PASS, including Worker/auth syntax, local D1 migration validation and Worker tests.
- `android-debug-apk`: PASS, including `:app:testDebugUnitTest`, `:app:assembleDebug` and APK artifact upload.

The PR has no submitted review yet. The physical-device results are now recorded as user-confirmed evidence; do not mislabel them as automated CI tests. Production deployment was not performed. Keep PR #46 unmerged until review/approval is complete.


### Post-production release verification — 10 December 2026

The guarded production release of `3ac39fe51d589cbb09c23815a622ef4527079995` (PR #47, run 48608712190) completed all 35 steps. Operational verification afterwards is recorded in `docs/POST-RELEASE-VERIFICATION-20261210.md`, with the restore procedure in `docs/RESTORE-RUNBOOK.md`.

Summary of verified evidence: Worker suite **234/234 pass** locally and CI green on the release commit; migration `0033` applied and idempotent on re-apply; production D1 read-only checks show both sweep tables, one `completed` scheduled sweep run at `2026-12-10 17:51:26`, zero duplicate reminder dedupe keys, zero overdue pending personal orders and zero sweep audit rows claiming `bank_verified:true`; the sweep code path was executed against an isolated copy of the production backup and correctly expired a stale order, raised two reminders once per day, deduplicated on re-run, recorded a forced failure without moving `last_sweep_at`, and never changed `transactions` or confirmed an order; the release backup was restored and forward-migrated in isolation with integrity ok and no row loss; public routes reject unknown tokens, malformed tokens and caller-supplied amounts while `/api/config` stays redacted and Phase C stays locked.

PR #46 (LocalProof parser hardening, `parser_version android-0.3.1`) and PR #22 (admin merchant portal links) are merged. As of 11 December 2026 the open pull request inventory is **13 PRs**: #53 (documentation bundle, base `f34ce91c15`, unmerged), #43 and #39 (superseded documentation that now conflict with `main`), #31 (draft native owner app, needs an owner scope decision) and the stale drafts #16, #15, #13, #12, #11, #10, #9, #7 and #6. Nothing else is open.

Still owner-executed or externally blocked: authenticated dashboard journeys, a real public checkout payment with owner verification, merchant-account journeys, a physical-device LocalProof run against the post-release Worker including device revocation, a legitimate staging personal lane for live staging sweep evidence, credential rotation, and the native owner app decision. Automatic bank verification remains unavailable by design (`PROVIDER_ADAPTERS` is empty, Phase C hard-locked); LocalProof can only produce `observed_paid`, never `confirmed`.


### Live staging sweep and public checkout execution — 10 December 2026

Run 48616811876 (`Ops - staging personal lane sweep and public checkout e2e`) completed every step against staging only, with deterministic fixture rows removed by an `always()` cleanup step (`fixture_rows: 0` afterwards). The staging minute cron picked up a due fixture lane and recorded a `completed` run with `expired_orders=1`, `reminders_created=1`, the expired order moved to `expired`, one `pending_orders` reminder and `last_sweep_at` updated; a second forced sweep the same UTC day produced `runs=2`, `reminders_created` total still `1` and zero duplicate dedupe keys. The unauthenticated public checkout path was exercised live: live link read 200 `available:true`; order creation returned 201 with the server-fixed `payable_amount_minor 25001` while caller-supplied amounts of 1 were ignored; the status endpoint returned `pending`/"Waiting for payment" with `bank_verified:false` and no merchant id or customer reference; disabled and expired links returned 410 and an unknown token 404; the fourth attempt on a three-use link returned 410 `link_exhausted`. A real payer transfer, the `observed_paid`/`confirmed` transitions and owner attestation remain unverified because they need a genuine payment and the owner's session.

### PR #54 merge, read-only audit guard, and post-merge state — 11 December 2026

**SHA convention.** `63e2cf6cee` is the last code-affecting commit. The documentation reconciliation carrying this section is docs-only commit `64b9c93`; later `docs:` commits move the branch SHA without changing code or deployment state.

**Merged.** PR #54 (`ops+docs: read-only audit SQL guard, pinned wrangler, convention-risk note, post-merge SHA refresh`) was reviewed and squashed into `main` at **`63e2cf6cee347548c37e1d8f556d94e285e65cb8`** on 11 December 2026, from PR head `0e3879d80fce6daf17b20f1b0fd3cba1791a65cc` (2 commits, 5 files, +106/−6). Previous main: `2b0fe9e384df15cec79465a4a4b8046914732410` (PR #50, carrying #51 and #52). PR #53 was left open and unmerged, and no other PR was touched.

**What changed.** `.github/workflows/ops-d1-readonly-verification.yml` and `.github/workflows/ops-ledger-readonly-audit.yml` gained an identical `q()` guard and now call `npx wrangler@4.173.0` instead of an unpinned `npx wrangler`; `docs/OPS-READONLY-AUDIT.md` is new; `docs/HANDOVER.md` and `docs/LATEST-WORK.md` received SHA corrections. No Worker source, migration, dashboard asset or dependency file changed.

**Guard verification (executed, not just read).** Both `q()` functions were extracted from the workflow files at the PR head and run against 15 statements each, with `npx` stubbed. Allowed: `SELECT 1`, leading-whitespace lowercase `select`, and a nested `SELECT … IN (SELECT …)`. Refused: trailing `;`, `SELECT 1; DROP TABLE merchants`, `WITH x AS (SELECT 1) DELETE FROM merchants`, `WITH x AS (SELECT 1) SELECT * FROM x`, `UPDATE`, `DELETE`, `INSERT`, `PRAGMA table_info(...)`, `DROP TABLE`, `ATTACH DATABASE`, a comment-prefixed `SELECT`, and a `SELECT` containing the word `delete` inside a string literal (a deliberate false positive). 15/15 matched expectations in both workflows. `wrangler@4.173.0` resolves on the npm registry.

**Post-merge CI on `63e2cf6`.** Run 48723822157 (`PAYNEX worker tests`): Worker test job PASS; Android job FAILED on attempt 1 with Maven Central HTTP 429 (registry rate limit, GitHub cache service also unavailable) and PASSED on attempt 2. Run 48723822112 (`Deploy PAYNEX GitHub Pages`): PASS. Run 48723822158 (`Deploy PAYNEX production (guarded)`): SKIPPED, because no `DEPLOY-PRODUCTION` authorization was present.

**Deployment state, stated separately.**

| Environment | What it serves | Evidence |
| --- | --- | --- |
| Production | Release commit `3ac39fe5`, run 48608712190; Cloudflare deployment `b00bbdef-ffd8-4601-895b-64cd5d187165`, created `2026-12-10T17:51:14Z` | Unchanged by PR #54; the guarded workflow was skipped |
| Staging | Cloudflare deployment `df0e0e0b-977d-488b-b9a8-369c733462bc`, created `2026-12-11T04:24:54Z` | PR #54 touched no `worker/**` or `dashboard/**` path, so no staging deploy ran |
| `main` | `63e2cf6cee347548c37e1d8f556d94e285e65cb8` | Contains PR #50–#54; ahead of both environments |

**Still open and unmerged:** PR #53. It is the only place where `docs/OWNER-ACTION-CHECKLIST.md`, `docs/SECURITY-REMEDIATION-PROPOSAL.md`, `docs/PROD-STAGING-DIFFERENCE-AND-RELEASE-PLAN.md` and `docs/PR-REVIEW-20261211.md` exist, so those four documents are absent from `main` until the owner decides.

**New finding, not fixed.** The four deploy workflows (`deploy-production.yml`, `deploy-staging.yml`, `deploy-v2-staging.yml`, `deploy-worker.yml`) still call `npx wrangler d1 execute` without a version pin. PR #54 pinned only the two audit workflows, which matches its stated scope, but a wrangler minor release can still change `d1 execute` behaviour under a production-facing release workflow. Recommended follow-up: pin the deploy workflows to `4.173.0` in a separate approved change, with a staging run first.

### Staging completion: migrations, F3 authenticated verification, CSP collector — 11 December 2026

Code state `4f4c63bed9` (PR #58). Staging Cloudflare deployment `7f4b0847-b905-439f-b190-a02c709aba48`, created `2026-12-11T07:10:39Z`
(run 48734055101, `Deploy PAYNEX Staging API`, SUCCESS). Production Cloudflare deployment
`b00bbdef-ffd8-4601-895b-64cd5d187165`, created `2026-12-10T17:51:14Z`, release commit `3ac39fe5`:
**unchanged**.

| Check | Result | Evidence |
| --- | --- | --- |
| Staging migration 0033 | PASS | `personal_sweep_runs` present in staging D1 |
| Staging migration 0034 | PASS | `idx_rate_limits_window_started_at` present |
| Staging migration 0035 | PASS | `admin_sessions` present, 9 columns |
| Staging migration 0036 (`csp_reports`) | NOT APPLIED | Code is in open PR #60 |
| F3 authenticated matrix | PASS 24/24 | see the table below |
| Worker suite | PASS 262/262 | `npm test` in `worker/` |
| Migration tracking check | PASS 36 files | `node scripts/check-migrations.mjs` |
| Production deploy in this pass | NONE | guarded workflow not dispatched |

The authenticated F3 matrix was executed against staging only, using the admin secret from the runtime
secret store. The key was never printed, logged, written to a file or included in any artefact.

| # | Check | Expected | Observed |
| --- | --- | --- | --- |
| 1 | `/health` unauthenticated | 200 | 200, `ok:true` |
| 2 | Session list without a cookie | 401 | 401 |
| 3 | Cross-origin `key-login` | 403 | 403 "A same-origin request is required." |
| 4 | Admin login (A) | 200 | 200, `authenticated:true` |
| 5 | Cookie shape | `__Host-`, HttpOnly, Secure, SameSite=Strict, Max-Age, 3-part payload | all present |
| 6 | `GET /api/admin/session` | 200 | 200, `auth_method:secret_key` |
| 7 | Session listing | 1 row, `current_session_tracked:true` | 1 row, 1 active, tracked |
| 8 | Second-browser login (B) | 200 | 200 |
| 9 | Listing shows two sessions | 2 active | 2 active |
| 10 | Revoke B by id | 200 `revoked:true` | 200, `revoked:true` |
| 11 | Revoked cookie B | 401 | 401 |
| 12 | Caller A unaffected | 200 | 200 |
| 13 | Pre-migration cookie (valid signature, no row) | 401 | 401 |
| 14 | Expired cookie | 401 | 401 |
| 15 | Forged signature | 401 | 401 |
| 16 | Forged nonce with reused signature | 401 | 401 |
| 17 | Cross-origin `revoke-all` | 403 | 403 |
| 18 | Forced re-login (C) | 200 | 200 |
| 19 | `revoke-all?keep_current=1` | 200, others revoked, caller kept | `revoked:1`, `kept_current:true` |
| 20 | Current session after revoke-all | 200 | 200 |
| 21 | Other session after revoke-all | 401 | 401 |
| 22 | Logout | 200 | 200, `ok:true` |
| 23 | Logged-out cookie | 401 | 401 |
| 24 | Final listing | active 1, revoked 3 | rows 4, active 1, revoked 3 |

Read-only staging D1 confirms the audit trail: session rows carry `revoked_reason` values `admin_revoked`,
`logout` and `revoked_all`; `admin.sessions.revoked_all` appears once in `audit_logs`; `nonce_hash` is 64 hex
characters, so no raw nonce is stored and a database read cannot reconstruct a cookie.

**Session expiry, stated precisely.** Expiry is verified at the signature layer: a correctly signed cookie
whose `expires` value is in the past is rejected with 401. The 8-hour *row* expiry (`expires_at` in
`admin_sessions`) is **NOT TESTED**, because proving it requires waiting eight hours or a clock change. Do
not describe it as verified.

**CSP report collector.** Implemented in PR #60 (`POST /api/csp-report`, report-only, 8 KiB bound, 60/minute
per hashed address, allowlisted fields, 14-day retention, 13 tests). It is **not deployed**, so no live
staging report has been collected and none is claimed. Enforcement is unchanged: the policy remains
report-only.

**Migration workflow correction.** PR #59 adds migrations 0033, 0034 and 0035 to `deploy-worker.yml` in order
and adds `scripts/check-migrations.mjs`, which fails when a migration is untracked, when the staging deployer
skips or reorders one, when a staging workflow points at production, or when the production workflow loses its
`DEPLOY-PRODUCTION` gate or gains a staging reference.

## PR #65 final security hardening - 11 December 2026

Branch `fix/production-gate-dispatch-only`, PR #65 (open, not merged). This pass closes
the remaining review findings. Nothing was deployed, dispatched, migrated, rolled back or
merged, and no secret was read, printed or changed.

**Credentials on every migration step.** The `0033`, `0034` and `0035` steps in
`deploy-production.yml` ran remote `wrangler d1 execute` commands with no step-level
`CLOUDFLARE_API_TOKEN`, so the release would have failed authentication *after* the D1
backup and the earlier migrations had already touched production. All three now carry the
same step-level mapping as every other remote step. `scripts/check-production-gate.mjs`
now audits the whole workflow: every remote `d1 execute`, `d1 export` or `deploy` step
must map `CLOUDFLARE_API_TOKEN` to a `secrets.*` reference, must not echo it, and must not
enable shell xtrace around it.

**The gate is structural, not textual.** The previous checker searched the workflow text,
so a comment mentioning `contains()` could trip it and a `run:` script echoing the
confirmation phrase could satisfy it. `scripts/lib/workflow-yaml.mjs` is a small strict
YAML subset parser (block maps, block sequences, block scalars, flow collections, quoted
scalars) that refuses anchors, tags, tab indentation, duplicate keys and multiple
documents. `scripts/check-production-gate.mjs` now reads the parsed trigger map, the
`workflow_dispatch` inputs, the one job that actually runs `wrangler deploy`, that job's
`if:` conjunction and its `environment`. An unreadable workflow is reported unsafe rather
than assumed safe.

**The synthetic fixture false positive is fixed.** The old `SAFE` fixture passed while
enforcing neither `github.event_name == 'workflow_dispatch'` nor
`github.ref == 'refs/heads/main'`. The gate now requires both as top-level conjuncts of
the release job's condition, rejects any `||`, and rejects a comparison against a
different event or branch.

**Production migration coverage is enforced.** `scripts/check-migrations.mjs` now requires
every migration from `0033` upwards in `deploy-production.yml` exactly once and in
ascending order, requires any skipped older migration to be a documented entry in
`PRODUCTION_LEGACY_EXCEPTIONS`, requires the production workflow to verify
`personal_sweep_runs`, `personal_sweep_reminders`,
`idx_rate_limits_window_started_at`, `admin_sessions` and `csp_reports` with read-only
schema queries, and rejects `--local` or any staging target inside the production path.

**Local-only migration validation.** A new CI step applies `0033`-`0036` twice against
local D1 and asserts the resulting tables, indexes and columns. All four migrations are
additive (`CREATE ... IF NOT EXISTS`), `0034` depends on the `rate_limits` table from
`0004`, and `0033` references `merchants(id)` without needing rows to exist. No remote D1
connection was made at any point.

**Test counts.** Worker suite 343/343 passing (292 before this pass). Gate regression
tests 36, migration-coverage tests 14, parser tests 10.

## PR #65 final two regression fixes - 11 December 2026

Follow-up commit on `fix/production-gate-dispatch-only`, PR #65 still open and unmerged.
No deployment, dispatch, remote D1 access, migration, rollback, secret operation,
environment change, payment, key change, merge or PR closure.

**OAuth input type enforcement.** `scripts/check-production-gate.mjs` now requires
`google_oauth_redirect_ready` to be a required `type: boolean` input whose default is
`false` or absent. `type: string`, a missing `type`, `default: true`, `default: 'true'`
and `required: false` are each rejected with their own message. The release job's
condition must compare explicitly (`inputs.google_oauth_redirect_ready == true`); a bare
truthy reference is rejected, because a string-typed input makes any non-empty value
(including `"false"`) truthy. The production workflow's condition was made explicit.

**Executable-only migration evidence.** `scripts/check-migrations.mjs` now parses every
workflow and reads only the `run:` scripts its runner would execute, with shell comments
stripped. A migration counts as applied only when a `d1 execute ... --file=migrations/…`
command names it, and a schema object counts as verified only by an executable read-only
`SELECT` against `sqlite_master` or `pragma_table_info` that names it. A filename or
object appearing only in a YAML comment, a step name, a job name, an `env:` value, an
`echo` or documentation no longer satisfies any rule. The production and staging
separation, ascending-order, exactly-once, legacy-exception and schema-object rules are
unchanged. `worker/package.json` is read as JSON and only its `scripts` values count.

**Tests.** Gate tests 48 (was 36), migration-coverage tests 20 (was 14), parser tests 10.
Worker suite 361 passing. New negative cases include: a migration filename only in a
comment, only in a step name, only in an `echo`; a schema object only in a comment and
only in a step name; a new migration mentioned only in a comment; and every rejected OAuth
input configuration.

## Master completion and production safety pass - 11 December 2026

Branch `fix/production-gate-dispatch-only`, PR #65 open and unmerged. No deployment,
dispatch, rollback, remote D1 access, migration, secret operation, environment change,
payment, key change, merge or PR closure. Full current-state summary:
`docs/LATEST-WORK-REPORT.md`.

- Baseline: PR #65 head `726864a`, 3 commits, 12 files, `mergeable_state: clean`; `main`
  at `b32ab2ab69`.
- Gate, credential and migration-checker properties re-verified file by file; no defect
  found in the eight reviewed files.
- New checker rule: unguarded `ALTER TABLE ... ADD COLUMN` migrations that production
  applies must be guarded by a probe naming the table and column. 8 statements detected,
  5 in the release path, all guarded. 2 regression tests added.
- Migration idempotency audit 0009-0036 completed on local D1 only:
  `docs/MIGRATION-IDEMPOTENCY-AUDIT.md`. 24 self-idempotent, 4 repeat-safe behind guards,
  1 backfill verified with data; schema hash and row counts identical after a guarded
  re-run.
- Incident: a second unauthorized production run (`48759959419`, `fba46469cc`) confirmed;
  deployed Worker version `f20ebc20-834b-4230-8b1d-c1501e1815ec`; migrations 0009-0033
  applied, 0034-0036 not.
- `production` environment verified unprotected: no protection rules, admin bypass on, no
  branch policy. Owner action required; not attempted.
- Production probed read-only: health 200 `ok:true, mode:collection-only`, dashboard 200,
  public site 200, production 3 commits behind `main`.
- Documents added: `docs/LATEST-WORK-REPORT.md`,
  `docs/MIGRATION-IDEMPOTENCY-AUDIT.md`, `docs/OWNER-ACCEPTANCE-CHECKLIST.md`,
  `docs/PRODUCTION-READINESS-REPORT.md`.

## 11 December 2026 - final owner-blocker completion pass

Commit `d627c8167` (PR #65 head) was re-audited read-only. Nothing was deployed,
dispatched, merged, closed, rolled back, migrated, keyed, permitted or paid.

1. **PR #65 recheck.** 4 commits, 17 files, +2761/-67, `mergeable: true`,
   `mergeable_state: clean`, base `b32ab2ab69` identical to `main`. CI at `d627c816`:
   `build`, `worker-tests`, `android-debug-apk` success, `deploy` skipped. 0 reviews.
2. **Independent re-verification.** Gate checker PASS, migration checker PASS (36 files,
   highest `0036`, 5 verified objects, 8 column guards), wrangler pin PASS (136 at
   `4.173.0`), worker suite **363/363** on Node 20.20.2 after `npm install`. The earlier
   claim is now reproduced rather than repeated.
3. **Environment protection.** `production`: `protection_rules: []`,
   `can_admins_bypass: true`, `deployment_branch_policy: null`. `main`: not protected, zero
   rulesets. Collaborators: one. Consequence: required reviewers cannot be satisfied
   without a second GitHub account, and with one account plus prevent-self-review the
   release becomes unapprovable. Documented as a decision with two honest options.
4. **Read-only production D1 access - solved without secrets.** The release workflow
   already uploads a pre-change D1 export. Artifact `16509586420` from run `48760007539`
   (exported `10:05:33Z`) was downloaded through the GitHub API and analysed. Production:
   71 tables, 70 indexes, 9 triggers, 114 rows; `0034`-`0036` objects absent; all four
   guarded columns present; `provider_events` missing; no `d1_migrations` ledger exists.
   Report: `docs/PROD-REPO-MIGRATION-RECONCILIATION.md`.
5. **Preflight checklist.** `docs/RELEASE-PREFLIGHT-CHECKLIST.md` covers commit and PR
   state, Worker version `f20ebc20-834b-4230-8b1d-c1501e1815ec`, Pages `b32ab2ab6`
   (deployment `8468179042`), migrations, checkout, authentication, CSP, rollback and
   post-release probes, with each line marked verified or not executed.
6. **PR reconciliation.** 15 open PRs inventoried with divergence and dependencies:
   #65 active and blocking; #64 superseded; #12 -> #13 -> #16 a stacked chain; #15 and #16
   duplicates of one branch; #10/#11/#12 overlapping auth work; #6/#9/#31 LocalProof;
   #39/#43/#53 superseded documentation. No state was changed.
7. **Acceptance checklist completed.** Every merchant and LocalProof item now cites the
   test or source that supports it and stays unticked, because no live merchant session,
   key creation or payment is permitted. `docs/OWNER-ACCEPTANCE-CHECKLIST.md`.
8. **Verdict.** READY FOR OWNER REVIEW, not READY FOR PRODUCTION.

## 11 December 2026 - owner scope correction (current product only)

The owner excluded future provider features from the release. Read-only inspection only;
no code, migration, provider, secret, permission or production change.

1. **Provider code audit.** Six `provider_events` references in `worker/src/index.js`
   (500, 517 in `applyPaytmStatus()`; 1386, 1405, 1421, 1431 in the signed `upi-partner`
   webhook). Each is behind disabled configuration: `PAYTM_ENABLED = "false"` in
   `worker/wrangler.toml`, absent `PAYTM_MID`/`PAYTM_MERCHANT_KEY` (poll returns
   `{checked: 0}` before querying), and `503`/`401` before the `provider_events` read on the
   partner webhook. Current checkout never creates a `paytm` transaction. Conclusion: no
   current journey can reach them.
2. **Decision.** `provider_events` is DEFERRED future scope. The earlier recommendation to
   add `0002_provider_events.sql` to the production path is withdrawn. No `0037` migration.
   No provider table, index, adapter, webhook or test is added.
3. **Migration inspection.** `0034` = index for the live rate-limit retention sweep;
   `0035` = admin session revocation (today admin auth falls back to stateless, so
   revocation is inert); `0036` = CSP report storage (today reports are dropped). All three
   are current-scope and classified REQUIRED NOW.
4. **Classification of all 36 migration files** and a coverage table for the 15 current
   priorities: `docs/CURRENT-SCOPE.md`.
5. **Documentation** updated so deferred functionality is never described as completed:
   handover, readiness report, preflight checklist, reconciliation, owner blocker, acceptance
   checklist and this log.

## Scope status

`provider_events` — DEFERRED; not required for the current PAYNEX product scope.
