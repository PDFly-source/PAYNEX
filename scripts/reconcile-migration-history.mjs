#!/usr/bin/env node
/**
 * Reconcile the repository's migrations against a D1 database and print the exact
 * Wrangler-compatible history backfill, without ever applying it silently.
 *
 * Why this exists: PAYNEX applies migrations with `wrangler d1 execute --file`, so the
 * `d1_migrations` table that `wrangler d1 migrations apply` would maintain has never
 * existed in either environment. Production migrations 0034-0036 were applied directly
 * through the D1 query API, which is legitimate but leaves no ledger. Guessing at that
 * ledger is dangerous: a partial ledger makes a later `wrangler d1 migrations apply`
 * replay 0002 onwards against a live database.
 *
 * Safety model, in order of importance:
 *  1. Default mode is a DRY RUN. It prints the plan and writes nothing.
 *  2. Read-only verification first: every object a migration declares is checked with a
 *     SELECT against sqlite_master or pragma_table_info. A migration is only considered
 *     applied when all of its declared objects are present.
 *  3. A migration with no declarable objects (data-only, e.g. a backfill) is reported as
 *     UNVERIFIABLE and is never written to the ledger automatically.
 *  4. Writing requires BOTH `--apply` and ALLOW_D1_HISTORY_WRITE=1 in the environment.
 *  5. `--apply` only ever inserts rows into `d1_migrations`. It never runs a migration
 *     file, never drops anything and never touches another table.
 *
 * The table DDL and the row format below are copied from the pinned Wrangler version
 * (4.173.0): `CREATE TABLE IF NOT EXISTS "d1_migrations"(id INTEGER PRIMARY KEY
 * AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT
 * NULL)` and `INSERT INTO "d1_migrations" (name) values ('<filename>')`.
 *
 * Usage:
 *   node scripts/reconcile-migration-history.mjs                      # plan only, no network
 *   node scripts/reconcile-migration-history.mjs --remote             # verify against D1 (read only)
 *   node scripts/reconcile-migration-history.mjs --remote --target staging
 *   ALLOW_D1_HISTORY_WRITE=1 node scripts/reconcile-migration-history.mjs --remote --apply
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** Resolved from this file, so the script works from any working directory. */
export const MIGRATION_DIR = fileURLToPath(new URL("../worker/migrations", import.meta.url));
export const TARGETS = {
  production: { database: "paynex-db", id: "f62b795a-eda0-4827-9d5d-37baea1ac212" },
  staging: { database: "paynex-v2-staging", id: "dc516ecb-1cf7-4065-82f8-9a76be22ed38" },
};

/** The exact ledger DDL used by wrangler@4.173.0 d1 migrations apply. */
export const CREATE_MIGRATIONS_TABLE_SQL = `CREATE TABLE IF NOT EXISTS "d1_migrations"(
	id         INTEGER PRIMARY KEY AUTOINCREMENT,
	name       TEXT UNIQUE,
	applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
);`;

/** Read a migrations directory and return [{ name, sql }] sorted by filename. */
export function readMigrations(dir = MIGRATION_DIR) {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((name) => ({ name, sql: readFileSync(join(dir, name), "utf8") }));
}

/**
 * Extract the schema objects a migration declares. Deliberately conservative: anything
 * that cannot be described as a table, an index or an added column returns no
 * expectation, and the caller must treat that migration as unverifiable.
 */
