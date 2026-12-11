# PAYNEX latest work report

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

**Last verified commit:** `a1747e7c3` plus this pass's documentation commit
**Date:** 11 December 2026
**Branch:** `main` at `117f255a93a33b94ec8d2f16e21b2b87f5d23efd` (PR #65 merged 11 December 2026, 13:21:22 UTC)
**`main`:** `b32ab2ab695ca2ca27d19973c60d52b332106702`
**Production:** `7f24c814afcb61266773867a4f1c2edbcfa16e0b`

This is the required current-state report. The chronological log remains in
`docs/PAYNEX-LATEST-WORK.md`; the owner-facing action list and verdict are in
`docs/OWNER-BLOCKER-FINAL-2026-12-11.md`.

## Verdict

**READY FOR OWNER REVIEW: yes. READY FOR PRODUCTION: no.**

PR #65 is merged and closed the mechanism that released production without
approval. Production's schema is now reconciled from evidence. What is missing is entirely
human: required reviewers on the `production` environment, protection on `main`, a second
GitHub account for independent review, and an explicit release approval.

## Completed in this pass

1. **PR #65 recheck.** Open, unmerged, 4 commits, 17 files, +2761/-67,
   `mergeable_state: clean`, base identical to `main`. CI: `build`, `worker-tests`,
   `android-debug-apk` success, `deploy` skipped. 0 reviews, 3 evidence comments.
2. **Independent verification, reproduced not repeated.** `check-production-gate.mjs` PASS,
   `check-migrations.mjs` PASS, `check-wrangler-pin.mjs` PASS (136 at `4.173.0`), worker
   suite 363/363 on Node 20.20.2 after `npm install`.
3. **Environment and branch protection inspected.** `production` has no protection rules,
   admin bypass enabled, no branch policy. `main` is unprotected with no rulesets. One
   collaborator, so independent review requires a second account.
4. **Production D1 verified read-only without secrets.** Downloaded the pipeline's own
   pre-change D1 export artifact (`16509586420`, run `48760007539`, `10:05:33Z`) and
   reconciled every migration against it: 71 tables, 70 indexes, 9 triggers, 114 rows,
   `0034`-`0036` absent, all four guarded columns present, `provider_events` missing, no
   `d1_migrations` ledger.
5. **Incident evidence extended.** Run `48760007539` applied `0009`-`0033`, wrote 3 rows in
   the `0027` backfill, took the skip branch on all four column guards, and deployed Worker
   `f20ebc20-834b-4230-8b1d-c1501e1815ec`. No production dispatch has happened since.
6. **Preflight checklist.** `docs/RELEASE-PREFLIGHT-CHECKLIST.md`, covering Worker version,
   Pages version, migrations, checkout, authentication, CSP and rollback, with verified and
   not-executed states distinguished.
7. **PR reconciliation.** All 15 open PRs inventoried with divergence, duplicates and the
   `#12 -> #13 -> #16` dependency chain. Nothing merged, closed or labelled.
8. **Acceptance checklist completed with evidence.** Merchant and LocalProof items cite
   their tests or source and stay unticked; no key, permission or payment action was taken.
9. **Documentation updated.** Handover, latest work, readiness report, release safety
   contract, idempotency audit, acceptance checklist, plus four new documents.

## Pending (owner only)

- Required reviewers, prevent self-review, `main`-only deployment branch rule, and the
  admin bypass decision on the `production` environment.
- A branch ruleset protecting `main`.
- A second GitHub account if independent review is wanted.
- Merge or change-request decision for PR #65; decisions for #64, #53, #43, #39 and the
  dormant feature stack.
- A decision on adding `0002_provider_events.sql` to the production path.
- A fresh exact `DEPLOY-PRODUCTION` approval for any release.

## Blocked / unknown

- `UPI_PROVIDER_WEBHOOK_SECRET` presence in production: unknown.
- Google OAuth redirect registration: owner assertion, not verifiable by the agent.
- Route-level live probes (bogus checkout token, owner 401, admin 401, CSP 405): not
  executed here because they write a rate-limit row.

## Not claimed

Production is not described as fixed, secure or released. The gate is enforced in code and
CI; the human approval layer is still missing; `0034`-`0036` are applied and verified; production runs
three commits behind `main`; and `provider_events` is absent.

## Scope correction pass (11 December 2026, latest)

The owner narrowed the release to the current product and excluded future provider work.
Nothing was deployed, dispatched, merged, rolled back, migrated, keyed or paid; no provider
was enabled and no provider table, index, adapter or test was added.

1. **Six `provider_events` call sites audited.** All are in `worker/src/index.js` (lines 500,
   517, 1386, 1405, 1421, 1431). Two sit in `applyPaytmStatus()`, reachable only through the
   Paytm callback or the every-minute poll, both of which require `PAYTM_MID` and
   `PAYTM_MERCHANT_KEY`, and both of which need an existing `provider_code='paytm'`
   transaction that current checkout cannot create because `PAYTM_ENABLED = "false"`. Four
   sit in `POST /api/providers/upi-partner/webhook` after a `503` when the secret is unset
   and an `401` when the HMAC fails. **Verdict: exclusively future-provider code, unreachable
   from every current journey.** No code change, no migration, no new tests.
2. **`provider_events` classified DEFERRED FUTURE FEATURE.** The earlier proposal to add
   `0002_provider_events.sql` to the production path is withdrawn. No `0037` migration is
   created.
3. **Migrations `0034`-`0036` inspected and classified REQUIRED NOW.** `0034` is one
   `CREATE INDEX IF NOT EXISTS` supporting the live rate-limit retention sweep; `0035` is the
   admin session revocation table without which a stolen admin cookie cannot be revoked;
   `0036` is the storage for the shipped CSP report-only collector. None involves a provider.
4. **Full classification of all 36 migration files** in `docs/CURRENT-SCOPE.md` section 3.
   Exact counts, no double counting: **32 ALREADY PRESENT IN PRODUCTION** (7 legacy files
   `0002_webhook_secret_encryption`, `0003`-`0008` plus the 25 files `0009`-`0033`),
   **3 REQUIRED NOW** (`0034`, `0035`, `0036`), **1 DEFERRED FUTURE FEATURE**
   (`0002_provider_events.sql`), **0 BLOCKED**, **0 NOT APPLICABLE**. 32 + 3 + 1 = 36.
5. **Current-scope coverage table** for all 15 stated priorities, each mapped to code, routes,
   tables and tests, with production presence verified from the D1 snapshot.
6. **Documents updated.** New `docs/CURRENT-SCOPE.md`; readiness report, preflight checklist,
   migration reconciliation, owner blocker, acceptance checklist, handover and decision log
   updated so that deferred functionality is never described as completed.

Verdict is unchanged: **READY FOR OWNER REVIEW, not READY FOR PRODUCTION.** The remaining
blockers are the human release-safety steps, and the current-scope migrations `0034`-`0036`
still need an approved release.

## Scope status

`provider_events` — DEFERRED; not required for the current PAYNEX product scope.


---
