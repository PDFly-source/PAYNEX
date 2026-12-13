> **Historical record.** This document preserves the state as it was written at the time.
> It is not current status. The dated current status follows below.

# Current verified deployment status — 13 December 2026, 04:40Z

> This section supersedes older "current state" statements in this historical handover. The detailed chronology below is retained as history.

- Production commit: `05385e34d4ca591ac457565980106bfbc6526a09`.
- Production Worker: `paynex-api`, version `f860a4a0-0499-485d-b3aa-3512c6092a5e`.
- Deployment: `8506347030`; workflow run [49060827935](https://github.com/PDFly-source/PAYNEX/actions/runs/49060827935).
- Previous production Worker version: `3a89cd1d-6aa3-47b1-ab15-7f0883d28e62`.
- Production Workers Observability is enabled with `head_sampling_rate = 1`; ingestion was verified after deployment.
- Latest read-only health review at 04:40Z: `/health`, `/workspace`, `/workspace.html`, `/admin`, `/dashboard`, and `/api/config` returned 200. Protected admin/payment APIs returned 401 without credentials.
- Observability window reviewed: 03:25Z–04:40Z; 152 events total, comprising 143 cron invocations and 9 agent-generated HTTP probes. The 9 probes returned 200×4, 401×3, 404×1 and 307×1. Zero errors, exceptions or warnings were observed. These probes are not customer-traffic measurements.
- Retention: Under Cloudflare's Observability pricing effective 1 December 2026, the shared Workers Logs allowance lists seven-day retention on Free and Paid plans. Workers Logs documentation also sets a seven-day maximum. The account's actual plan/allowance and billable usage have not been verified in the Cloudflare dashboard, so PAYNEX records seven days as the documented retention, not as an account-specific observed setting.
- No production data writes, payment changes, migration 0039, secret changes or further deployment were performed in the stabilization review.
- Staging: the 10 December staging deployment details later in this document are historical only. Staging's current deployed commit/version was not re-verified in the 13 December 04:40Z read-only review; do not treat the 10 December version as current.

For the detailed observability deployment, endpoint, privacy and rollback evidence, see [POST-RELEASE-QA-2026-12-12.md](POST-RELEASE-QA-2026-12-12.md).

---

---

# PAYNEX — Project Handover
**Last reviewed:** 10 December 2026  
**Repository:** [PDFly-source/PAYNEX](https://github.com/PDFly-source/PAYNEX)  
**Default branch:** `main`  
**Main commit reviewed:** `35c70837c5c2bb41b51cad20b02e7f6bfa9a0bbc`

## Production release incident - 11 December 2026

Merging PR #60 released production without approval at 10:03:40Z from `7f24c814af`.
The release gate matched the approval phrase inside a 64-line squash commit body that
quoted the gate's own documentation, and the `production` environment has no required
reviewers. Full record: `docs/INCIDENT-2026-12-11-PRODUCTION-GATE.md`.

Current state (12 December 2026, 17:38Z): production runs `a8dd0ec026aa48f727c036db35d166afd5851099`
(Worker `3a89cd1d-6aa3-47b1-ab15-7f0883d28e62`, released through run 49004243343 with the
exact `DEPLOY-PRODUCTION` confirmation and environment approval). Migration `0038` is
applied and verified. Earlier incident text below is kept as history. Public checkout and the CSP
collector route are live, migrations `0034`-`0036` were not applied because the
production workflow did not reference them. Corrective change: dispatch-only gate, CI
guard script with nine regression tests, and production migration coverage extended to
`0036`. Release rules: `docs/PRODUCTION-RELEASE-SAFETY.md`.

## Current product scope (binding, 11 December 2026)

PAYNEX ships only what the current product needs: personal UPI collection, merchant UPI
collection, payment links, dynamic QR and UPI intent, checkout, UTR entry with
evidence-based observation, the `pending -> observed_paid -> confirmed` lifecycle, the
double-entry ledger, reconciliation, the merchant dashboard and admin portal, SaaS
subscriptions and billing, LocalProof, authentication and security, release safety, and the
Native Owner App at its existing scope.

Future provider work is **not** implemented, activated or migrated. Full inventory and
classification: `docs/CURRENT-SCOPE.md`.

`provider_events` — DEFERRED; not required for the current PAYNEX product scope.

Deferred, and not to be built without a new scope decision: the `provider_events` table and
its migration, Paytm, the UPI partner webhook, provider adapters, provider event
replay/deduplication and provider-specific reconciliation. The six `provider_events` call
sites in `worker/src/index.js` are isolated behind `PAYTM_ENABLED = "false"`, absent Paytm
credentials and an HMAC requirement, so no current journey can reach them. No `0037`
migration exists or will be created for them.

Migrations `0034`, `0035` and `0036` are current-scope and **REQUIRED NOW**: rate-limit
retention, admin session revocation and CSP report storage.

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

- Inspect the actual latest production workflow run and its job logs.
- Confirm migration 0032 exists in production D1.
- Confirm production Worker and GitHub Pages payer UI are updated.
- Smoke-test public checkout preview, order creation, QR/UPI intent and token-scoped status.
- Confirm public routes cannot transition an order to `confirmed`.
- Do not manually dispatch production deployment or bypass confirmation gates without the user's required approval.

### P1 — owner dashboard

Build the missing owner-facing screen for:
- Orders and their state timeline.
- Unmatched credits and safe review actions.
- Checkout link creation/list/disable and remaining uses.
- Paired LocalProof devices and revocation.
- Sweep status, next due time and clear failure states.

The agent reports that these screens are not yet complete; API endpoints alone are not a finished dashboard.

### P1 — daily sweep reminder / automation

The earlier report describes a 12-hour sweep reminder field, not a completed automated daily sweep. Build real reminders/automation with delivery visibility and owner-controlled acknowledgement. Do not claim that PAYNEX automatically transfers or sweeps money between bank accounts unless an actual authorised integration exists.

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

## Handover state, 11 December 2026 (final owner-blocker pass)

**Last verified commit:** `d627c816748f05008a25bea24734164a62ca4b0f` on
`fix/production-gate-dispatch-only` (PR #65, open, unmerged). `main` is `b32ab2ab69`.
Production is `a8dd0ec026aa48f727c036db35d166afd5851099`.

**Where to read first:** `docs/CURRENT-SCOPE.md` (what is in scope, what is deferred),
`docs/OWNER-BLOCKER-FINAL-2026-12-11.md` (what you must do, and the verdict),
`docs/LATEST-WORK-REPORT.md` (current state),
`docs/PROD-REPO-MIGRATION-RECONCILIATION.md` (production schema, now verified),
`docs/RELEASE-PREFLIGHT-CHECKLIST.md` (release gate, item by item),
`docs/PR-INVENTORY-2026-12-11.md` (all 15 open PRs and their dependencies),
`docs/PRODUCTION-READINESS-REPORT.md` (verified and blocked),
`docs/PRODUCTION-RELEASE-SAFETY.md` (release contract),
`docs/INCIDENT-2026-12-11-PRODUCTION-GATE.md` (why the gate exists),
`docs/MIGRATION-IDEMPOTENCY-AUDIT.md` (migration repeat-safety),
`docs/OWNER-ACCEPTANCE-CHECKLIST.md` (what only the owner can do).

**State in one paragraph.** The production release gate is dispatch-only and structurally
checked: no push or pull-request trigger, exact `DEPLOY-PRODUCTION` confirmation, explicit
`google_oauth_redirect_ready == true` on a required boolean input, `refs/heads/main`,
`environment: production`, every remote Cloudflare command carrying its own secret
reference, and migration coverage derived only from executable `d1 execute --file`
commands. 363 worker tests pass, and the gate, migration and wrangler-pin checkers were
re-run on the PR head in this pass. Production is no longer a black box: its schema was
reconciled from the pipeline's own D1 export artifact - 71 tables, 70 indexes, 9 triggers,
114 rows, with `0034`-`0036` unapplied and classified REQUIRED NOW, and `provider_events`
absent and classified DEFERRED future scope (no migration will be added for it). The gap that
remains is human: the `production` environment has no required reviewers and no branch
policy, `main` has no protection or ruleset, the repository has one collaborator, and no
release approval exists. Production runs `a8dd0ec026aa48f727c036db35d166afd5851099` (Worker
`f20ebc20-834b-4230-8b1d-c1501e1815ec`), three commits behind `main`, and its Pages site
serves `b32ab2ab6`.
