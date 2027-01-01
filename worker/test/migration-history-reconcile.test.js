import test from "node:test";
import assert from "node:assert/strict";
import {
  CREATE_MIGRATIONS_TABLE_SQL,
  TARGETS,
  buildPlan,
  checkSqlFor,
  declaredObjects,
  ledgerInsertSql,
  readMigrations,
} from "../../scripts/reconcile-migration-history.mjs";

test("the ledger DDL matches the pinned Wrangler 4.173.0 format", () => {
  assert.match(CREATE_MIGRATIONS_TABLE_SQL, /CREATE TABLE IF NOT EXISTS "d1_migrations"\(/);
  assert.match(CREATE_MIGRATIONS_TABLE_SQL, /id\s+INTEGER PRIMARY KEY AUTOINCREMENT/);
  assert.match(CREATE_MIGRATIONS_TABLE_SQL, /name\s+TEXT UNIQUE/);
  assert.match(CREATE_MIGRATIONS_TABLE_SQL, /applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL/);
});

test("ledger rows use the migration filename, exactly as wrangler writes them", () => {
  assert.equal(
    ledgerInsertSql("0036_csp_reports.sql"),
    `INSERT INTO "d1_migrations" (name) VALUES ('0036_csp_reports.sql');`,
  );
});

test("ledger rows escape single quotes instead of breaking the statement", () => {
  assert.equal(
    ledgerInsertSql("0001_owner's_table.sql"),
    `INSERT INTO "d1_migrations" (name) VALUES ('0001_owner''s_table.sql');`,
  );
});

test("declared objects are read from executable SQL, not from comments", () => {
  const sql = `
    -- CREATE TABLE commented_out(a);
    /* CREATE INDEX also_commented ON x(a); */
    CREATE TABLE IF NOT EXISTS "admin_sessions" (id TEXT);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_admin_sessions_nonce ON admin_sessions(nonce);
    CREATE INDEX idx_admin_sessions_active ON admin_sessions(revoked_at);
    ALTER TABLE merchants ADD COLUMN upi_ownership_verified INTEGER DEFAULT 0;
  `;
  assert.deepEqual(declaredObjects(sql), [
    { type: "table", table: "admin_sessions" },
    { type: "index", index: "idx_admin_sessions_nonce" },
    { type: "index", index: "idx_admin_sessions_active" },
    { type: "column", table: "merchants", column: "upi_ownership_verified" },
  ]);
});

test("a data-only migration declares nothing and stays unverifiable", () => {
  assert.deepEqual(declaredObjects("UPDATE merchants SET mode='A' WHERE mode IS NULL;"), []);
});

test("verification queries are single read-only SELECTs", () => {
  const table = checkSqlFor({ type: "table", table: "csp_reports" });
  const index = checkSqlFor({ type: "index", index: "idx_rate_limits_window_started_at" });
  const column = checkSqlFor({ type: "column", table: "merchants", column: "upi_account_type" });
  for (const sql of [table, index, column]) {
    assert.match(sql, /^SELECT /);
    assert.doesNotMatch(sql, /;|INSERT|UPDATE|DELETE|DROP|ALTER/i);
  }
  assert.match(table, /type='table' AND name='csp_reports'/);
  assert.match(index, /type='index' AND name='idx_rate_limits_window_started_at'/);
  assert.match(column, /pragma_table_info\('merchants'\) WHERE name='upi_account_type'/);
});

test("the plan separates present, missing and unverifiable migrations", () => {
  const plan = buildPlan([
    { name: "0001_a.sql", objects: [{ type: "table", table: "a" }], present: [true] },
    { name: "0002_b.sql", objects: [{ type: "table", table: "b" }, { type: "index", index: "ib" }], present: [true, false] },
    { name: "0003_c.sql", objects: [], present: [] },
  ]);
  assert.deepEqual(plan.applied, ["0001_a.sql"]);
  assert.deepEqual(plan.unverifiable, ["0003_c.sql"]);
  assert.equal(plan.missing.length, 1);
  assert.deepEqual(plan.missing[0].absent, [{ type: "index", index: "ib" }]);
});

test("the repository's own migrations parse and end at 0043", () => {
  const migrations = readMigrations();
  assert.equal(migrations.length, 43);
  assert.equal(migrations.at(-1).name, "0043_owner_ledger_entries_and_backfill.sql");
  assert.ok(migrations.every((m) => typeof m.sql === "string" && m.sql.length > 0));
  const names = migrations.map((m) => m.name);
  assert.equal(new Set(names).size, names.length, "migration filenames must be unique");
  assert.equal(names.filter((n) => /^0037_/.test(n)).length, 1, "0037 is the native Owner session migration");
  assert.equal(names.filter((n) => /^0038_/.test(n)).length, 1, "0038 is the premium workspace module migration");
  assert.equal(names.filter((n) => /^0037_.*provider_events/.test(n)).length, 0, "no 0037 provider_events migration may exist while provider_events is deferred");
  assert.equal(names.filter((n) => n.includes("provider_events")).length, 1, "only the deferred 0002 provider_events file exists");
});

test("both D1 targets are named explicitly and never share an id", () => {
  assert.equal(TARGETS.production.database, "paynex-db");
  assert.equal(TARGETS.staging.database, "paynex-v2-staging");
  assert.notEqual(TARGETS.production.id, TARGETS.staging.id);
});
