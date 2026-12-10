# PAYNEX D1 backup and restore runbook

Production D1 is `paynex-db` (Cloudflare account `3cc2a37439a83174231f9d3f617db711`). The guarded release
workflow `.github/workflows/deploy-production.yml` exports a full SQL dump before it applies any migration,
uploads it as the artifact `paynex-production-d1-backup-<run_id>` with 30-day retention, and fails the job if
the export is empty. Never restore over production without an explicit, separate `DEPLOY-PRODUCTION`
authorization.

## 1. Locate and download the newest backup

```bash
# list artifacts for a release run
curl -s -H "Authorization: Bearer $GITHUB_TOKEN" \
  "https://api.github.com/repos/PDFly-source/PAYNEX/actions/runs/<run_id>/artifacts"

# download and unpack (artifact id from the response above)
curl -sL -H "Authorization: Bearer $GITHUB_TOKEN" \
  "https://api.github.com/repos/PDFly-source/PAYNEX/actions/artifacts/<artifact_id>/zip" -o d1-backup.zip
unzip -o d1-backup.zip      # -> paynex-db-before-release.sql
sha256sum paynex-db-before-release.sql
```

Record the SHA-256 in the release notes. The 10 December 2026 release produced 91,144 bytes with
`3934b10aa2525cbb1e39054eef84946a3f8bc31e7adb185067313fd4b38827e7`.

## 2. Inspect the dump before trusting it

```bash
grep -c "CREATE TABLE" paynex-db-before-release.sql     # expected 67+ for the current schema
grep -c "^INSERT INTO" paynex-db-before-release.sql
head -5 paynex-db-before-release.sql                    # PRAGMA defer_foreign_keys=TRUE;
```

## 3. Rehearse the restore in isolation (always first)

```bash
python3 - <<'PY'
import sqlite3, os
db="/tmp/restore_rehearsal.db"
os.path.exists(db) and os.remove(db)
con=sqlite3.connect(db); con.executescript(open("paynex-db-before-release.sql").read()); con.commit()
print(con.execute("PRAGMA integrity_check").fetchone()[0])
print("fk violations:", con.execute("PRAGMA foreign_key_check").fetchall()[:5])
print("tables:", con.execute("SELECT COUNT(*) FROM sqlite_master WHERE type='table'").fetchone()[0])
PY
```

Then apply the migrations the release would apply on top of the dump, in order, and re-check integrity:

```bash
cd worker
npx wrangler d1 execute paynex-rehearsal --local --file=./migrations/0032_public_checkout_links.sql
npx wrangler d1 execute paynex-rehearsal --local --file=./migrations/0033_personal_sweep.sql
```

Acceptance for a rehearsal: `integrity_check` = ok, zero `foreign_key_check` rows, table count increases by
exactly the new migrations' tables, and business row counts (merchants, transactions, users) are unchanged.

## 4. Restore into an isolated D1 database (only when a real restore is needed)

```bash
npx wrangler d1 create paynex-restore-<date>
# set the returned database_id in a temporary wrangler config, then
npx wrangler d1 execute paynex-restore-<date> --remote --file=./paynex-db-before-release.sql
npx wrangler d1 execute paynex-restore-<date> --remote --command "PRAGMA integrity_check"
```

Verify with the same schema assertions the release workflow uses (sweep tables, personal lane tables,
ledger tables, LocalProof tables) before pointing any Worker at the restored database.

## 5. Rollback expectations

- Restoring `paynex-db` itself is a destructive, owner-authorized operation: export the current state first,
  then import the chosen dump, then re-run the schema verification queries.
- A Worker rollback alone does not revert schema changes. Every production migration in this repository is
  additive (`CREATE TABLE/INDEX IF NOT EXISTS` or additive `ALTER TABLE`), so an older Worker can run against
  a newer schema; a newer Worker must never run against an older schema.
- Keep the artifact for the full 30-day retention window; after that, take a fresh export before the next
  release.

## 6. Rehearsal result — 10 December 2026

Isolated local rehearsal of the release artifact: integrity ok, zero FK violations, 67 tables / 2 merchants /
2 transactions / 2 users after restore, 71 tables after applying `0032` + `0033`, no row loss, and re-applying
`0033` was a no-op. Production was not touched.
