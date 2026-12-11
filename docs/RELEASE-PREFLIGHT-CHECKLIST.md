# Release preflight checklist

## Current verified status — 11 December 2026 (authoritative)

This block was verified by direct inspection of GitHub, Cloudflare and both D1 databases on
11 December 2026. Where any other section of this document contradicts it, this block wins;
older sections are retained as history only.

- **PR #65: MERGED** at `117f255a93a33b94ec8d2f16e21b2b87f5d23efd` (13:21:22 UTC). Merge-push runs: Worker tests `48791203897`, Pages `48791203883`, staging API `48791203874`, all successful.
- **Two unauthorized production releases** happened on 11 December under the old commit-message gate, not one: run `48759959419` (push, `main`, `fba46469cc`, success) and run `48760007539` (push, `main`, `7f24c814af`, success). The owner authorized neither, and no rollback is authorized.
- **The production Worker was not deployed by any approved release.** It runs version `f20ebc20-834b-4230-8b1d-c1501e1815ec`, uploaded 2026-12-11T10:06:47Z from `7f24c814af`. That is one runtime commit behind `main`: the deployed bundle carries `MAX_REPORTS_PER_REQUEST = 5` while `main` carries `1` (PR #62). Nothing has been deployed to production since the gate was fixed in PR #65.
- **Production migrations `0034`–`0036`: APPLIED and VERIFIED.** The owner approved them. They were applied to `paynex-db` through Cloudflare's D1 query API as idempotent DDL, **not** through a GitHub Actions release run. All seven expected objects exist and were re-verified read-only: `idx_rate_limits_window_started_at`, `admin_sessions`, `idx_admin_sessions_nonce`, `idx_admin_sessions_active`, `csp_reports`, `idx_csp_reports_received_at`, `idx_csp_reports_directive`.
- **That direct execution created no migration ledger and no backup artifact.** Neither `paynex-db` nor `paynex-v2-staging` has a `d1_migrations` table, because this project has never used `wrangler d1 migrations apply`. The approved direct D1 operation therefore produced no Wrangler migration-history rows and no `paynex-production-d1-backup-*` artifact. The only pre-change export that exists is artifact `paynex-production-d1-backup-48760007539` from the unauthorized run.
- **The migration operation did not deploy the Worker.** Applying DDL through the D1 API changes schema only.
- **Staging** (`paynex-api-v2-staging`, D1 `paynex-v2-staging`) is at `main` `117f255` and also carries all seven objects. Staging has 80 tables against production's 74; the difference is `payment_evidence`, `payment_evidence_sources`, `payment_slot_queue`, `evidence_audit_log`, `provider_events` and `schema_migrations`, which are staging-only.
- `provider_events` — **DEFERRED; not required for the current PAYNEX product scope.** No `0037` migration, no provider table, adapter, webhook or activation, and `PAYTM_ENABLED` stays `false`.
- Production is **NOT AUTHORIZED FOR DEPLOYMENT**. The dispatch gate is exact and dispatch-only, but the `production` environment has no required reviewer, `main` carries no branch protection or ruleset, and Google OAuth callback registration cannot be proven from outside Google Cloud Console. `UPI_PROVIDER_WEBHOOK_SECRET` is not bound in either environment, so the deferred UPI-partner webhook fails closed with 503.
- Applying `0034`–`0036` is **not** deployment authorization. A production Worker release needs a fresh, exact `DEPLOY-PRODUCTION` dispatch approval, and rollback, secret rotation, merchant permission/API-key changes and any real-money test each need their own separate approval.

**Audit date:** 11 December 2026
**Reference state:** `main` = `b32ab2ab695ca2ca27d19973c60d52b332106702`, PR #65 =
`d627c816748f05008a25bea24734164a62ca4b0f` (open, unmerged)
**Rule:** every line is either verified with evidence, or explicitly marked as not
verified. A checklist that claims more than the evidence supports is worse than no
checklist.

## A. Target commit and PR state

| Check | Required | Verified now |
| --- | --- | --- |
| PR #65 state | merged | MERGED at `117f255a93a3` on 11 December 2026, 13:21:22 UTC |
| PR #65 base | `main` | merged into `main`, which is now `117f255a93a3` |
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
