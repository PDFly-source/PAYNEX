> **Historical record.** This document preserves the state as it was written at the time.
> It is not current status. For current verified status see
> `docs/POST-MERGE-STATUS-2026-12-11.md`.

# Production readiness report

**Last verified commit:** `d627c816748f05008a25bea24734164a62ca4b0f` (PR #65 branch)
**`main`:** `b32ab2ab695ca2ca27d19973c60d52b332106702`
**Production deployed commit (verified):** `7f24c814afcb61266773867a4f1c2edbcfa16e0b`
**Date:** 11 December 2026
**Verdict: NOT READY for release.** The release gate is enforced in code and CI, the
migration picture is now reconciled against a real production snapshot, and the remaining
blockers are all human: no required reviewers on the `production` environment, no branch
protection on `main`, one collaborator, and no owner approval. Nothing was deployed,
migrated or written in this pass.

## 1. What is verified

| Item | Result | Evidence |
| --- | --- | --- |
| PR #65 state | open, unmerged, `mergeable: true`, `mergeable_state: clean`, 4 commits, 17 files, +2761/-67 | GitHub API, head `d627c816` |
| PR #65 base | `b32ab2ab69`, identical to current `main` head, 0 behind | compare API |
| PR #65 CI | `build`, `worker-tests`, `android-debug-apk` success; `deploy` skipped | check-runs at `d627c816` |
| PR #65 reviews | 0 submitted, 3 evidence comments | reviews API |
| Worker test suite | **363/363 pass** | re-run by the agent on `d627c816`, Node 20.20.2, after `npm install` |
| Production gate checker | PASS | `node scripts/check-production-gate.mjs` on the PR head |
| Migration coverage checker | PASS, 36 files, 5 verified objects, 8 column guards | `node scripts/check-migrations.mjs` on the PR head |
| Wrangler pin | PASS, 136 invocations at `4.173.0` | `node scripts/check-wrangler-pin.mjs` |
| Migration idempotency 0009-0036 | PASS (4 files PASS WITH GUARD) | `docs/MIGRATION-IDEMPOTENCY-AUDIT.md` |
| Production schema | 71 tables, 70 indexes, 9 triggers, 114 rows | D1 export artifact `16509586420` from run `48760007539` |
| Production migration state | `0034`-`0036` objects absent; everything else present | same artifact, `docs/PROD-REPO-MIGRATION-RECONCILIATION.md` |
| Production schema drift | `provider_events` missing (only `schema.sql` object absent) | same artifact |
| Production Worker version | `f20ebc20-834b-4230-8b1d-c1501e1815ec` | run `48760007539` log |
| Production behind `main` | 3 commits (`e984bf03f`, `09b2c26e5`, `b32ab2ab6`) | compare API |
| Production health endpoint | 200 `{"ok":true,"service":"PAYNEX API","mode":"collection-only","payment_status_policy":"pending_until_authorised_verification"}` | live read-only GET |
| Public site | 200 at `https://pdfly-source.github.io/PAYNEX/` | live read-only GET |
| Public dashboard | 200 at `/PAYNEX/dashboard/` | live read-only GET |
| Pages deployment | id `8468179042`, ref `main`, `b32ab2ab6` | deployments API |
| CSP mode | Report-Only, unchanged | `worker/src/csp-reports.js` |
| Degradation with missing tables | `admin-sessions` fail-open, `csp-reports` drops reports | source review of both modules |
| Production dispatches since the incident | none | workflow runs API |

## 2. What is blocked

| Item | Status | Why |
| --- | --- | --- |
| `production` environment protection | **FAIL** | API: `protection_rules: []`, `can_admins_bypass: true`, `deployment_branch_policy: null`. Owner-only action. |
| Required reviewers / prevent self-review | BLOCKED - OWNER | Only one collaborator exists, so independent review needs a second GitHub account. |
| `main` branch protection / ruleset | **FAIL** | API: `Branch not protected`; ruleset list empty. |
| Production release | BLOCKED - OWNER APPROVAL | Requires a fresh exact `DEPLOY-PRODUCTION` approval. |
| CSP enforcement decision | BLOCKED - OWNER | Report-Only must stay until a separately reviewed change. |
| Merchant journey acceptance | BLOCKED - OWNER | Requires the owner's own merchant account and real UI interaction. |
| `UPI_PROVIDER_WEBHOOK_SECRET` presence in production | UNKNOWN | The release workflow checks five secret names, not this one. |
| Google OAuth redirect registration | UNKNOWN | Owner assertion via the dispatch input; not verifiable by the agent. |

## 3. Migration posture

Production ran migrations `0009`-`0033` in the unauthorized 11 December releases and
verified `gateway_applications`, the `personal_sweep_*` tables and the ledger tables before
deploying. `0034_rate_limit_prune`, `0035_admin_sessions` and `0036_csp_reports` are **not**
applied: the workflow of the time did not reference them, and the snapshot confirms the
absence of `idx_rate_limits_window_started_at`, `admin_sessions` and `csp_reports`.

The next approved release applies all three, plus verifies
`idx_rate_limits_window_started_at`, `admin_sessions` and `csp_reports` before the Worker
rolls.

One item is deliberately **not** part of the release: `provider_events` (from
`0002_provider_events.sql`) does not exist in production, and it will not be created.
Provider event replay and deduplication is a future feature, outside the current product
scope. The six Worker call sites that reference it are isolated behind disabled provider
configuration and a signature requirement, so no current journey can reach them.

`provider_events` — DEFERRED; not required for the current PAYNEX product scope.

Migrations `0034`-`0036` are classified **REQUIRED NOW**, not deferred: they serve the live
rate-limit retention sweep, admin session revocation and the shipped CSP report-only
collector, none of which involve a provider. Full classification of all 36 files:
`docs/CURRENT-SCOPE.md` section 3.

## 4. Honest limits of this report

- The production snapshot is a point in time (`10:05:33Z`); production runs two crons
  (`* * * * *`, `0 2 1 * *`) that keep writing.
- No production D1 statement was executed by the agent. No secret was read or shared.
- Live probing in this pass was GET-only: `/health`, the public site and the dashboard.
  Route-level checks (`/pay`, bogus checkout token, owner 401, admin 401, CSP 405) touch a
  rate-limited path that writes a row, so they are left as owner steps in
  `docs/RELEASE-PREFLIGHT-CHECKLIST.md` rather than executed here.
- The health endpoint proves the Worker responds, not that every route behaves.
- Merchant-scoped behaviour is evidenced by the 363-test suite, not by a live merchant
  session.
- Nothing in this report implies owner approval.
