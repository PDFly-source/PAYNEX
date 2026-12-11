# Production readiness report

**Last verified commit:** `726864a2a5fa040f51f535069f67ade4e2a15a3f` (PR #65 branch)
**Production deployed commit (verified):** `7f24c814afcb61266773867a4f1c2edbcfa16e0b`
**Date:** 11 December 2026
**Verdict: NOT READY for release.** The release gate is now enforced in code and CI, but
the `production` environment has no protection rules and the owner has not approved a
release. Nothing below was deployed, migrated or verified against production D1.

## 1. What is verified

| Item | Result | Evidence |
| --- | --- | --- |
| PR #65 state | Open, unmerged, `mergeable_state: clean`, 3 commits | GitHub API, head `726864a` |
| Worker test suite | 363/363 pass | local run; CI run recorded on PR #65 checks |
| Production gate checker | PASS | `scripts/check-production-gate.mjs` |
| Migration coverage checker | PASS | `scripts/check-migrations.mjs`, 36 files, 5 schema objects, 8 column guards |
| Wrangler pin | PASS, 136 invocations at 4.173.0 | `scripts/check-wrangler-pin.mjs` |
| Migration idempotency 0009-0036 | PASS (4 files PASS WITH GUARD) | `docs/MIGRATION-IDEMPOTENCY-AUDIT.md` |
| Production health endpoint | 200 `{"ok":true,"service":"PAYNEX API","mode":"collection-only"}` | live read-only GET |
| Production dashboard asset | 200, title "PAYNEX — Merchant Dashboard" | live read-only GET |
| Public site | 200 at `https://pdfly-source.github.io/PAYNEX/` | live read-only GET |
| Public dashboard | 200 at `/PAYNEX/dashboard/` | live read-only GET |
| Production Worker version | `f20ebc20-834b-4230-8b1d-c1501e1815ec` | run `48760007539` deploy log |
| Production runs behind `main` | 3 commits | `7f24c814af` vs `b32ab2ab69` |
| CSP mode | Report-Only, unchanged | `worker/src/security-headers.js` |

## 2. What is blocked

| Item | Status | Why |
| --- | --- | --- |
| `production` environment protection | **FAIL** | API shows `protection_rules: []`, `can_admins_bypass: true`, `deployment_branch_policy: null`. Owner-only action. |
| Required reviewers / prevent self-review | BLOCKED — OWNER | Not configurable through the connected integration under the current authorization boundary. |
| Production D1 schema verification | BLOCKED — ACCESS REQUIRED | Remote D1 access is prohibited by the current authorization. No claim is made about production tables, columns or migration history. |
| Production migration history | BLOCKED — ACCESS REQUIRED | Same. `d1_migrations` was not read. |
| Production release | BLOCKED — OWNER APPROVAL | Requires a fresh exact `DEPLOY-PRODUCTION` approval. |
| CSP enforcement decision | BLOCKED — OWNER | Report-Only must stay until a separately reviewed change. |
| Merchant journey acceptance | BLOCKED — OWNER | Requires the owner's own merchant account and real UI interaction. |

## 3. Migration posture

Production ran migrations `0009`-`0033` in the unauthorized 11 December release and
verified `gateway_applications`, the `personal_sweep_*` tables and the ledger tables
before deploying. `0034_rate_limit_prune`, `0035_admin_sessions` and `0036_csp_reports`
are **not** applied by that release: the workflow of the time did not reference them.
The next approved release applies all three, plus verifies
`idx_rate_limits_window_started_at`, `admin_sessions` and `csp_reports`.

## 4. Honest limits of this report

- No production D1 statement was executed. The production schema is unverified.
- The health endpoint proves the Worker responds, not that every route behaves.
- The public site check proves the Pages deployment serves HTML, not that every page works.
- Merchant-scoped behaviour was verified by the test suite, not by a live merchant session.
- Nothing in this report implies owner approval.
