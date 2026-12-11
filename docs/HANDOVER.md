# PAYNEX handover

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
  (0036) is applied in staging as of the 13:22 staging deploy.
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
