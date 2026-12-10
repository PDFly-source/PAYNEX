# PAYNEX — Project Handover
**Last reviewed:** 10 December 2026  
**Repository:** [PDFly-source/PAYNEX](https://github.com/PDFly-source/PAYNEX)  
**Default branch:** `main`  
**Main commit reviewed:** `0746c1b910ca259e21495b940899371566d52996` (handover audit, 10 December 2026)

## 1. Product purpose and non-negotiable boundary

PAYNEX is a self-hosted payment collection platform built around Cloudflare Workers and D1. The current Route B / Personal Collection Mode is an owner-operated, tightly capped UPI collection lane. It is not a PSP, payment aggregator, bank feed, or custodian of customer funds.

**Core trust rule:** LocalProof observations are not bank verification. A valid signed Android observation can move an order to `observed_paid`; only the owner, after seeing the credit in their own UPI/bank app, can attest and move it to `confirmed`. This lane must continue to report `bank_verified: false`.

A bank-issued small-merchant QR remains the preferred compliant route for sustained commercial collection. Software caps do not make personal VPA commercial collection risk-free or compliant.

## 2. Repository and deployment map

| Component | Location |
| --- | --- |
| Repository | `https://github.com/PDFly-source/PAYNEX` |
| Default branch | `main` |
| Worker source | `worker/src/` |
| D1 migrations | `worker/migrations/` |
| Worker tests | `worker/test/` |
| Android LocalProof companion | `android/` |
| Dashboard and payer page | `dashboard/` |
| Personal collection spec | `docs/PERSONAL-COLLECTION-MODE.md` |
| LocalProof status | `docs/LOCALPROOF-STATUS.md` |
| This handover | `docs/PAYNEX-HANDOVER.md` |
| Latest work log | `docs/PAYNEX-LATEST-WORK.md` |
| Production Worker | `https://paynex-api.sbn50088.workers.dev` |
| Staging Worker | `https://paynex-api-v2-staging.sbn50088.workers.dev` |
| Production D1 | `paynex-db` |
| Staging D1 | `paynex-v2-staging` |

Never commit live `pn_live_...` merchant keys, Cloudflare API tokens, private signing keys, personal UPI details, bank receipts/UTRs, customer information, or device identifiers. Store secrets only in the approved secret manager; Android private keys remain in Android Keystore.

## 3. Current implementation status

### 3.1 Personal collection lane — migration 0031

- Owner-authenticated profile, allowlist, order creation/list/detail, cancellation, confirmation and reconciliation.
- Unique paise offset differentiates concurrent orders with the same base amount.
- Exact-amount credit matching uses a bounded time window and reports ambiguity instead of guessing.
- LocalProof uploads minimised signed observations; raw notification text is parsed locally and discarded.
- State progression is `pending → observed_paid → confirmed`.
- The earlier work report says migration 0031 and the personal lane were applied to staging and production during the PR #32–#34 work.

### 3.2 LocalProof Android companion — PR #35 merged and staging deployed

PR #35 was merged to `main` at `1a516707a1bd8036b8e0bc250176fbae2dbef399` on 9 December 2026.

Included:
- Premium PAYNEX dark visual system, brand header and live state pill.
- Connection, Consent, Observation scope, Device and Diagnostics cards.
- Adaptive launcher icon and app theme.
- Existing enrollment, revocation, notification access and Keystore protections retained.
- Existing CI job builds/uploads the `android-debug-apk` artifact.

The user's explicit instruction was **“Merge and deployed”**. The agent report says:
- Main Worker tests succeeded.
- A manual `Deploy PAYNEX Staging API` dispatch was run because PR #35 only changed `android/**`, outside the staging workflow path filters.
- Staging deploy reported 24 migration steps, Worker deployment and health smoke test all green.
- Staging health returned `{"ok":true,"mode":"collection-only"}`; production was reported healthy but was not redeployed by this staging operation.
- Both handover documents were updated at that time.

### 3.3 Public checkout links — PR #36 merged and staging deployed

PR #36, “public checkout links so sites can take payments without the merchant key,” was merged to `main` at `35c70837c5c2bb41b51cad20b02e7f6bfa9a0bbc`.

Implementation:
- Owner can create, list and disable a fixed-amount link.
- Amount and `customer_ref` are fixed server-side; payer cannot choose either.
- Link has a use limit and optional expiry; use reservation is atomic and released if order creation is refused.
- Public routes preview link, create an order from fixed link data, and return token-scoped payer status.
- Payer UI: `dashboard/pay.html?t={token}`; the user-facing short URL is `/pay?t={token}` (the report says Cloudflare redirects `/pay.html` to `/pay`).
- Public status omits internal merchant/customer/observation identifiers.
- No public route can attest or confirm a payment. A signed observation and owner attestation remain required.
- Migration `0032_public_checkout_links.sql` is additive/idempotent and included in staging and guarded-production workflows, with schema verification; mirrored in `worker/schema.sql`.

The user's explicit instruction was **“Merge and all 2 docs update o koriba”**. The agent report says:
- PR #36 merged at `35c7083`.
- Push triggered staging because it changed `worker/**`.
- Migration 0032 application and table verification succeeded.
- Staging Worker deploy and health smoke test succeeded.
- Worker tests and GitHub Pages deploy succeeded.
- Staging smoke tests: payer page served; bogus token returned `link_not_found`; unauthenticated owner route returned `401`.
- The production release remained guarded and required a manual dispatch/approval.

Repository evidence separately reviewed:
- Main-branch Worker workflow run #851 completed successfully.
- PR #36 reports 219 passing Worker tests, including 11 public-checkout cases.
- These CI and staging results do **not** establish that PR #36's production migration/Worker rollout has happened.

## 4. API surface

Owner-authenticated routes:

| Method | Route | Purpose |
| --- | --- | --- |
| GET / POST | `/api/v1/personal/profile` | Read / save owner profile and risk settings |
| GET / POST | `/api/v1/personal/allowlist` | List / add allowed customer references |
| DELETE | `/api/v1/personal/allowlist/{ref}` | Remove an allowed reference |
| POST | `/api/v1/personal/orders` | Create owner order |
| GET | `/api/v1/personal/orders` | List orders |
| GET | `/api/v1/personal/orders/{id}` | Read order and event timeline |
| POST | `/api/v1/personal/orders/{id}/cancel` | Cancel pending order |
| POST | `/api/v1/personal/orders/{id}/confirm` | Owner attestation after credit is visible |
| POST | `/api/v1/personal/reconcile` | Reconcile observations / stale orders |
| GET | `/api/v1/personal/unmatched` | List unmatched credit observations |
| POST | `/api/v1/personal/checkout-links` | Mint fixed-amount public link |
| GET | `/api/v1/personal/checkout-links` | List links and remaining uses |
| DELETE | `/api/v1/personal/checkout-links/{id}` | Disable link |

Public payer routes:

| Method | Route | Purpose |
| --- | --- | --- |
| GET | `/api/v1/personal/public/checkout/{token}` | Preview link |
| POST | `/api/v1/personal/public/checkout/{token}/orders` | Create order from fixed link data |
| GET | `/api/v1/personal/public/orders/{public_token}` | Read payer-safe status |

LocalProof device APIs remain under `/api/v1/localproof/`.

## 5. User decisions and instructions captured

This is the chronological record of the user's decisions from the supplied agent/user report exchange:

1. When PR #35 was ready, the agent asked for a merge instruction because the user's standing rule was to wait for explicit approval. The user replied **“Merge and deployed”**.
2. After the PR #35 staging deployment, the user asked **“Atiya ki ki koribo ase”** (what remains to do).
3. The agent identified public checkout, owner dashboard, sweep automation, Android APK installation/validation, two unrecorded ₹1.01 payments, old PR cleanup, and credential rotation as remaining topics.
4. The user instructed **“Continue kora and complete kora”**.
5. PR #36 was built and opened. The agent again waited for explicit merge approval under the user's standing rule.
6. The user replied **“Merge and all 2 docs update o koriba”**.
7. PR #36 was merged and staging deployment/smoke tests were reported successful. The user has not yet supplied a decision on the ₹2.02 bookkeeping question or the old PR cleanup strategy.

Do not interpret “Continue and complete” as blanket authorization to bypass guarded production approval, invent bookkeeping entries, or close unrelated PRs. Preserve the explicit production gate.

## 6. Outstanding work — priority order

### P0 — guarded production release verification for PR #36

**Status: verified, and the answer is "not deployed".** Read-only probes on 10 December 2026:

| Probe | Staging | Production |
| --- | --- | --- |
| `GET /health` | `ok:true, mode:collection-only` | `ok:true, mode:collection-only` |
| `GET /api/v1/personal/public/checkout/<bogus token>` | `link_not_found` | `{"error":"Unauthorised"}` |
| `GET /pay?t=bogus` | `200` | `404` |

The public checkout route and the payer page are absent from production, so production runs the pre-#36 bundle. Staging carries the PR #36 behaviour. Nothing was deployed during the audit; production still requires the explicit `DEPLOY-PRODUCTION` approval.

Remaining before a production release:
- Confirm migration 0032 in production D1 (it is applied by the guarded production workflow, which has not run for this release).
- Confirm the production Worker bundle and the GitHub Pages payer page.
- Smoke-test public preview, order creation, UPI intent, token-scoped status, and that no public route can reach `confirmed`.

### P1 — owner dashboard

Build the missing owner-facing screen for:
- Orders and their state timeline.
- Unmatched credits and safe review actions.
- Checkout link creation/list/disable and remaining uses.
- Paired LocalProof devices and revocation.
- Sweep status, next due time and clear failure states.

The agent reports that these screens are not yet complete; API endpoints alone are not a finished dashboard.

**Update 10 December 2026:** `dashboard/personal.html` is implemented and open for review as PR #37. It covers overview metrics, orders with search/filter/timeline, guarded owner confirmation (attestation checkbox only, `observed_paid` only), unmatched credits with reconciliation, checkout links with allowlist management and disable, and LocalProof device revocation. It was verified against a real local Worker and local D1 with headless Chrome, not only by inspection. It is not merged, not linked from `dashboard/index.html`, and not deployed.

### P1 — daily sweep reminder / automation

The earlier report described a 12-hour sweep reminder field, not a completed automated daily sweep.

**Update 10 December 2026:** implemented and open for review as **PR #40** (`feat(personal): scheduled sweep`), with the owner-facing tab added to the console in **PR #37**.

- Migration `0033_personal_sweep.sql` adds `personal_sweep_runs` and `personal_sweep_reminders` (additive, `CREATE IF NOT EXISTS`, mirrored into `schema.sql`).
- The every-minute cron also calls `runPersonalSweep`. One indexed query selects lanes whose `last_sweep_at + sweep_interval_hours <= now`, so an idle cron costs one read.
- Each run expires stale pending orders, re-runs the existing observation matcher, records counts and writes an `audit_logs` entry.
- Reminders are deduped per merchant, kind and UTC day through a `UNIQUE dedupe_key` and `INSERT OR IGNORE`.
- A failed run is marked `failed` and deliberately leaves `last_sweep_at` untouched, so the next cron retries. Because the due check is time-based rather than window-based, a missed cron is caught up on the next tick.
- Owner routes: `GET /api/v1/personal/sweep`, `POST /api/v1/personal/sweep/run`, `POST /api/v1/personal/sweep/reminders/{id}/acknowledge`.
- The sweep cannot confirm a payment or set `bank_verified`; it only expires and reminds.

Not included: an outbound reminder channel. Delivery is in-dashboard so nothing requires a paid provider; email or webhook delivery would be a separate decision.

### P1 — Android physical-device validation

Install the latest CI-built `android-debug-apk` (not the older v0.2.0 APK mentioned in the report) on the target Android 16 device. Test consent, notification access, package allowlisting, parsing, signature submission, duplicate events, revocation, battery restrictions and network loss/recovery. CI build success is not physical-device validation.

### P1 — security credential rotation

The supplied report says a live `pn_live_...` merchant API key and Cloudflare token are old, and that the merchant key had been pasted into a phone for some time. Treat both as potentially exposed:
- Rotate/revoke the merchant key through the proper owner/admin flow.
- Rotate the Cloudflare token through Cloudflare's secure controls.
- Update only the required GitHub Actions/Worker secrets after rotation.
- Verify old credentials no longer work.
- Never ask the user to paste secrets into chat or put them in docs, issues, commits or logs.

The report says the agent could not locate `paynex_api_key.txt` in its sandbox and therefore could not inspect live orders, unmatched items or devices. No live account inspection is claimed here.

### P1 — old pull request triage

The user-supplied report mentioned 11 old open PRs from 28 Nov–1 Dec, including:
- PRs #15 and #16 reportedly from the same `feature/pay-nex-10-system-foundation` branch (possible duplicate).
- PR #31 reportedly overlaps the now-merged LocalProof Android work in PR #35.

This is a historical report, not a fresh live PR inventory. Recheck current PR states and diffs before acting. Do not merge or close the remaining PRs without a review and an explicit decision. PR #35 and #36 are already merged.

### P2 — ₹2.02 unrecorded payments: owner decision required

The supplied report says two real ₹1.01 credits arrived before the package name was corrected, so they exist in the bank/UPI account but were not recorded by the LocalProof lane. The report says there is no observation, so they cannot be automatically matched.

- Do not fabricate LocalProof observations or mark these as automatically matched.
- Do not create confirmed PAYNEX orders without proper evidence and owner review.
- Keep a separate manual accounting note only if the owner chooses that approach, preserving actual bank statement evidence and date/reference privately.
- The user has not yet decided whether to create a manual bookkeeping record.

## 7. Risk and operating rules

- Keep the personal lane allowlist-only and retain its configured low caps.
- Do not present personal VPA collection as a merchant acquiring facility.
- Screenshots, typed UTRs, redirects, payer claims and notification text are not bank proof.
- Notifications may be delayed, duplicated, missing, spoofed or unparsable.
- LocalProof is an observation source, not a bank feed and has no chargeback protection.
- A personal VPA may be restricted by the bank if used for repeated commercial P2M activity.
- Never expose merchant API keys in browser code, Android source, public URLs or payer pages.

## 8. Deployment discipline

- PR #35 required a manual staging workflow dispatch because its Android-only file changes did not match staging path filters; the report says that staging dispatch succeeded.
- PR #36 changed Worker files and triggered staging automatically; the report says migration 0032, staging Worker, tests, Pages deploy and smoke tests passed.
- Production is separately guarded. The required release confirmation phrase recorded in project history is `DEPLOY-PRODUCTION`; do not treat staging success as production approval.
- Apply and verify D1 migrations before deploying Worker code that depends on them.
- After any production release, verify health, unauthenticated owner-route rejection, payer checkout flow and the payment state authority boundary.

## 9. Related documents

- [Personal Collection Mode](PERSONAL-COLLECTION-MODE.md)
- [LocalProof status](LOCALPROOF-STATUS.md)
- [LocalProof safety and limitations](PERSONAL-UPI-SAFETY-AND-LIMITATIONS.md)
- [Latest work log](PAYNEX-LATEST-WORK.md)

## 10. Follow-up implementation report — 10 December 2026

This section records the follow-up agent report and a read-only GitHub review performed after the original handover audit. Keep reported local test evidence distinct from checks independently queried through GitHub.

### Current review branches

As checked through the GitHub API, PRs **#37, #38, #39 and #40 are all open, unmerged, based on `main`, and reported mergeable**. No merge, PR closure, migration, staging deployment or production deployment was performed during this follow-up.

| PR | Scope | Current state |
| --- | --- | --- |
| #37 | Owner console, including the Sweep tab | Open; depends on #40 sweep API |
| #38 | Migration 0032 in documented migration scripts and CI validation | Open |
| #39 | Handover and latest-work documentation | Open; this follow-up documentation is being added to its branch |
| #40 | Scheduled personal sweep backend, migration 0033, cron and owner routes | Open |

Recommended dependency order remains **#38 → #40 → #37 → #39**. Recheck CI and mergeability immediately before any merge.

### Daily Sweep — PR #40

The submitted implementation report states:
- Migration `0033_personal_sweep.sql` adds `personal_sweep_runs` and `personal_sweep_reminders` additively and mirrors the schema into `worker/schema.sql`.
- `worker/src/personal-sweep.js` provides due-lane selection, manual/scheduled runs, stale pending-order expiry, observation rematching, reminder deduplication, run history and owner acknowledgement routes.
- The every-minute Worker cron calls `runPersonalSweep`.
- The owner console in PR #37 includes due state, interval, last run, reminders, acknowledgement, run history and a manual-run control.
- The report states 234/234 Worker tests passed, migration 0033 applied twice locally, and local Worker checks covered expiry, observed-paid preservation, reminder dedupe and acknowledgement.

GitHub independently confirms PR #40 remains open and its pull-request workflow run **48497545708** completed with conclusion **success**. This verifies the CI run status, not a production or staging deployment.

### Integration review finding — must be addressed before merge

A read-only review of the PR #40 diff identified a scheduler fairness risk:
- `runPersonalSweep` selects at most 25 due merchants.
- Failed runs deliberately leave `last_sweep_at` unchanged.
- The due query orders by `last_sweep_at` and has no retry backoff or rotating cursor.

If the same first 25 merchants repeatedly fail, they can remain at the front of the due query and delay later due merchants. Add a bounded retry/backoff or fair pagination/rotation strategy and a regression test before treating the scheduler as production-ready. The existing retry test proves that a failed lane remains due; it does not prove fairness when more than 25 lanes are due.

The report's local execution evidence has not been independently reproduced in this follow-up. No production or staging claim should be inferred from CI success.

### Still outstanding

- Merge approval for #38, #40, #37 and #39.
- Staging deployment and end-to-end verification after the dependency-ordered merges.
- Android offline queue, retry, stable duplicate suppression, Android unit/instrumentation tests and battery guidance.
- Emulator and physical Android device testing; neither is established by an APK CI artifact.
- Merchant API key and Cloudflare token rotation through secure account controls.
- Fresh review and explicit decision before closing old PRs.
- Owner decision on the historical ₹2.02 bookkeeping note; no record or confirmation was created.
- Production release remains separately guarded by the exact approval phrase `DEPLOY-PRODUCTION`.

The payment trust boundary remains unchanged: LocalProof is an observation source; only owner attestation after independently checking the account can set an order to `confirmed`; `bank_verified` remains `false`.


### Scheduler fairness follow-up — PR #41 (10 December 2026)

A focused fix was opened as **PR #41**, targeting the PR #40 feature branch so the scheduler fix can be reviewed as a dependency of the sweep implementation. It adds a 15-minute exclusion window for merchants with a recent failed sweep and deterministic ordering by last successful sweep timestamp and merchant ID. Failed lanes remain due and eligible for retry after the backoff; this does not mark them complete or alter payment states.

A regression test asserts that the scheduled query includes the failed-run exclusion window and stable ordering. GitHub Actions run **48502850728** was observed in progress at the time this note was written; do not treat the fix as validated until the run completes successfully and the integrated sweep PR is rechecked.

PR #41: https://github.com/PDFly-source/PAYNEX/pull/41


### CI correction note — PR #41

The first PR #41 workflow run **48502850728** failed at 233/234 tests. The regression test mock captured a later profile UPDATE instead of only the scheduler SELECT. The mock was corrected in commit `a900253b92f16f730ea2dd8b5dda2463cc6511b5`. A fresh workflow run for that corrective commit was not returned by the GitHub workflow lookup during this session; the fix is therefore not CI-verified. Keep PR #41 and the dependent PR #40 unmerged until fresh CI passes.


### Android LocalProof durable queue — PR #42 (10 December 2026)

A reviewable Android feature branch and **PR #42** were created: https://github.com/PDFly-source/PAYNEX/pull/42

Implementation on `feat/localproof-durable-observation-queue`:
- A bounded (100 item) device-local FIFO stores minimized observation payloads and device IDs. The queue is encrypted at rest with the existing Android Keystore AES-GCM SecretStore.
- Stable event UUIDs are derived from the source package, notification key and post time; raw notification keys are not uploaded.
- WorkManager schedules network-constrained oldest-first delivery with exponential retry and append semantics for work arriving during an active drain.
- The server's explicit duplicate-event response is treated as an idempotent acknowledgement; nonce/replay conflicts are not treated as success.
- Withdrawing consent cancels pending drain work and clears the queue; device revocation also clears the local queue. An already in-flight HTTP request may still complete.
- JUnit coverage was added for stable notification identity; CI was changed to run Android unit tests and assemble the debug APK on this branch.

**Verification status:** the first PR workflow run **48527760306** passed the Worker test job (including existing migration checks and Worker tests) but the Android build job failed. The failure detail is being investigated. A later workflow run was triggered after further fixes; do not claim Android CI is green until that run completes successfully. No emulator or physical-device test has been run. The implementation is therefore reviewable but not yet verified complete.

LocalProof remains observation-only. It cannot confirm a payment or set `bank_verified=true`.


### Follow-up status — 10 December 2026 (latest GitHub check)

- PR #42 is open against `main` for Android LocalProof durable observations. The branch uses a bounded encrypted FIFO, stable notification event IDs, WorkManager network-constrained retry with exponential backoff, duplicate-event acknowledgement, and consent/revocation queue clearing. Unit tests for stable event identity were added and the workflow invokes `testDebugUnitTest` before assembling the debug APK.
- Workflow run **48527760306** and rerun **48532775640** both passed the Worker job (syntax, D1 migrations already covered by that workflow, and Worker tests) but the Android job failed while resolving Gradle dependencies: Maven Central returned HTTP **429 Too Many Requests**. This is a dependency repository rate limit, not evidence of a Kotlin compiler failure. A new run **48542510907** on commit `9bb421847f1ad72af249e023dbac1906371d65ce` was observed in progress; final result is pending. Do not describe PR #42 as CI-green until both jobs pass on the current head.
- PR #41 targets PR #40's feature branch (it is a dependent change, not an independent `main` PR). Keep its dependency relationship intact when integrating the sweep.
- PRs #37, #38, #39, #40 and #41 remain open and unmerged at this check. No staging or production deployment was performed by this follow-up.
- No emulator or physical-device test is evidenced. Android CI/build evidence must not be described as device verification.
- Security credential rotation remains blocked on owner-controlled Cloudflare/dashboard access. The historical ₹2.02 bookkeeping item remains untouched pending owner decision.
- Production remains explicitly out of scope; do not deploy production.


### Android CI follow-up — compile defect fixed and latest run pending

The Android job in workflow run **48542510907** exposed a real Kotlin compile error in `ObservationQueue.kt`: `JSONArray` does not provide the Kotlin `any` extension. The queue duplicate scan was changed to explicit indexed `JSONArray` iteration in commit `86ed033f9e64eefeb99f1033d2ce54e00e8efb17`.

A fresh workflow run **48543979413** is now running on that exact commit. The Worker job has completed successfully, including the Worker test suite and local migration validation. The Android debug build is still running; no APK artifact or Android PASS is claimed until that job completes. PR #42 remains open and unmerged.


### Final Android CI result — PR #42 (10 December 2026)

GitHub Actions run **48543979413** completed successfully on Android PR #42 head commit `86ed033f9e64eefeb99f1033d2ce54e00e8efb17`.

- `worker-tests`: **PASS** — 219 tests, 219 passed, 0 failed; Worker syntax checks and the LocalProof/personal-lane D1 migration validation steps also passed.
- `android-debug-apk`: **PASS** — `:app:testDebugUnitTest` and `:app:assembleDebug` completed successfully; APK upload succeeded.
- Artifact: `paynex-localproof-debug-apk`, 2,591,609 bytes, SHA-256 `2236962a9a15a711a562741b1e50215237253f7ecb8306c4774f4a3560e2cef9`, expires 24 December 2026. Run: https://github.com/PDFly-source/PAYNEX/actions/runs/48543979413

This is CI/build verification only. Emulator and physical Android device testing remain outstanding. PR #42 is open and unmerged. No staging or production deployment was performed.


### Integration update — approved review stack merged (10 December 2026)

Following review and successful CI checks, the following PRs were merged into `main`:

- PR #41 scheduler fairness/backoff fix — merge commit `c1b329a190779abdb82558a43ccd6b1deb0d52d5` (squash).
- PR #38 migration 0032 script/CI validation — merge commit `9f8bde21482c076bb043c6382017968f581aa047` (squash).
- PR #42 Android LocalProof durable queue/retry — merge commit `5c853faeceedf126b2fbac9ecdb592c30675d0aa` (squash); CI run `48543979413` passed both jobs, 219/219 Worker tests and Android unit/debug APK build.
- PR #40 daily sweep automation — merge commit `f1208950f8efac99afe39d3d973828f101e97aab` (squash), after the #41 fairness fix was integrated into its branch and CI rechecked.
- PR #37 owner personal collection console — merge commit `94533f7a378b2081e872dedfa1dd8da949c02d16` (squash), after the sweep backend was merged.

PR #39 is the remaining documentation PR and is being refreshed to record these merge SHAs. The earlier chronological notes saying #41/#42 were still open are historical snapshots; this section supersedes them.

No production deployment was performed or authorized. Staging integration/deployment and end-to-end verification remain required after the merged stack. Android emulator and physical-device testing remain outstanding. Credential rotation still needs owner-controlled account access. The historical ₹2.02 bookkeeping remains untouched pending explicit owner decision.



### Current merged state — 10 December 2026

Verified GitHub main commit at the time of this update: `94533f7a378b2081e872dedfa1dd8da949c02d16`.

Merged review stack:
- PR #38 migration 0032 scripts/CI: `9f8bde21482c076bb043c6382017968f581aa047`.
- PR #41 sweep scheduler fairness/backoff: `c1b329a190779abdb82558a43ccd6b1deb0d52d5` (merged as dependency into PR #40 branch).
- PR #42 Android LocalProof encrypted durable queue, stable IDs, WorkManager retry and unit test: `5c853faeceedf126b2fbac9ecdb592c30675d0aa`.
- PR #40 Daily Sweep backend, D1 migration 0033, cron, reminders and owner acknowledgement: `f1208950f8efac99afe39d3d973828f101e97aab`.
- PR #37 Owner Personal Collection console and Sweep tab: `94533f7a378b2081e872dedfa1dd8da949c02d16`.

Android CI verification on PR #42: run `48543979413` passed both jobs; Worker tests 219/219, Android unit tests and debug APK build/upload passed. Artifact was `paynex-localproof-debug-apk` (2,591,609 bytes; SHA-256 `2236962a9a15a711a562741b1e50215237253f7ecb8306c4774f4a3560e2cef9`). This proves CI/build only; emulator and physical-device testing remain outstanding.

Still pending: staging migration/deployment and integrated end-to-end smoke tests; credential rotation using owner-controlled account access; physical Android testing; historical ₹2.02 bookkeeping decision. No payment record was fabricated. Customer funds are never held by PAYNEX; LocalProof remains observation-only and `bank_verified` remains false unless the platform's separately verified semantics change (no such change in this stack).

Production deployment was not performed. It remains separately guarded by the exact owner approval `DEPLOY-PRODUCTION`.


### Staging verification follow-up — 10 December 2026

Cloudflare read-only Worker inspection found `paynex-api-v2-staging` on deployment `9dd2bcb9-105c-46b2-b859-4c527d9d3eff`, version 98 (`26ddde5b-6f96-4877-bf33-7fccf250b51f`), deployed at 12:44:06Z. Inspection of the deployed Worker bundle confirmed the personal sweep routes, scheduled `runPersonalSweep`, failed-lane 15-minute backoff and deterministic merchant ordering, public checkout, and LocalProof handlers are present.

The staging D1 database initially lacked `personal_sweep_runs` and `personal_sweep_reminders`. The additive, idempotent SQL from `worker/migrations/0033_personal_sweep.sql` was then applied directly to the staging D1 database only. A subsequent read-only query confirmed both tables and the expected `personal_sweep_runs` columns. Existing LocalProof and personal collection tables (including checkout links/orders) were also present before the 0033 application.

This verifies the staging Worker bundle and D1 schema components separately; it does **not** establish full browser/API end-to-end smoke tests or that the deployed asset bundle includes the latest owner console. No payment rows were created or modified, no sweep was manually executed, and no production resource was accessed or deployed.


### Final staging sweep-cron integration and CI verification — 10 December 2026

PR #44 (`fix/staging-sweep-cron`) was merged into `main` as `679981303f10a80f39d934eada23a474962dd8ba`. It enables the minute-level cron only under `[env.staging.triggers]` and retains the monthly invoice schedule. Production Wrangler cron settings were not changed by this PR.

Staging deployment workflow **48554344679** completed successfully from the merged main commit. All staging migration steps completed, including LocalProof schema and personal collection / public checkout schema verification; the staging Worker deployed successfully and the workflow's health + pending-only payment policy smoke-test step passed. Cloudflare reports staging Worker version **99**, version ID `f1bf506f-1a8e-43c8-9cdc-893a1507ffa3`, deployment ID `6063a3f2-559a-47be-be79-7f4940374b22`, created `2026-12-10T13:17:17Z`. Its script handlers include `fetch` and `scheduled`; staging D1 contains `personal_sweep_runs` and `personal_sweep_reminders`.

Read-only staging D1 counts after deployment: `personal_collection_profiles=0`, enabled profiles `0`, `personal_sweep_runs=0`, `personal_sweep_reminders=0`, and `personal_collection_orders=0`. Therefore the scheduled handler is deployed, but no live merchant profile exists in staging to generate a real sweep run/reminder. Do not claim the scheduled reminder workflow was end-to-end exercised; this requires a legitimate staging merchant/profile and due test data. No payment/order rows were inserted or modified during this check.

Main CI workflow **48554344688** completed successfully on the same main SHA: Worker regression test job passed; Android job passed `:app:testDebugUnitTest` and `:app:assembleDebug`; APK artifact `paynex-localproof-debug-apk` uploaded (2,591,614 bytes; SHA-256 `3addebb5e192c1d6de59524257b6dec385829bdb2aedea910602296215f928e9`). This is CI/unit-test evidence only; emulator and physical-device verification remain outstanding.

The same main push triggered GitHub Pages workflow **48554344630**, and its build and deploy jobs both succeeded. This was an automatic Pages deployment; the only main-branch change in PR #44 was the staging Wrangler cron config, not dashboard source. This Pages deployment was not an intentional PAYNEX production Worker release. The guarded production Worker workflow **48554344683** completed as `skipped`; production Worker and production D1 were not deployed or migrated.

Documentation PR #43 remains open for review. The docs branch's Pages deploy job was skipped; merging the docs PR into main may trigger another GitHub Pages deployment. Credential rotation, physical Android testing, old PR cleanup, and the historical ₹2.02 bookkeeping decision remain outstanding. No credentials were rotated and no ₹2.02 bookkeeping entries were created.
