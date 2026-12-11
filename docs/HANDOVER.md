> **Current-state correction (11 December 2026, post-merge):** PR #65 is **MERGED**. The current `main` head is `117f255a93a33b94ec8d2f16e21b2b87f5d23efd`. The merge-triggered Pages, staging and Worker-test runs succeeded; the staging workflow reapplied migrations 0033–0036 to staging and deployed the staging Worker. No production workflow ran and production was not deployed by this merge. Production remains **NOT READY / NOT AUTHORIZED**. See [POST-MERGE-STATUS-2026-12-11.md](POST-MERGE-STATUS-2026-12-11.md) for the verified current state, staging side effect, remaining owner actions and release boundary. Historical state statements below are snapshots from before PR #65 merged and are superseded by that report.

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
