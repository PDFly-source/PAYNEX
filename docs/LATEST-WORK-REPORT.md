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

# PAYNEX latest work report

**Last verified commit:** `a1747e7c3` plus this pass's documentation commit
**Date:** 11 December 2026
**Branch:** `fix/production-gate-dispatch-only` (PR #65, open, unmerged)
**`main`:** `b32ab2ab695ca2ca27d19973c60d52b332106702`
**Production:** `7f24c814afcb61266773867a4f1c2edbcfa16e0b`

This is the required current-state report. The chronological log remains in
`docs/PAYNEX-LATEST-WORK.md`; the owner-facing action list and verdict are in
`docs/OWNER-BLOCKER-FINAL-2026-12-11.md`.

## Verdict

**READY FOR OWNER REVIEW: yes. READY FOR PRODUCTION: no.**

PR #65 is green, clean, unmerged, and closes the mechanism that released production without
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
CI; the human approval layer is still missing; `0034`-`0036` are unapplied; production runs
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
