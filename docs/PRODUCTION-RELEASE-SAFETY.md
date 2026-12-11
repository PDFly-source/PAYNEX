# Production release safety contract

This document is the rule set for releasing PAYNEX production. It exists because of the
11 December 2026 incident recorded in `docs/INCIDENT-2026-12-11-PRODUCTION-GATE.md`.

## The contract

1. **Push events never deploy production.** `on:` contains `workflow_dispatch` only.
2. **Pull requests never deploy production.** No `pull_request` or
   `pull_request_target` trigger may exist on the release workflow.
3. **Commit text never authorizes a release.** The workflow must not read
   `github.event.head_commit`, and the gate must not use `contains()`.
4. **Exact confirmation.** The dispatch input `release_confirmation` must equal the
   release phrase exactly, and `google_oauth_redirect_ready` must be true.
5. **Protected environment.** The job declares `environment: production`, and that
   environment must have required reviewers. A text marker alone is never sufficient.
6. **Branch restriction.** The job requires `github.ref == 'refs/heads/main'`.
7. **Staging stays separate.** `deploy-worker.yml` targets `paynex-v2-staging` and must
   never carry a production target, and the production workflow must never carry
   `--env staging`.
8. **Migration coverage.** Every migration from `0033` upwards must be applied by the
   production workflow exactly once, in ascending order, and every older migration the
   production workflow skips must be a documented legacy exception (provisioned through
   `worker/schema.sql`). Production must also verify the schema objects those migrations
   create before the Worker rolls. `scripts/check-migrations.mjs` enforces this.
9. **Guard tests run in CI.** `scripts/check-production-gate.mjs` runs on every pull
   request, so a workflow change that weakens the gate fails before merge.

## How the guard is enforced

`scripts/check-production-gate.mjs` parses the workflow with
`scripts/lib/workflow-yaml.mjs` and reasons about its structure, not its text. A comment
that mentions `contains()` cannot trip a rule, and a `run:` script that echoes the
confirmation phrase cannot satisfy one. Anything the parser cannot read is reported as
unsafe: an unreadable workflow is never treated as safe.

Structural rules:

- `on:` contains `workflow_dispatch` and no other trigger key. Any additional key
  (`push`, `pull_request`, `pull_request_target`, `schedule`, `workflow_run`, ...) fails.
- `workflow_dispatch` declares `release_confirmation` as required and
  `google_oauth_redirect_ready` as a required `type: boolean` input whose default is
  `false` or absent. A string-typed or untyped acknowledgement fails, because any
  non-empty string (including `"false"`) is truthy.
- Exactly one job contains a production `wrangler deploy` step. Two deploy jobs fail,
  because a gate on one of them can be bypassed through the other.
