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

# Release preflight checklist

**Audit date:** 11 December 2026
**Reference state:** `main` = `b32ab2ab695ca2ca27d19973c60d52b332106702`, PR #65 =
`d627c816748f05008a25bea24734164a62ca4b0f` (open, unmerged)
**Rule:** every line is either verified with evidence, or explicitly marked as not
verified. A checklist that claims more than the evidence supports is worse than no
checklist.

## A. Target commit and PR state

| Check | Required | Verified now |
| --- | --- | --- |
| PR #65 state | open, unmerged | open, `mergeable: true`, `mergeable_state: clean`, 4 commits, 17 files, +2761/-67 |
| PR #65 base | `main` at current head | base `b32ab2ab69` = current `main` head, 0 commits behind |
| PR #65 reviews | owner decision | 0 reviews submitted; 3 evidence comments |
| PR #65 CI at `d627c816` | all required green | `build` success, `worker-tests` success, `android-debug-apk` success, `deploy` skipped (correct) |
| `main` CI at `b32ab2ab6` | green | `build`, `worker-tests`, `android-debug-apk`, `deploy` success; `production-release` skipped (correct) |
| Local gate check | `node scripts/check-production-gate.mjs .github/workflows/deploy-production.yml` | PASS (run by the agent on the PR head) |
| Local migration check | `node scripts/check-migrations.mjs` | PASS: 36 files, highest `0036`, 5 verified objects, 8 column guards, staging separation intact |
| Wrangler pin | all invocations on one version | PASS: 136 invocations, all `4.173.0` |
| Worker test suite | 363/363 | PASS: 363 tests, 363 pass, 0 fail (Node 20.20.2, after `npm install`) |

## B. Worker version

| Item | Value | Evidence |
| --- | --- | --- |
| Production Worker | `paynex-api` | `worker/wrangler.toml` |
| Live Worker version | `f20ebc20-834b-4230-8b1d-c1501e1815ec` | run `48760007539` log, `Current Version ID` at 10:06:48Z |
| Deployed from commit | `7f24c814afcb61266773867a4f1c2edbcfa16e0b` | deployment `8468116084` |
| `main` ahead by | 3 commits (`e984bf03f`, `09b2c26e5`, `b32ab2ab6`) | compare API |
| Rollback candidate | `f20ebc20-834b-4230-8b1d-c1501e1815ec` (current) or the version before it | see section H |

Production therefore runs older code than `main`. A release moves it forward by four
commits of Worker and dashboard change plus the PR #65 workflow change.

## C. Pages version

| Item | Value | Evidence |
| --- | --- | --- |
| Workflow | `Deploy PAYNEX GitHub Pages` | `.github/workflows/deploy-pages.yml` |
| Live Pages deployment | id `8468179042`, ref `main`, sha `b32ab2ab6`, `2026-12-11T10:08:12Z` | deployments API |
| Pull-request runs | build only, deploy job is gated `if: github.event_name != 'pull_request'` | workflow source |
| Live site | `200` at `https://pdfly-source.github.io/PAYNEX/` and `/PAYNEX/dashboard/` | live GET |
| Content check | Pages serves `main` (`b32ab2ab6`), not the PR branch | deployment ref |

Pages already serves `main`, so a PR #65 merge adds documentation to Pages and no
behavioural change. `github-pages` is a separate environment with its own branch policy; it
must not inherit the production reviewer list.

## D. Migrations

