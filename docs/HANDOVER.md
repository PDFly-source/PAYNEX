> ## Post-merge correction — 11 December 2026
>
> **PR #65 is MERGED**, not open or unmerged. Squash merge: `117f255a93a33b94ec8d2f16e21b2b87f5d23efd` (13:21:22 UTC). This supersedes pre-merge status snapshots below.
>
> Merge-commit push runs verified successful:
> - Pages: `48791203883`
> - Staging API: `48791203874`
> - Worker tests: `48791203897`
> - The staging workflow reapplied migrations `0033–0036` to staging and deployed the staging Worker. This was a remote **staging** D1 write; it was not production.
>
> No production workflow ran as part of this merge. Production was not deployed by this merge, and production migrations `0034–0036` remain pending.
>
> `provider_events` — **DEFERRED; not required for the current PAYNEX product scope.** No `0037` migration or provider activation.
>
> **Current production verdict: NOT READY / NOT AUTHORIZED.** Environment protection was previously reported absent (`protection_rules: []`, admin bypass enabled, no deployment branch policy); the current repository rulesets endpoint also returned an empty list. Google OAuth callback registration is unverified. The expected callback URI is `https://paynex-api.sbn50088.workers.dev/api/auth/callback/google`; repository configuration does not prove it is registered with Google.
>
> See `docs/POST-MERGE-STATUS-2026-12-11.md` for the full current-state report and owner-only actions. Historical pre-merge statements in this document are retained as history, not current status.
>
> ---

# PAYNEX handover

This file is the short entry point. The full history lives in `docs/PAYNEX-HANDOVER.md`, and the latest
verified state lives in `docs/PAYNEX-LATEST-WORK.md`.

