# PAYNEX read-only D1 audit workflows

Three operational workflows inspect D1 without changing it:

| Workflow | Target | Statements |
| --- | --- | --- |
| `.github/workflows/ops-d1-readonly-verification.yml` | `paynex-db` (production) and `paynex-v2-staging` | `SELECT` only, guarded, pinned |
| `.github/workflows/ops-ledger-readonly-audit.yml` | `paynex-db` (production) | `SELECT` only, guarded, pinned |
| `.github/workflows/ops-staging-sweep-e2e.yml` | `paynex-v2-staging` only | writes staging fixtures, always cleans up |

The two audit workflows are manual (`workflow_dispatch`) on `main`, run on the default runner, use the
repository secret `CLOUDFLARE_API_TOKEN` (masked in logs, never printed), and emit aggregates only: counts,
statuses, reason codes and action names. No customer name, email, UPI ID, session token, hash or key material
is selected.

## The residual risk, stated plainly

`wrangler d1 execute --remote --command` is not a read-only tool. It runs whatever SQL it is given, including
`INSERT`, `UPDATE`, `DELETE`, `DROP` and multi-statement scripts. "Read-only" here is a convention enforced by
review and by the `q()` guard, not a capability boundary:

1. The Cloudflare API credential in the repository secret can write to `paynex-db`. Any workflow that receives
   it can mutate production.
2. `wrangler d1 execute` accepts several statements in one `--command` string.
3. A future edit to these workflows could add a mutation and CI would not catch it: the worker test suite does
   not lint workflow SQL.

## The guard

Every statement goes through `q()`, which refuses to run unless all three hold:

1. the statement starts with `SELECT` (leading whitespace allowed);
2. it contains no `;` (so a second statement cannot be smuggled in);
3. it contains no mutation keyword (`insert`, `update`, `delete`, `replace`, `drop`, `alter`, `attach`,
   `detach`, `pragma`, `vacuum`, `reindex`, `begin`, `commit`, `rollback`).

A refusal exits non-zero, so the job fails loudly instead of continuing with the rest of the audit.

### Why `WITH` is refused

An earlier version of this guard accepted statements starting with `SELECT` **or** `WITH`. Review found that
SQLite accepts `WITH x AS (SELECT 1) DELETE FROM merchants`, so a CTE prefix slipped past the check and would
have been executed. No audit query needs a CTE, so the guard now requires `SELECT` and rejects `WITH`. This is
recorded here so nobody "helpfully" relaxes the guard later.

Known limitation: a `;` inside a string literal would be refused as a false positive. That is deliberate. Write
the query without the literal or split it, rather than weakening the guard.

## Version pin

Both audit workflows call `npx wrangler@4.173.0`. The dependency is otherwise `wrangler: ^4.0.0`, so a future
major or minor release cannot silently change `d1 execute` behaviour under a production-facing workflow. Bump
the pin deliberately, with a staging run first.

## Status after merge (11 December 2026)

The guard described above is on `main`. PR #54 was squashed into `main` at
`63e2cf6cee347548c37e1d8f556d94e285e65cb8`; before that, `main` was `2b0fe9e384` (PR #50).

Verification was executed, not just read: both `q()` functions were extracted from the workflow files at the
PR head and run against 15 statements each with `npx` stubbed.

| Statement | Expected | Both workflows |
| --- | --- | --- |
| `SELECT 1` | allowed | allowed |
| leading-whitespace lowercase `select …` | allowed | allowed |
| `SELECT … WHERE id IN (SELECT …)` | allowed | allowed |
| `SELECT 1;` | refused | refused |
| `SELECT 1; DROP TABLE merchants` | refused | refused |
| `WITH x AS (SELECT 1) DELETE FROM merchants` | refused | refused |
| `WITH x AS (SELECT 1) SELECT * FROM x` | refused | refused |
| `UPDATE merchants SET status='active'` | refused | refused |
| `DELETE FROM merchants` | refused | refused |
| `INSERT INTO audit_logs VALUES(1)` | refused | refused |
| `PRAGMA table_info(merchants)` | refused | refused |
| `DROP TABLE merchants` | refused | refused |
| `ATTACH DATABASE 'x' AS y` | refused | refused |
| `/*x*/ SELECT 1` | refused | refused |
| `SELECT … WHERE action='delete'` (keyword in a literal) | refused | refused |

`wrangler@4.173.0` resolves on the npm registry, so the pin is installable.

**Deployment state is unaffected by this document's subject.** Production serves release commit `3ac39fe5`
(run 48608712190), Cloudflare deployment `b00bbdef-ffd8-4601-895b-64cd5d187165`, created
`2026-12-10T17:51:14Z`. Staging serves deployment `df0e0e0b-977d-488b-b9a8-369c733462bc`, created
`2026-12-11T04:24:54Z`. PR #54 touched no deployable path, so neither environment changed.

## Residual risk that PR #54 did not close

The pin and the guard cover the two audit workflows only. `deploy-production.yml`, `deploy-staging.yml`,
`deploy-v2-staging.yml` and `deploy-worker.yml` still call `npx wrangler d1 execute` with no version pin
(43, 9, 14 and 21 call sites respectively). That is by design in PR #54's scope, but it means a wrangler
minor release can still change `d1 execute` behaviour underneath a production-facing release workflow.
Pinning those four files is a separate approved change, and it should be exercised on staging first.

## Follow-ups, in priority order

1. Give the audit workflows their own Cloudflare credential limited to D1 read on `paynex-db`, instead of the
   deploy credential. This is the only mitigation that removes the ability to write.
2. Move audit reads behind a Worker route that only issues prepared `SELECT` statements, so no workflow holds
   D1 credentials at all.
3. Add a CI check that fails when a workflow in this repository contains `wrangler d1 execute` with a statement
   that is not a guarded `SELECT`.

Until (1) or (2) exists, treat these workflows as production-write-capable and review any change to them the
same way as a release change.
