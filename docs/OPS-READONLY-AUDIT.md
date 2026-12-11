# PAYNEX read-only D1 audit workflows

Two operational workflows inspect D1 without changing it:

| Workflow | Target | Statements |
| --- | --- | --- |
| `.github/workflows/ops-d1-readonly-verification.yml` | `paynex-db` (production) and `paynex-v2-staging` | `SELECT` only |
| `.github/workflows/ops-ledger-readonly-audit.yml` | `paynex-db` (production) | `SELECT` only, guarded |

Both are manual (`workflow_dispatch`) on `main`, run on the default runner, use the repository secret
`CLOUDFLARE_API_TOKEN` (never printed), and emit aggregates only: counts, statuses, reason codes and action
names. No customer name, email, UPI ID, token, hash or key material is selected.

## The residual risk, stated plainly

`wrangler d1 execute --remote --command` is not a read-only tool. It runs whatever SQL it is given, including
`INSERT`, `UPDATE`, `DELETE`, `DROP` and multi-statement scripts. "Read-only" here is a convention enforced by
review, not a capability boundary:

1. The Cloudflare API token in the repository secret can write to `paynex-db`. Any workflow that receives it
   can mutate production.
2. `wrangler d1 execute` accepts several statements in one `--command` string.
3. A future edit to these workflows could add a mutation and CI would not catch it: the worker test suite does
   not lint workflow SQL.

## Mitigations now in place

`ops-ledger-readonly-audit.yml` wraps every statement in a `q()` helper that refuses to run unless the
statement:

- starts with `SELECT` or `WITH`, and
- contains no `;` (so a second statement cannot be smuggled in).

Any refusal exits the job non-zero, so a mutation attempt fails loudly instead of running quietly.

`wrangler` is pinned to `4.173.0` in that workflow, so a new CLI release cannot silently change `d1 execute`
behaviour on a production target.

## Recommended follow-ups (not yet implemented)

1. Apply the same `q()` guard to `ops-d1-readonly-verification.yml` (it currently issues plain `SELECT`
   commands without a guard).
2. Pin `wrangler` in `ops-d1-readonly-verification.yml` as well.
3. Prefer a dedicated Cloudflare API token scoped to **D1 Read** for these workflows, so even a bad edit cannot
   write. This requires a new repository secret and owner action in Cloudflare.
4. If a stronger boundary is wanted, move the audit to a Worker route guarded by an admin session that only
   issues `SELECT` through the D1 prepared-statement API, removing `wrangler` from the loop entirely.

## Manual procedure

1. Actions → the audit workflow → **Run workflow** on `main`.
2. Read the log; every section is prefixed `### <label>`.
3. Treat any `REFUSED:` line as a defect in the workflow, not as a query failure.
4. Production writes are never part of this procedure. Restores follow `docs/RESTORE-RUNBOOK.md`.
