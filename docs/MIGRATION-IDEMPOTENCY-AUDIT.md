# Migration idempotency audit: 0009-0036

**Last verified commit:** `d627c816748f05008a25bea24734164a62ca4b0f` (PR #65 branch)
**Audit date:** 11 December 2026
**Method:** static statement analysis of every file plus repeat-execution against a
disposable local D1 database. No production or staging D1 was read, written or migrated.

## Why this audit exists

`deploy-production.yml` re-runs every migration step on every release. A migration that
cannot run twice turns a re-release into a half-applied schema, so "it worked once" is
not evidence. SQLite has no `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`, so the four files
below rely entirely on the release workflow probing the column first.

## Method and evidence

1. Static: every file in `worker/migrations` was parsed for `CREATE TABLE`, `CREATE
   INDEX`, `ALTER TABLE`, `INSERT`, `UPDATE`, `DELETE`, `DROP`, `TRIGGER` and `PRAGMA`,
   and each statement was classified as guarded or unguarded. The `DELETE` hits in the
   classifier are all `ON DELETE CASCADE` foreign-key clauses; no migration contains a
   `DELETE` statement.
2. Dynamic, local only: a disposable local D1 database was built from `worker/schema.sql`,
   then every migration was applied in numeric order (`--local`, no remote target),
   snapshotted (schema text, index and trigger counts, per-table row counts), re-applied,
   and re-snapshotted.
3. Resulting local database after the first pass: **74 tables, 184 indexes, 9 triggers**.
4. After a guarded re-run: schema hash **identical**, every table row count **identical**.
5. Backfill `0027` was additionally tested with seeded rows: three merchants, two of them
   sharing one email address in different case, one with an empty `upi_id`, one with none.

## Matrix

| Migration | Operations | Repeat-safe by itself | Repeat-safe in the release path | Verdict |
| --- | --- | --- | --- | --- |
| 0009_gateway_applications | 1 guarded table, 2 guarded indexes | yes | yes | PASS |
| 0010_better_auth_core | 4 guarded tables, 3 guarded indexes | yes | yes | PASS |
| 0011_legacy_application_import | 1 guarded table | yes | yes | PASS |
| 0012_merchant_upi_account_type | bare `ALTER TABLE merchants ADD COLUMN upi_account_type` | **no** | yes, guarded by a `pragma_table_info('merchants')` probe | PASS WITH GUARD |
| 0013_hybrid_settlement_commission | 2 guarded tables, 1 guarded index, 1 `INSERT OR IGNORE` | yes | yes | PASS |
| 0014_billing_invoices_double_entry | 5 guarded tables, 4 guarded indexes, 1 `INSERT OR IGNORE`, 4 guarded triggers | yes | yes | PASS |
| 0015_billing_invoice_payment_reference | 1 guarded index | yes | yes | PASS |
| 0016_invoice_item_credit_status | 1 guarded table | yes | yes | PASS |
| 0017_phase3_unified_checkout | 2 bare `ALTER TABLE transactions ADD COLUMN`, 4 guarded tables, 4 guarded indexes | **no** | yes, guarded by a two-column `pragma_table_info` probe that also fails on a partial state | PASS WITH GUARD |
| 0018_pay-nex-10-system-foundation | 11 guarded tables, 8 guarded indexes | yes | yes | PASS |
| 0019_direct_upi_ownership_gate | bare `ALTER TABLE merchants ADD COLUMN upi_ownership_verified` | **no** | yes, guarded by a `pragma_table_info('merchants')` probe | PASS WITH GUARD |
| 0020_v2_double_entry_ledger | 3 guarded tables, 2 guarded indexes, 5 guarded triggers | yes | yes | PASS |
| 0021_reconciliation_replay_protection | 2 guarded indexes | yes | yes | PASS |
| 0022_merchant_attestation_separation | 1 guarded table, 2 guarded indexes | yes | yes | PASS |
| 0023_merchant_limited_dashboard_access | 1 guarded table, 1 guarded index | yes | yes | PASS |
| 0024_merchant_limited_workspace_sandbox | 2 guarded tables, 1 guarded index | yes | yes | PASS |
| 0025_merchant_mode_aware_onboarding | 1 guarded table, 2 guarded indexes | yes | yes | PASS |
| 0026_private_kyc_documents | 1 guarded table, 2 guarded indexes | yes | yes | PASS |
| 0027_backfill_merchant_mode_onboarding | `INSERT ... ON CONFLICT DO UPDATE` with `COALESCE` precedence rules | yes, data verified | yes | PASS |
| 0028_localproof_device_observation | 4 guarded tables, 3 guarded indexes | yes | yes | PASS |
| 0029_localproof_observation_direction | bare `ALTER TABLE localproof_observations ADD COLUMN direction` | **no** | yes, guarded by a `SELECT direction ... LIMIT 0` probe | PASS WITH GUARD |
| 0030_limited_sandbox_api_keys | 1 guarded table, 1 guarded index | yes | yes | PASS |
| 0031_personal_collection_lane | 4 guarded tables, 5 guarded indexes | yes | yes | PASS |
| 0032_public_checkout_links | 2 guarded tables, 4 guarded indexes | yes | yes | PASS |
| 0033_personal_sweep | 2 guarded tables, 2 guarded indexes | yes | yes | PASS |
| 0034_rate_limit_prune | 1 guarded index | yes | yes | PASS |
| 0035_admin_sessions | 1 guarded table, 2 guarded indexes | yes | yes | PASS |
| 0036_csp_reports | 1 guarded table, 2 guarded indexes | yes | yes | PASS |

## Findings

**F1. Four migrations are not self-idempotent (0012, 0017, 0019, 0029).** A second raw
run fails with `duplicate column name`. This is expected SQLite behaviour, not a defect in
the SQL, but it means the release path must probe first. It does: each of the four steps
runs a read-only probe and only applies the file when the column is absent, and 0017 stops
with an explicit error on a partial state instead of guessing. `scripts/check-migrations.mjs`
now enforces this: every unguarded `ALTER TABLE ... ADD COLUMN` in a migration that
production applies must be guarded by a probe line that names both the table and the
column in the same step. A missing guard, or a probe naming the wrong column, fails CI.

**F2. `worker/schema.sql` is ahead of the migration history for some columns.** Applying
the migrations over a database built from `schema.sql` produced `duplicate column name` for
`webhook_endpoints.secret_encrypted` (0002), `merchants.upi_account_type` (0012),
`transactions.base_amount_minor` (0017) and `localproof_observations.direction` (0029).
That is why the release workflow's probes matter more than the files themselves, and why
the files must never be applied unguarded.

**F3. Two out-of-range migrations are also unguarded and non-idempotent.**
`0002_webhook_secret_encryption.sql` and `0008_verification_monitor.sql` use bare
`ALTER TABLE ... ADD COLUMN`. No workflow applies either file; both are provisioned
through `worker/schema.sql`, so they are outside the live release path. They are recorded
here so the omission is deliberate rather than forgotten. Correcting them would mean
rewriting history for no runtime benefit; a forward migration is not needed because
nothing re-runs them.

**F4. `0027` is idempotent at the data level.** With three seeded merchants it produced
two rows (one per distinct lower-cased email), chose the most recent merchant per email,
kept an existing applicant-submitted `upi_id` in preference to the legacy value, and
produced an identical result on the second run. It never sets `upi_ownership_verified` and
never marks a UPI ID as reviewed; a legacy `upi_id` only becomes `pending_review`. Its
`updated_at = datetime('now')` changes on every run, which is a timestamp refresh, not a
data change.

**F5. No migration deletes rows.** Every `DELETE` match in the audit is a foreign-key
clause. There is no seed-reset, truncate or destructive transformation anywhere in
0009-0036.

## Residual risk

- The guards are shell logic inside the release workflow. They are now CI-enforced, but a
  future migration that adds a column to a table whose name appears in another probe could
  still be mis-guarded; the checker requires the exact column name in the probe line to
  reduce that.
- Production D1 was **not** inspected. Whether production already has these columns is
  unverified, and the audit makes no claim about the production schema.
- `0027`'s `ON CONFLICT` behaviour was verified on SQLite as shipped with the local
  Wrangler runtime, not against production D1's engine version.

## Reproduce

```
cd worker
rm -rf .wrangler
npx wrangler@4.173.0 d1 execute paynex-db --local --file=./schema.sql
for f in migrations/*.sql; do npx wrangler@4.173.0 d1 execute paynex-db --local --file="$f"; done
# snapshot, then re-run with the four guards applied and compare schema and row counts
```

Local only. Never point these commands at a remote database.

## Production verification addendum (11 December 2026, second pass)

This audit originally stated that production D1 had not been inspected. It now has been,
read-only, without any credential: the release pipeline exports a full D1 dump before it
changes schema and uploads it as a workflow artifact, and artifact `16509586420` from run
`48760007539` (exported `10:05:33Z`) was downloaded and analysed.

Result against the matrix above:

- `0012`, `0017`, `0019` and `0029` columns are **present in production**, and the incident
  run log shows each guard taking the skip branch. The four "PASS WITH GUARD" verdicts are
  confirmed in the live path, not only locally.
- `0034`, `0035`, `0036` objects are **absent**, as expected: that release's workflow never
  referenced them.
- `0027` executed and wrote 3 rows during the unauthorized release. Idempotent and
  non-authorising, so a re-run is safe.
- `provider_events` (from `0002_provider_events.sql`) is **absent** from production even
  though `worker/schema.sql` declares it. It is the only `schema.sql` object missing. The
  Worker writes to it from six call sites, all gated today.

Full matrix: `docs/PROD-REPO-MIGRATION-RECONCILIATION.md`.

### Method note for future audits

Production has no `d1_migrations` table; migrations are applied with `d1 execute --file`, so
there is no ledger. Two consequences:

1. Migration history must always be reconciled from schema objects, never from a tracking
   table.
2. The pre-release export artifact is the standing read-only evidence channel. Anyone can
   reproduce this audit from artifact `16509586420` while it is inside its 30-day retention
   window, with no Cloudflare token.

## Scope status

`provider_events` — DEFERRED; not required for the current PAYNEX product scope.
