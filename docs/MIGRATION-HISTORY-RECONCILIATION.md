# Migration history reconciliation

**Date:** 11 December 2026
**Scope:** `worker/migrations` (36 files, highest `0036`), production `paynex-db`, staging `paynex-v2-staging`.
**Tool:** `scripts/reconcile-migration-history.mjs` (dry run by default, read-only verification, ledger insert only).

## 1. Why there is no migration ledger

PAYNEX has always applied migrations with `wrangler d1 execute --file=...`, never with
`wrangler d1 migrations apply`. The `d1_migrations` table that `migrations apply` maintains
therefore does not exist in either database. This is a property of the release design, not
an incident artefact, and it is unchanged by the 11 December incident.

Migrations `0034`–`0036` were approved by the owner and applied to `paynex-db` through
Cloudflare's D1 query API as idempotent DDL. That operation:

- created the schema objects and nothing else;
- created **no** `d1_migrations` row for any migration;
- created **no** GitHub Actions backup artifact (the release workflow's export step never ran);
- did **not** deploy the Worker. Applying DDL through the D1 API cannot deploy code.

## 2. Verified state (11 December 2026, read-only)

`node scripts/reconcile-migration-history.mjs --remote --target production` resolves every
`CREATE TABLE`, `CREATE INDEX` and `ALTER TABLE ... ADD COLUMN` in the migrations directory
and checks each one against `sqlite_master` / `pragma_table_info`.

| Result | Count | Detail |
| --- | --- | --- |
| Declared objects present | 143 checks over 36 files | all present except the two below |
| Migrations fully present | **34** | includes `0034`, `0035`, `0036` |
| Migrations with missing objects | **1** | `0002_provider_events.sql` (`provider_events`, `idx_provider_events_transaction`) |
| Unverifiable (no declarable schema object) | **1** | `0027_backfill_merchant_mode_onboarding.sql` (data-only backfill) |

`provider_events` is missing on purpose: it is **DEFERRED** by owner scope, there is no
`0037` migration, and `PAYTM_ENABLED` stays `false`. The script refuses to write a ledger
while any migration has missing objects, which is why the deferred file is reported rather
than silently skipped.

Staging carries the same 34 plus `provider_events` (it was applied there historically) and a
custom `schema_migrations` table; staging is not a template for production.

## 3. Why a partial ledger is dangerous

`wrangler d1 migrations apply` decides what to run by comparing filenames in the migrations
directory against `name` values in `d1_migrations`. A ledger that records only
`0034`–`0036` would make a later `migrations apply` replay `0002` onwards against a live
database. Recording the whole verified set, or recording nothing at all, are both coherent;
a partial ledger is not.

## 4. Procedure (owner approval required for the write)

The history write is a production D1 write, so it needs its own explicit approval. The
migration approval for `0034`–`0036` covered applying those migrations, not writing history.

```bash
# 1. Read-only verification and plan. Writes nothing, no --apply.
node scripts/reconcile-migration-history.mjs --remote --target production

# 2. Review the printed SQL: one CREATE TABLE IF NOT EXISTS "d1_migrations" and one
#    INSERT per verified migration filename. Compare the file list with section 2.

# 3. Only after explicit owner approval for the history-only write:
ALLOW_D1_HISTORY_WRITE=1 node scripts/reconcile-migration-history.mjs --remote --target production --apply
```

Safety properties of the tool:

- default mode prints the plan and writes nothing;
- `--apply` additionally requires `ALLOW_D1_HISTORY_WRITE=1`;
- the only statements it can execute are `CREATE TABLE IF NOT EXISTS "d1_migrations"` and
  `INSERT INTO "d1_migrations" (name) VALUES (...)`; it never runs a migration file, never
  drops a table, never resets the database and never touches another table;
- `0027` is excluded from the ledger on purpose (it is data-only and cannot be proven from
  schema), so a later `migrations apply` would attempt only that one file, whose statements
  are idempotent backfills;
- the ledger DDL and row format are copied from the pinned `wrangler@4.173.0` implementation
  and are asserted by `worker/test/migration-history-reconcile.test.js`.

## 5. Alternative that avoids the ledger entirely

Keep using `d1 execute --file` (the current design) and treat this document plus the
verification run as the audit trail. That is the status quo and it needs no production
write. The reconciler exists so the choice is explicit rather than accidental.

## 6. What must not happen

- Do not run `wrangler d1 migrations apply --remote` against `paynex-db` until a complete,
  verified ledger exists.
- Do not create `0037_provider_events.sql` or add the `provider_events` table while provider
  work is deferred.
- Do not treat a migration-history backfill as a Worker deployment authorisation.
