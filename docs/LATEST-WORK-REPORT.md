# PAYNEX latest work report

**Last verified commit:** `726864a2a5fa040f51f535069f67ade4e2a15a3f`
**Date:** 11 December 2026
**Branch:** `fix/production-gate-dispatch-only` (PR #65, open, unmerged)

This is the required current-state report. The full chronological decision log remains in
`docs/PAYNEX-LATEST-WORK.md`; this file states where things stand now.

## Completed in this pass

1. **Baseline verification.** PR #65 head confirmed at `726864a`, 3 commits, 12 files,
   `mergeable_state: clean`, still open and unmerged. `main` is `b32ab2ab69`.
2. **Production gate review.** Trigger is `workflow_dispatch` only; the release job
   requires the dispatch event, `refs/heads/main`, the exact `DEPLOY-PRODUCTION`
   confirmation and an explicit `inputs.google_oauth_redirect_ready == true`; the OAuth
   input must be a required `type: boolean` with `default: false` or no default;
   `environment: production` is declared; `||`, other events, other branches,
   `head_commit`, `contains()`, `startsWith()` and `endsWith()` are rejected; unparsable
   YAML fails closed.
3. **Credential review.** Every remote `d1 execute`, `d1 export` and `wrangler deploy`
   step maps `CLOUDFLARE_API_TOKEN` at step level from `secrets.*`; no echo, no xtrace, no
   credential in any file or report.
4. **Migration checker.** Reads only executable `run:` commands with shell comments
   stripped; a migration counts only as a `d1 execute --file=migrations/...` application; a
   schema object counts only as an executable read-only `SELECT`; target separation,
   ascending order, exactly-once, legacy exceptions and schema-object verification are all
   enforced.
5. **New rule: unguarded column additions need a probe.** All 8 bare
   `ALTER TABLE ... ADD COLUMN` statements are detected; the 5 that production applies
   (0012, 0017, 0019, 0029) must each be guarded by a probe line naming the table and the
   column. Two regression tests cover a missing guard and a wrong-column probe.
6. **Migration idempotency audit 0009-0036.** 28 files, static and dynamic (local D1 only):
   24 self-idempotent, 4 repeat-safe only behind the release guards, 1 data backfill
   verified with seeded rows. Schema hash and row counts identical after a guarded re-run.
   `docs/MIGRATION-IDEMPOTENCY-AUDIT.md`.
7. **Incident audit.** Run `48760007539` (push, success) deployed Worker version
   `f20ebc20-834b-4230-8b1d-c1501e1815ec` from `7f24c814af` after applying migrations
   0009-0033. A second push-triggered production run, `48759959419` from `fba46469cc`,
   also succeeded 17 seconds earlier. Both were unauthorized.
8. **Environment protection inspected.** `production` has no protection rules, admin
   bypass is enabled and no branch policy is set. Owner-only fix; not attempted.
9. **Production state probed read-only.** Health 200 `ok:true, mode:collection-only`;
   dashboard and public site 200; production is 3 commits behind `main`.
10. **Documentation.** This report, the idempotency audit, the owner acceptance checklist,
    the production readiness report, plus updates to the incident record, the release
    safety contract, the handover and the decision log.

## Pending (owner)

- Required reviewers and branch restriction on the `production` environment.
- Review and merge decision for PR #65; decisions for PRs #64, #53, #43, #39.
- A fresh `DEPLOY-PRODUCTION` approval for any release.
- The merchant journey and LocalProof acceptance walkthrough.

## Blocked

- Production D1 schema and migration history: remote D1 access is outside the current
  authorization. No claim is made.
- Production release: no approval.

## Not claimed

Production is not described as fixed, verified or secure. The gate is enforced in code
and CI; the human approval layer is still missing, and the production database has not
been inspected.
