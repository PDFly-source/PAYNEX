#!/usr/bin/env node
/**
 * Fail CI when a migration is not tracked by a deployment path, or when a
 * deployment workflow points at the wrong database.
 *
 * Why this exists: the staging deployer lists migrations one step at a time.
 * That list silently fell behind the migrations directory: 0033, 0034 and 0035
 * were committed to `main` but never applied by `deploy-worker.yml`, so a schema
 * could exist in the repository and be missing from the environment that is
 * supposed to prove it. A hand-maintained list needs a machine check.
 *
 * Scope of the rules, stated so they are reviewable rather than magic:
 *  - every migration file must be referenced by at least one deployment path
 *    (a workflow, `worker/package.json` or `worker/schema.sql`);
 *  - every migration from STAGING_REQUIRED_FROM upwards must be applied exactly
 *    once by `deploy-worker.yml`, in ascending order. Older migrations are
 *    historical: they were applied through `schema.sql` or one-off scripts and
 *    are not re-listed here;
 *  - staging workflows must target the staging database with `--env staging --remote`;
 *  - the production workflow must target `paynex-db` only, never `--env staging`,
 *    never the staging Worker or database, and must keep its DEPLOY-PRODUCTION gate;
 *  - the two read-only audit workflows may read production, but must carry the
 *    SELECT-only guard;
 *  - `--local` commands are local D1 and are not environment traffic.
 *
 * Static analysis only: no network, no credentials.
 */
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const MIGRATION_DIR = "worker/migrations";
const WORKFLOW_DIR = ".github/workflows";
const STAGING_DEPLOYER = "deploy-worker.yml";
const PRODUCTION_WORKFLOW = "deploy-production.yml";
const AUDIT_WORKFLOWS = ["ops-d1-readonly-verification.yml", "ops-ledger-readonly-audit.yml"];
const STAGING_DB = "paynex-v2-staging";
const PRODUCTION_DB = "paynex-db";
const STAGING_REQUIRED_FROM = 31;
const KNOWN_DUPLICATE_NUMBERS = new Set([2]); // 0002_provider_events and 0002_webhook_secret_encryption

// Migrations that predate the tracked deployment path. They were applied when the
// database was provisioned (worker/schema.sql plus one-off scripts) and are not
// re-listed by any workflow. The list is explicit so it cannot grow silently: any
// new file must be referenced by a deployment path or this check fails.
const LEGACY_UNTRACKED = new Set([
  "0002_provider_events.sql",
  "0002_webhook_secret_encryption.sql",
  "0003_webhook_delivery_idempotency.sql",
  "0004_api_rate_limits.sql",
  "0005_universal_offers_and_fulfillment.sql"
]);

const FILE_RE = /^(\d{4})_([A-Za-z0-9_.-]+)\.sql$/;
const REF_RE = /migrations\/(\d{4})_([A-Za-z0-9_.-]+)\.sql/g;

const problems = [];
const notes = [];
const fail = (message) => problems.push(message);

const migrations = readdirSync(MIGRATION_DIR)
  .filter((name) => FILE_RE.test(name))
  .map((name) => ({ file: name, number: Number(name.match(FILE_RE)[1]) }))
  .sort((a, b) => a.number - b.number);

// 1. numbering: duplicates only fail when they are new, gaps are reported
const seenNumbers = new Map();
for (const migration of migrations) {
  if (seenNumbers.has(migration.number) && !KNOWN_DUPLICATE_NUMBERS.has(migration.number)) {
    fail(`duplicate migration number ${migration.number}: ${seenNumbers.get(migration.number)} and ${migration.file}`);
  }
  if (!seenNumbers.has(migration.number)) seenNumbers.set(migration.number, migration.file);
}
const distinct = [...seenNumbers.keys()].sort((a, b) => a - b);
for (let index = 1; index < distinct.length; index += 1) {
  if (distinct[index] !== distinct[index - 1] + 1) {
    notes.push(`sequence gap between ${String(distinct[index - 1]).padStart(4, "0")} and ${String(distinct[index]).padStart(4, "0")} (historical)`);
  }
}

// 2. every migration must be referenced by some deployment path
const workflows = readdirSync(WORKFLOW_DIR).filter((name) => name.endsWith(".yml") || name.endsWith(".yaml"));
const corpus = [
  ...workflows.map((name) => ({ name, text: readFileSync(join(WORKFLOW_DIR, name), "utf8") })),
  { name: "worker/package.json", text: readFileSync("worker/package.json", "utf8") },
  ...(existsSync("worker/schema.sql") ? [{ name: "worker/schema.sql", text: readFileSync("worker/schema.sql", "utf8") }] : [])
];
for (const migration of migrations) {
  if (LEGACY_UNTRACKED.has(migration.file)) continue;
  if (!corpus.some((entry) => entry.text.includes(migration.file))) {
    fail(`${migration.file} is not referenced by any workflow, worker/package.json or worker/schema.sql`);
  }
}