| Check | Required | Verified now |
| --- | --- | --- |
| Files in `worker/migrations` | 36, highest `0036` | 36 |
| Production path coverage | every file applied or a documented legacy exception | PASS |
| Applied in ascending order, exactly once | yes | PASS |
| `0034`, `0035`, `0036` in the production path | yes (PR #65 adds them) | present in the PR workflow, absent from `main` |
| Schema objects verified before rollout | `admin_sessions`, `csp_reports`, `idx_rate_limits_window_started_at`, `personal_sweep_*`, `personal_collection_*`, `idx_personal_orders_amount_active` | present in the PR workflow |
| Unguarded column additions guarded by a probe | 5 applied by production (`0012`, `0017`, `0019`, `0029`), plus the `0008`/`0002` exceptions | PASS, CI-enforced |
| Production schema state | reconciled | see `docs/PROD-REPO-MIGRATION-RECONCILIATION.md` |
| Repeat safety | schema hash and row counts identical after a guarded re-run | PASS (`docs/MIGRATION-IDEMPOTENCY-AUDIT.md`) |
| Pre-change backup | D1 export + 30-day artifact | in the workflow, and it is what made this audit possible |

Not part of the release: `0002_provider_events.sql` creates `provider_events`, which
production does not have. Provider event replay/dedup is **DEFERRED** future scope, so the
file stays out of the production path and no `0037` migration is created for it. The six
Worker call sites are isolated behind disabled provider configuration and a signature
requirement; see `docs/CURRENT-SCOPE.md` section 2.

`0034`-`0036` are **REQUIRED NOW** in this release: they serve rate-limit retention, admin
session revocation and the CSP report-only collector, all current features.

## E. Checkout

| Check | Status |
| --- | --- |
| Public checkout route and payer page code | present on `main`, unchanged by PR #65 |
| Production health | `200 {"ok":true,"service":"PAYNEX API","mode":"collection-only","payment_status_policy":"pending_until_authorised_verification"}` |
| Public site and dashboard | `200` |
| Bogus-token link behaviour | **not re-probed in this pass.** The probe calls a rate-limited `/api/` path, which writes a rate-limit row, and this pass forbids production writes. Owner step below. |
| Amount integrity, intent generation, pending-until-evidence | covered by the worker test suite, not by a live transaction |
| Real-money test | **forbidden in this pass and not performed** |

Owner step after release: `GET /api/v1/personal/public/<bogus-token>` must return
`link_not_found`; a real link must render and the amount must not be editable client-side.

## F. Authentication

| Check | Status |
| --- | --- |
| Admin route unauthenticated | expected `401`. **Not re-probed in this pass** (rate-limit write, see E). |
| Admin secret-key login | covered by `worker/test/admin-secret-key.integration.test.js` in the 363-test suite |
| Admin session tracking (`0035`) | code is **fail-open**: `worker/src/admin-sessions.js` probes `sqlite_master` and returns "not available" when the table is missing, so production keeps the previous stateless behaviour until `0035` lands |
| Merchant scoping | `worker/test/merchant-authz.test.js` plus the authorisation matrix merged in #63 |
| Google OAuth redirect | **unverified.** The dispatch input `google_oauth_redirect_ready` is the owner's assertion; the agent cannot verify the Google console configuration |
| Secrets present in production | names only were checked by the release workflow: `BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `ADMIN_EMAIL`, `WEBHOOK_ENCRYPTION_KEY`. `UPI_PROVIDER_WEBHOOK_SECRET` was **not** checked. |

## G. CSP

| Item | Status |
| --- | --- |
| Mode | Report-Only by design; enforcement is a separate, reviewed decision and must not ride along with a release |
| Collector endpoint | `POST /api/csp-report` (`worker/src/csp-reports.js`), bounded body 8192 bytes, one report per request, 20 requests/minute per hashed client, 14-day retention, payload reduced to an allowlist plus a sample hash |
| Storage | `csp_reports` table is **absent from production** (`0036` unapplied) |
| Degradation today | `storeReports()` catches the failure and returns false, so the endpoint answers a small status and no page breaks. Reports are silently dropped, not buffered. |
| Effect of the next release | `0036` creates `csp_reports`, so collection starts working; the policy itself stays Report-Only |

## H. Rollback considerations

| Item | Note |
| --- | --- |
| Worker rollback | Cloudflare keeps versions. `f20ebc20-834b-4230-8b1d-c1501e1815ec` is the current version and remains the rollback target; `wrangler rollback` or the dashboard version selector reverts code only. |
| Migrations are additive | `0034`-`0036` add one index and two tables with `IF NOT EXISTS`. Rolling the Worker back after applying them is safe: older code ignores the new objects, and `admin-sessions` and `csp-reports` degrade fail-open. |
| Data rollback | D1 Time Travel bookmarks plus the workflow's pre-change export artifact. Restore is destructive by nature and is an owner decision with `docs/RESTORE-RUNBOOK.md`. |
| Partial-state risk | `0017` deliberately stops on a partial column state instead of guessing; `0021` refuses to build unique indexes over existing duplicate matched rows. Both are failures that stop before the Worker rolls. |
| Crons | Production runs `* * * * *` and `0 2 1 * *`. A rollback does not pause them; the sweep cron keeps writing `personal_sweep_*` throughout. |
| Pages | Pages rollback is a re-deploy of an earlier commit; independent of the Worker. |

## I. Post-release verification (owner, after an approved release)

- [ ] `/health` returns `ok:true`, `mode:collection-only`.
- [ ] `GET /pay` and the public checkout render.
- [ ] A bogus checkout token returns `link_not_found`.
- [ ] An owner/admin route without a session returns `401`.
- [ ] `GET /api/csp-report` returns `405`.
- [ ] `admin_sessions` and `csp_reports` exist and the release run's schema verification
      step passed.
- [ ] No transaction was created, confirmed or refunded by the release.

## J. Blockers that make this checklist non-executable today

1. The `production` environment still has no required reviewers, no branch policy and
   admin bypass enabled. The workflow gate is the only barrier.
2. `main` has no branch protection and no ruleset.
3. The repository has exactly one collaborator, so "prevent self-review" cannot be
   satisfied without a second account.
4. No owner approval exists for any release of `main`.

## Scope status

`provider_events` — DEFERRED; not required for the current PAYNEX product scope.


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
