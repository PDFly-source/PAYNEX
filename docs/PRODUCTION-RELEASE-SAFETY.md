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
8. **Migration coverage.** Every migration file in `worker/migrations` must be applied
   by the production workflow, or explicitly listed as staging-only with a reason.
   `scripts/check-migrations.mjs` enforces the coverage half of this.
9. **Guard tests run in CI.** `scripts/check-production-gate.mjs` runs on every pull
   request, so a workflow change that weakens the gate fails before merge.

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