- That job's `if:` is a conjunction that requires `github.event_name ==
  'workflow_dispatch'`, `github.ref == 'refs/heads/main'`, exact
  `inputs.release_confirmation == 'DEPLOY-PRODUCTION'` and an explicit
  `inputs.google_oauth_redirect_ready == true`. A bare truthy reference is rejected, so
  the gate cannot depend on the input type staying boolean. A disjunction (`||`) fails,
  and so does a comparison against any other event or branch.
- That job declares `environment: production`.
- No value anywhere in the document reads `github.event.head_commit`, uses `contains()`,
  `startsWith()` or `endsWith()` in a condition, or references `--env staging`,
  `paynex-v2-staging` or `paynex-api-v2-staging`.
- Every remote Cloudflare command (a remote `d1 execute`, `d1 export`, or `deploy`)
  carries a step-level `CLOUDFLARE_API_TOKEN` mapped to a `secrets.*` reference, and no
  step echoes the token or enables shell xtrace around it. A missing credential is a
  failure *after* earlier steps have already touched production, which is why it is a
  gate rule rather than a convenience.

Production migration rules (`scripts/check-migrations.mjs`):

- Only executable `run:` commands count. A migration is applied only when a
  `d1 execute ... --file=migrations/...` command names it, and a schema object is verified
  only by an executable read-only `SELECT` against `sqlite_master` or `pragma_table_info`
  that names it. A filename or object that appears only in a YAML comment, a step name, a
  job name, an `env:` value, an `echo` or documentation is worth nothing.
- `0033`-`0036` and every later migration appear exactly once in
  `deploy-production.yml`, in ascending order.
- An older migration that production does not apply must be listed in
  `PRODUCTION_LEGACY_EXCEPTIONS` with its reason, so an omission cannot hide as
  "historical".
- `personal_sweep_runs`, `personal_sweep_reminders`, `idx_rate_limits_window_started_at`,
  `admin_sessions` and `csp_reports` are each verified by a read-only schema query in the
  production workflow.
- The production workflow contains no `--local` command and no staging target.

## Local validation of the newest migrations

CI applies `0033`-`0036` twice against a local D1 database and asserts the resulting
tables, indexes and columns, so idempotency and dependencies are proven without touching
production or staging. The same step runs locally:

```
cd worker
bash -c 'npx wrangler@4.173.0 d1 execute paynex-db --local --file=./migrations/0033_personal_sweep.sql'
```

## Owner steps to add required reviewers (GitHub UI)

1. Repository → Settings → Environments → `production`.
2. Under "Deployment protection rules", enable **Required reviewers** and add at least
   one owner (and a second reviewer if available).
3. Enable **Prevent self-review** where the plan supports it.
4. Under "Deployment branches and tags", select **Protected branches only**, or add a
   custom rule for `main`.
5. Leave `github-pages` as its own environment. Do not add production reviewers there.
6. Do not remove any existing protection.

## Release checklist (all steps required)

- [ ] `main` is the intended release commit and CI is green on it.
- [ ] `node scripts/check-migrations.mjs` passes locally.
- [ ] `node scripts/check-production-gate.mjs .github/workflows/deploy-production.yml` passes.
- [ ] Migrations in the workflow cover every file in `worker/migrations`.
- [ ] Release notes state the exact commit, migrations, Worker change and dashboard change.
- [ ] Rollback plan written: previous Worker version identified, additive migrations noted.
- [ ] Owner provides a fresh explicit release confirmation for this specific commit.
- [ ] Dispatch `Deploy PAYNEX production (guarded)` with the confirmation input and the
      OAuth acknowledgement, and a reviewer approves the environment deployment.
- [ ] After release: `/health`, `/pay`, public checkout with a bogus token, owner route
      401, admin route 401, CSP endpoint 405 on GET.

## What never happens

- No automatic production release from a merge.
- No production release from a commit message, PR title or PR body.
- No CSP enforcement without a separate decision.
- No payment confirmation, ledger write or refund from any deployment path.

## Unguarded column additions (added 11 December 2026)

SQLite has no `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`, so a bare column addition fails
on the second run with `duplicate column name`. Eight such statements exist in
`worker/migrations`; five of them (0012, 0017, 0019, 0029) are applied by the release
path. `scripts/check-migrations.mjs` now requires every unguarded column addition that
production applies to be guarded by a probe in the same step: the probe line must name
both the table and the column, and the step must branch on the result. A missing guard, or
a probe naming the wrong column, fails CI. The 0002 and 0008 additions are applied by no
workflow and are recorded in `docs/MIGRATION-IDEMPOTENCY-AUDIT.md`.

## Environment protection status (re-verified 11 December 2026, second pass)

The GitHub API reports the `production` environment with `protection_rules: []`,
`can_admins_bypass: true` and `deployment_branch_policy: null`. **Required reviewers are
not configured.** Until the owner adds them, the workflow gate is the only barrier and rule
5 of the contract above is unmet.

Two further facts constrain the fix, and both are owner-only:

- **`main` is not protected.** `GET /branches/main/protection` returns `Branch not
  protected`, and the repository ruleset list is empty, so a merge into `main` is also
  unreviewed. A branch ruleset requiring a pull request and the `worker-tests` and `build`
  status checks closes that half.
- **The repository has exactly one collaborator** (`PDFly-source`, admin). Because GitHub
  will not let the triggering actor approve when **Prevent self-review** is enabled, a
  single-account repository cannot satisfy required reviewers at all. Independent review
  needs a second trusted account added as a collaborator. Without it, the honest choice is
  a single-account approval step (reviewer = owner, self-review allowed) recorded as such in
  the release note.

The `github-pages` environment is separate and already carries a branch policy; it must not
receive the production reviewer list, because Pages deploys on documentation merges.

Exact UI steps, in GitHub's own labels, are in `docs/OWNER-BLOCKER-FINAL-2026-12-11.md`
section 2.

## Release readiness

See `docs/PRODUCTION-READINESS-REPORT.md` for the verified state, the blocked items and
the exact owner actions. Nothing in this document constitutes release approval.