export function declaredObjects(sql) {
  const text = sql
    .replace(/--[^\n]*/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "");
  const objects = [];
  const tableRe = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["'`]?([A-Za-z0-9_]+)["'`]?/gi;
  const indexRe = /CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?["'`]?([A-Za-z0-9_]+)["'`]?/gi;
  const columnRe = /ALTER\s+TABLE\s+["'`]?([A-Za-z0-9_]+)["'`]?\s+ADD\s+(?:COLUMN\s+)?["'`]?([A-Za-z0-9_]+)["'`]?/gi;
  for (const m of text.matchAll(tableRe)) objects.push({ type: "table", table: m[1] });
  for (const m of text.matchAll(indexRe)) objects.push({ type: "index", index: m[1] });
  for (const m of text.matchAll(columnRe)) objects.push({ type: "column", table: m[1], column: m[2] });
  const seen = new Set();
  return objects.filter((o) => {
    const key = JSON.stringify(o);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** A single read-only SELECT that answers "does this object exist?". */
export function checkSqlFor(object) {
  if (object.type === "table") {
    return `SELECT COUNT(*) AS present FROM sqlite_master WHERE type='table' AND name='${object.table}'`;
  }
  if (object.type === "index") {
    return `SELECT COUNT(*) AS present FROM sqlite_master WHERE type='index' AND name='${object.index}'`;
  }
  return `SELECT COUNT(*) AS present FROM pragma_table_info('${object.table}') WHERE name='${object.column}'`;
}

/** Wrangler-compatible ledger insert for one migration filename. */
export function ledgerInsertSql(name) {
  return `INSERT INTO "d1_migrations" (name) VALUES ('${name.replace(/'/g, "''")}');`;
}

/**
 * Turn verification results into the reconciliation plan.
 * `results` is [{ name, objects, present: [bool], ... }].
 */
export function buildPlan(results) {
  const applied = [];
  const missing = [];
  const unverifiable = [];
  for (const r of results) {
    if (!r.objects.length) { unverifiable.push(r.name); continue; }
    const all = r.objects.every((_, i) => r.present[i] === true);
    if (all) applied.push(r.name);
    else missing.push({ name: r.name, absent: r.objects.filter((_, i) => r.present[i] !== true) });
  }
  return { applied, missing, unverifiable };
}

async function d1Query(accountId, databaseId, token, sql) {
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database/${databaseId}/query`,
    {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ sql }),
    },
  );
  const body = await res.json();
  if (!body.success) throw new Error(JSON.stringify(body.errors));
  return body.result?.[0]?.results ?? [];
}

function argValue(flag, fallback) {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

async function main() {
  const target = argValue("--target", "production");
  const remote = process.argv.includes("--remote");
  const apply = process.argv.includes("--apply");
  const t = TARGETS[target];
  if (!t) throw new Error(`Unknown target ${target}. Use production or staging.`);

  const migrations = readMigrations();
  const results = migrations.map(({ name, sql }) => ({ name, objects: declaredObjects(sql), present: [] }));

  console.log(`Reconciling ${migrations.length} migrations against ${target} (${t.database}).`);
  console.log(apply ? "MODE: apply (ledger insert only)" : "MODE: dry run (nothing is written)");
  console.log("");

  if (!remote) {
    const plan = buildPlan(results);
    console.log(`Would verify ${plan.applied.length + plan.missing.length} migrations and ${results.reduce((n, r) => n + r.objects.length, 0)} objects.`);
    console.log("Run again with --remote to query D1 read-only and produce the real plan.");
    return;
  }

  const token = process.env.CLOUDFLARE_API_TOKEN;
  const accountId = process.env.CF_ACCOUNT_ID || "3cc2a37439a83174231f9d3f617db711";
  if (!token) throw new Error("CLOUDFLARE_API_TOKEN is required for --remote");

  const ledgerRows = await d1Query(accountId, t.id, token,
    `SELECT name FROM sqlite_master WHERE type='table' AND name='d1_migrations'`);
  const hasLedger = Number(ledgerRows[0]?.name ? 1 : 0) === 1;
  console.log(`d1_migrations ledger present: ${hasLedger ? "yes" : "no"}`);

  let recorded = new Set();
  if (hasLedger) {
    const rows = await d1Query(accountId, t.id, token, `SELECT name FROM "d1_migrations"`);
    recorded = new Set(rows.map((r) => r.name));
    console.log(`Rows already recorded: ${recorded.size}`);
  }
  console.log("");

  for (const r of results) {
    for (const object of r.objects) {
      const rows = await d1Query(accountId, t.id, token, checkSqlFor(object));
      r.present.push(Number(rows[0]?.present ?? 0) === 1);
    }
  }

  const plan = buildPlan(results);
  for (const r of results) {
    const label = plan.applied.includes(r.name) ? "PRESENT"
      : plan.unverifiable.includes(r.name) ? "UNVERIFIABLE"
      : "MISSING";
    const recordedLabel = recorded.has(r.name) ? "recorded" : "not recorded";
    console.log(`  ${r.name.padEnd(52)} ${label.padEnd(13)} ${recordedLabel}`);
  }

  console.log("");
  console.log(`Applied (all objects present): ${plan.applied.length}`);
  console.log(`Missing objects: ${plan.missing.length}`);
  for (const m of plan.missing) console.log(`  - ${m.name}: ${m.absent.map((o) => o.table || o.index || `${o.table}.${o.column}`).join(", ")}`);
  console.log(`Unverifiable (no declarable schema object, e.g. data-only backfill): ${plan.unverifiable.length}`);
  for (const name of plan.unverifiable) console.log(`  - ${name}`);

  const toRecord = plan.applied.filter((n) => !recorded.has(n));
  console.log("");
  console.log(`Ledger rows to insert: ${toRecord.length}`);
  console.log("");
  console.log("-- Reconciliation SQL (review before any use; this script never runs a migration file) --");
  if (!hasLedger) console.log(CREATE_MIGRATIONS_TABLE_SQL);
  for (const name of toRecord) console.log(ledgerInsertSql(name));
  console.log("-- end --");

  if (plan.missing.length) {
    console.log("");
    console.log("REFUSING to write: at least one migration has missing objects. Resolve those first.");
    return;
  }
  if (plan.unverifiable.length) {
    console.log("");
    console.log("NOTE: unverifiable migrations are excluded from the ledger on purpose. A partial ledger");
    console.log("makes a later `wrangler d1 migrations apply` replay from the first unrecorded file.");
  }

  if (!apply) {
    console.log("");
    console.log("Dry run only. Nothing was written. Re-run with --apply and ALLOW_D1_HISTORY_WRITE=1");
    console.log("after an explicit owner approval for this history-only production write.");
    return;
  }
  if (process.env.ALLOW_D1_HISTORY_WRITE !== "1") {
    throw new Error("--apply requires ALLOW_D1_HISTORY_WRITE=1 in the environment");
  }

  if (!hasLedger) await d1Query(accountId, t.id, token, CREATE_MIGRATIONS_TABLE_SQL);
  for (const name of toRecord) await d1Query(accountId, t.id, token, ledgerInsertSql(name));
  const after = await d1Query(accountId, t.id, token, `SELECT COUNT(*) AS n FROM "d1_migrations"`);
  console.log(`Ledger rows now: ${after[0]?.n ?? "unknown"}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => { console.error(String(error.message || error)); process.exit(1); });
}