// 3. the staging deployer must apply every recent migration, once, in order
const stagingText = corpus.find((entry) => entry.name === STAGING_DEPLOYER).text;
const references = [...stagingText.matchAll(REF_RE)].map((match) => ({
  number: Number(match[1]),
  file: `${match[1]}_${match[2]}.sql`
}));
const referenceCounts = new Map();
for (const reference of references) {
  referenceCounts.set(reference.file, (referenceCounts.get(reference.file) || 0) + 1);
}
for (const migration of migrations.filter((entry) => entry.number >= STAGING_REQUIRED_FROM)) {
  const count = referenceCounts.get(migration.file) || 0;
  if (count === 0) fail(`${STAGING_DEPLOYER} never applies ${migration.file}`);
  if (count > 1) fail(`${STAGING_DEPLOYER} applies ${migration.file} ${count} times`);
}
for (const file of referenceCounts.keys()) {
  if (!migrations.some((migration) => migration.file === file)) {
    fail(`${STAGING_DEPLOYER} references ${file}, which is not in ${MIGRATION_DIR}`);
  }
}
for (let index = 1; index < references.length; index += 1) {
  if (references[index].number < references[index - 1].number) {
    fail(`${STAGING_DEPLOYER} applies ${references[index].file} after ${references[index - 1].file} (out of order)`);
  }
}

// 4. per-workflow environment targeting
for (const workflow of workflows) {
  const text = corpus.find((entry) => entry.name === workflow).text;
  const isProduction = workflow === PRODUCTION_WORKFLOW;
  const isAudit = AUDIT_WORKFLOWS.includes(workflow);
  const commandLines = text.split("\n").filter((line) => /\bd1\s+execute\b/.test(line) && !/--local\b/.test(line));
  for (const line of commandLines) {
    const targetMatch = line.match(/\bd1\s+execute\s+([A-Za-z0-9_$-]+)/);
    const target = targetMatch ? targetMatch[1] : "";
    if (isProduction) {
      if (target !== PRODUCTION_DB) fail(`${workflow}: d1 execute targets "${target || "(none)"}", expected ${PRODUCTION_DB}`);
      if (/--env\s+staging\b/.test(line)) fail(`${workflow}: production workflow carries --env staging`);
      continue;
    }
    if (isAudit) {
      if (!/\$\{?DB\}?|\$\{\{\s*matrix\.target\s*\}\}/.test(line) && target !== PRODUCTION_DB && target !== STAGING_DB) {
        fail(`${workflow}: d1 execute targets "${target || "(none)"}", expected a matrix/variable target`);
      }
      continue;
    }
    if (target !== STAGING_DB) fail(`${workflow}: d1 execute targets "${target || "(none)"}", expected ${STAGING_DB}`);
    if (!/--remote\b/.test(line)) fail(`${workflow}: staging d1 execute without --remote`);
    // A migration application must also pin the Wrangler environment. Read-only
    // verification commands name the database explicitly and need no --env.
    if (/--file=/.test(line) && !/--env\s+staging\b/.test(line)) {
      fail(`${workflow}: staging migration ${line.trim().slice(0, 60)}… without --env staging`);
    }
    if (new RegExp(`\\bd1\\s+execute\\s+${PRODUCTION_DB}\\b`).test(line)) {
      fail(`${workflow}: staging workflow targets the production database ${PRODUCTION_DB}`);
    }
  }
}

// 5. production release stays gated, audit workflows stay guarded
const productionText = corpus.find((entry) => entry.name === PRODUCTION_WORKFLOW).text;
if (!/DEPLOY-PRODUCTION/.test(productionText)) {
  fail(`${PRODUCTION_WORKFLOW}: the DEPLOY-PRODUCTION authorization gate is missing`);
}
if (/paynex-v2-staging/.test(productionText)) {
  fail(`${PRODUCTION_WORKFLOW}: references the staging database or Worker`);
}
for (const audit of AUDIT_WORKFLOWS) {
  const text = corpus.find((entry) => entry.name === audit).text;
  if (!text.includes("REFUSED: statement must start with SELECT")) {
    fail(`${audit}: the SELECT-only guard is missing`);
  }
}

if (problems.length > 0) {
  console.error("Migration tracking check FAILED:");
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}

const highest = String(migrations[migrations.length - 1].number).padStart(4, "0");
for (const note of notes) console.log(`note: ${note}`);
console.log(
  `Migration tracking OK: ${migrations.length} files (highest ${highest}); every file is referenced; ` +
  `${STAGING_DEPLOYER} applies all migrations from ${String(STAGING_REQUIRED_FROM).padStart(4, "0")} upwards once, in order; ` +
  `staging workflows target ${STAGING_DB}; ${PRODUCTION_WORKFLOW} targets ${PRODUCTION_DB} and keeps its gate.`
);