> **SHA convention.** `4f4c63bed9` is the last commit that changed code, workflows or dependencies
> (PR #58). Later `docs:` commits move the branch SHA without changing code or deployment state. Quote
> `4f4c63bed9` for code state and the newest `docs:` commit for documentation state.

## Current state (11 December 2026)

- `main`: `4f4c63bed9` — PR #58. PRs #54, #55, #56, #57 and #58 are merged. `docs/PAYNEX-LATEST-WORK.md`
  holds the detailed record.
- **Production is unchanged.** Release commit `3ac39fe5`, workflow run 48608712190, Cloudflare deployment
  `b00bbdef-ffd8-4601-895b-64cd5d187165`, created `2026-12-10T17:51:14Z`. No production deploy, migration or
  database write happened in this pass.
- **Staging** serves `main` at `4f4c63bed9`: Cloudflare deployment `7f4b0847-b905-439f-b190-a02c709aba48`, created `2026-12-11T07:10:39Z`
  (workflow run 48734055101, `Deploy PAYNEX Staging API`, SUCCESS).
- **Staging migrations 0034 and 0035: PASS.** Verified in staging D1: `admin_sessions` exists with 9 columns,
  `idx_rate_limits_window_started_at` exists, `personal_sweep_runs` exists (0033). Migration `csp_reports`
  (0036) is **not** applied, because that code is still in an open PR.
- **F3 admin sessions: ACTIVE on staging and verified.** 24 of 24 authenticated checks passed; the full matrix
  is in `docs/PAYNEX-LATEST-WORK.md`. Session expiry is verified at the signature layer only; the 8-hour row
  expiry is **NOT TESTED** because it would need an 8-hour wait.
- Worker suite **262/262** passing. LocalProof observation-only boundary intact; Phase C locked; no custody,
  pooling or escrow tables exist.
- Open work: PR #59 (migration tracking correction), PR #60 (CSP report collector, stacked on #59), PR #53
  (its unique content is now preserved in `docs/` by the reconciliation PR), #43, #39, #31 and eight stale drafts.
- **CSP collector: implemented, not deployed.** It lives in PR #60. Enforcement is unchanged; the policy stays
  report-only. There is **no live staging collection evidence yet** and none is claimed.
- Owner acceptance is **not** complete: automated and staging-verifiable work passes, owner-only and
  physical-device items remain. See `docs/OWNER-ACCEPTANCE-REPORT.md` and
  `docs/OWNER-ACCEPTANCE-REMAINING.md`.

## Where to look

| Topic | Document |
| --- | --- |
| Full handover history | `docs/PAYNEX-HANDOVER.md` |
| Latest verified work | `docs/PAYNEX-LATEST-WORK.md` |
| F3 sessions and CSP rollout | `docs/F3-ADMIN-SESSIONS-AND-CSP-ROLLOUT.md` |
| CSP reporting endpoint | `docs/CSP-REPORTING.md` |
| Post-release verification | `docs/POST-RELEASE-VERIFICATION-20261210.md` |
| Owner acceptance | `docs/OWNER-ACCEPTANCE-REPORT.md`, `docs/OWNER-ACCEPTANCE-REMAINING.md` |
| Backup / restore | `docs/RESTORE-RUNBOOK.md` |
| Personal collection lane | `docs/PERSONAL-COLLECTION-MODE.md`, `docs/PERSONAL-UPI-SAFETY-AND-LIMITATIONS.md` |
| Verification boundary | `docs/UPI-INTENT-AND-VERIFICATION-BOUNDARY.md`, `docs/PROVIDER-ELIGIBILITY-AND-GO-LIVE.md` |
| LocalProof | `docs/LOCALPROOF-STATUS.md` |

## Rules that must not be relaxed

1. No production deployment without a fresh, explicit `DEPLOY-PRODUCTION` authorization.
2. Customer funds never touch PAYNEX: no wallet, no pooling, no escrow, Phase C stays locked.
3. LocalProof produces observations only; `confirmed` needs the owner's attestation; `bank_verified` stays
   false without a trusted bank/provider source.
4. Never fabricate a payment, UTR, session or test result.


---

## Post-merge correction — 11 December 2026

This section supersedes any earlier status in this document that describes PR #65 as open/unmerged, cites an older main SHA as current, or implies production is ready.

- **PR #65 is MERGED** to `main`: `117f255a93a33b94ec8d2f16e21b2b87f5d23efd` (13:21:22 UTC).
- Merge-commit checks: Worker tests `48791203897`, Pages `48791203883`, staging API `48791203874` — all reported successful.
- The merge push did cause a staging deployment and staging D1 reapplication of migrations `0033–0036`. This was a remote staging write; it was not production.
- **No production workflow ran from the merge.** Production migrations `0034–0036` remain pending.
- Production's most recent known deployment is the **unauthorized 11 December incident** caused by the old commit-message substring gate. The owner did not authorize it. No rollback is authorized by this correction.
- The new production workflow is dispatch-only with an exact confirmation input; do not infer approval from a commit message or merge.
- Migration counts: 36 total = 32 already present + 3 current-scope required now (`0034–0036`) + 1 deferred (`0002_provider_events.sql`). No `0037`.
- `provider_events` — **DEFERRED; not required for the current PAYNEX product scope.** No provider/Paytm implementation or activation should be added.
- Production remains **NOT READY / NOT AUTHORIZED**: environment protection/reviewer configuration is absent, main protection/rulesets are not established, Google OAuth callback registration is unverified, and current-scope migrations remain unapplied.
- Expected Google OAuth callback to verify in Google Cloud Console: `https://paynex-api.sbn50088.workers.dev/api/auth/callback/google`.
- No production dispatch, deployment, migration, rollback, secret/key/permission change or real-money test is authorized without the relevant fresh owner approval.

See `docs/POST-MERGE-STATUS-2026-12-11.md` for the consolidated verified report and owner-only blockers.


---

## Post-merge correction — 11 December 2026

This section supersedes any earlier status in this document that describes PR #65 as open/unmerged, cites an older main SHA as current, or implies production is ready.

- **PR #65 is MERGED** to `main`: `117f255a93a33b94ec8d2f16e21b2b87f5d23efd` (13:21:22 UTC).
- Merge-commit checks: Worker tests `48791203897`, Pages `48791203883`, staging API `48791203874` — all reported successful.
- The merge push did cause a staging deployment and staging D1 reapplication of migrations `0033–0036`. This was a remote staging write; it was not production.
- **No production workflow ran from the merge.** Production migrations `0034–0036` remain pending until the newly granted migration approval is acted on through the protected release workflow.
- Production's most recent known deployment is the **unauthorized 11 December incident** caused by the old commit-message substring gate. The owner did not authorize it. No rollback is authorized by this correction.
- The production workflow is dispatch-only with an exact confirmation input; do not infer deployment approval from a commit message or merge.
- Migration counts: 36 total = 32 already present + 3 current-scope required now (`0034–0036`) + 1 deferred (`0002_provider_events.sql`). No `0037`.
- `provider_events` — **DEFERRED; not required for the current PAYNEX product scope.** No provider/Paytm implementation or activation should be added.
- Production remains **NOT READY / NOT AUTHORIZED FOR DEPLOYMENT**: environment protection/reviewer configuration is absent, main protection/rulesets are not established, Google OAuth callback registration is unverified, and current-scope migrations remain unapplied.
- Expected Google OAuth callback to verify in Google Cloud Console: `https://paynex-api.sbn50088.workers.dev/api/auth/callback/google`.
- The owner has now explicitly approved applying production migrations `0034–0036`. This is authorization for those migrations only; it is **not** the separate exact `DEPLOY-PRODUCTION` authorization required to deploy production code. Do not dispatch a production deployment or combine it with other production changes without that exact approval.
- No rollback, secret/key/permission change, provider activation or real-money test is authorized by the migration approval.

See `docs/POST-MERGE-STATUS-2026-12-11.md` for the consolidated verified report and owner-only blockers.


## Production D1 migration execution update — 11 December 2026

The owner explicitly approved production migrations `0034–0036`. They were applied to the production D1 database `paynex-db` using Cloudflare's D1 query API as idempotent DDL, then independently verified by a read-only query against `sqlite_master`.

Verified objects:
- `idx_rate_limits_window_started_at`
- `admin_sessions`
- `idx_admin_sessions_nonce`
- `idx_admin_sessions_active`
- `csp_reports`
- `idx_csp_reports_received_at`
- `idx_csp_reports_directive`

Important audit qualifications:
- The Cloudflare D1 API returned success for all seven statements; final schema query returned all seven objects.
- This direct API execution did **not** run the production GitHub Actions workflow, did not produce that workflow's pre-change D1 backup artifact, and did not add Wrangler migration-history rows. Do not claim those actions occurred.
- Worker deployment remains separate and is **not authorized** by the migration-only approval.
- The production release workflow, OAuth registration, environment protection and owner acceptance remain separate gates.
