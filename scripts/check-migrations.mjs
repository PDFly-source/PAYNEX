#!/usr/bin/env node
/**
 * Fail CI when a migration is not tracked by a deployment path, when a deployment
 * workflow points at the wrong database, or when the production release path stops
 * covering the migrations it is required to apply.
 *
 * Why this exists: the staging deployer lists migrations one step at a time. That list
 * silently fell behind the migrations directory: 0033, 0034 and 0035 were committed to
 * `main` but never applied by `deploy-worker.yml`, so a schema could exist in the
 * repository and be missing from the environment that is supposed to prove it. A
 * hand-maintained list needs a machine check. The same class of bug on the production
 * path is worse, so production coverage is now enforced the same way staging is.
 *
 * Scope of the rules, stated so they are reviewable rather than magic:
 *  - every migration file must be referenced by at least one deployment path
 *    (a workflow, `worker/package.json` or `worker/schema.sql`);
 *  - every migration from STAGING_REQUIRED_FROM upwards must be applied exactly once by
 *    `deploy-worker.yml`, in ascending order;
 *  - every migration from PRODUCTION_REQUIRED_FROM upwards must be applied exactly once
 *    by `deploy-production.yml`, in ascending order, and production must apply its whole
 *    list in ascending order too;
 *  - a migration older than PRODUCTION_REQUIRED_FROM that production does not apply must
 *    be listed in PRODUCTION_LEGACY_EXCEPTIONS with a documented reason, so an omission
 *    cannot hide as "historical";
 *  - production must verify the schema objects that the newest migrations create, so a
 *    migration that ran but created nothing cannot pass as applied;
 *  - staging workflows must target the staging database with `--env staging --remote`;
 *  - the production workflow must target `paynex-db` only, never `--env staging`, never
 *    the staging Worker or database, never `--local`, and must keep its DEPLOY-PRODUCTION
 *    gate;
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
const STAGING_WORKER = "paynex-api-v2-staging";
const PRODUCTION_DB = "paynex-db";
const STAGING_REQUIRED_FROM = 31;
const PRODUCTION_REQUIRED_FROM = 33;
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

// Migrations the production workflow deliberately does not re-apply, each with the
// reason it is safe to omit. Production starts its list at 0009 because everything
// below was folded into the provisioned schema; anything new must be applied by the
// release path instead of being added here.
const PRODUCTION_LEGACY_EXCEPTIONS = new Map([
  ["0002_provider_events.sql", "provisioned via worker/schema.sql before the tracked release path"],
  ["0002_webhook_secret_encryption.sql", "provisioned via worker/schema.sql before the tracked release path"],
  ["0003_webhook_delivery_idempotency.sql", "provisioned via worker/schema.sql before the tracked release path"],
  ["0004_api_rate_limits.sql", "provisioned via worker/schema.sql before the tracked release path"],
  ["0005_universal_offers_and_fulfillment.sql", "provisioned via worker/schema.sql before the tracked release path"],
  ["0006_booking_and_provider_reference.sql", "provisioned via worker/schema.sql before the tracked release path"],
  ["0007_refund_requests.sql", "provisioned via worker/schema.sql before the tracked release path"],
  ["0008_verification_monitor.sql", "provisioned via worker/schema.sql before the tracked release path"]
]);

// Objects that the newest production migrations create. The release workflow must prove
// each one exists before it rolls the Worker, otherwise a silently skipped migration
// would only surface as a runtime error after deploy.
const REQUIRED_PRODUCTION_SCHEMA_OBJECTS = [
  { name: "personal_sweep_runs", migration: "0033_personal_sweep.sql" },
  { name: "personal_sweep_reminders", migration: "0033_personal_sweep.sql" },
  { name: "idx_rate_limits_window_started_at", migration: "0034_rate_limit_prune.sql" },
  { name: "admin_sessions", migration: "0035_admin_sessions.sql" },
  { name: "csp_reports", migration: "0036_csp_reports.sql" }
];

const FILE_RE = /^(\d{4})_([A-Za-z0-9_.-]+)\.sql$/;
const REF_RE = /migrations\/(\d{4})_([A-Za-z0-9_.-]+)\.sql/g;

const problems = [];
const notes = [];
const fail = (message) => problems.push(message);

const migrations = readdirSync(MIGRATION_DIR)
  .filter((name) => FILE_RE.test(name))
  .map((name) => ({ file: name, number: Number(name.match(FILE_RE)[1]) }))
  .sort((a, b) => a.number - b.number || a.file.localeCompare(b.file));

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
    notes.push(
      `sequence gap between ${String(distinct[index - 1]).padStart(4, "0")} and ${String(distinct[index]).padStart(4, "0")} (historical)`
    );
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

const referencesIn = (text) =>
  [...text.matchAll(REF_RE)].map((match) => ({
    number: Number(match[1]),
    file: `${match[1]}_${match[2]}.sql`
  }));

const countByFile = (references) => {
  const counts = new Map();
  for (const reference of references) counts.set(reference.file, (counts.get(reference.file) || 0) + 1);
  return counts;
};

// 3. the staging deployer must apply every recent migration, once, in order
const stagingText = corpus.find((entry) => entry.name === STAGING_DEPLOYER).text;
const stagingReferences = referencesIn(stagingText);
const stagingCounts = countByFile(stagingReferences);
for (const migration of migrations.filter((entry) => entry.number >= STAGING_REQUIRED_FROM)) {
  const count = stagingCounts.get(migration.file) || 0;
  if (count === 0) fail(`${STAGING_DEPLOYER} never applies ${migration.file}`);
  if (count > 1) fail(`${STAGING_DEPLOYER} applies ${migration.file} ${count} times`);
}
for (const file of stagingCounts.keys()) {
  if (!migrations.some((migration) => migration.file === file)) {
    fail(`${STAGING_DEPLOYER} references ${file}, which is not in ${MIGRATION_DIR}`);
  }
}
for (let index = 1; index < stagingReferences.length; index += 1) {
  if (stagingReferences[index].number < stagingReferences[index - 1].number) {
    fail(`${STAGING_DEPLOYER} applies ${stagingReferences[index].file} after ${stagingReferences[index - 1].file} (out of order)`);
  }
}

// 4. the production release path must apply every required migration, once, in order
const productionText = corpus.find((entry) => entry.name === PRODUCTION_WORKFLOW).text;
const productionReferences = referencesIn(productionText);
const productionCounts = countByFile(productionReferences);

for (const migration of migrations.filter((entry) => entry.number >= PRODUCTION_REQUIRED_FROM)) {
  const count = productionCounts.get(migration.file) || 0;
  if (count === 0) fail(`${PRODUCTION_WORKFLOW} never applies ${migration.file}, which production requires`);
  if (count > 1) fail(`${PRODUCTION_WORKFLOW} applies ${migration.file} ${count} times`);
}
for (const file of productionCounts.keys()) {
  if (!migrations.some((migration) => migration.file === file)) {
    fail(`${PRODUCTION_WORKFLOW} references ${file}, which is not in ${MIGRATION_DIR}`);
  }
}
for (const migration of migrations.filter((entry) => entry.number < PRODUCTION_REQUIRED_FROM)) {
  if (productionCounts.has(migration.file)) continue;
  if (PRODUCTION_LEGACY_EXCEPTIONS.has(migration.file)) continue;
  fail(
    `${PRODUCTION_WORKFLOW} does not apply ${migration.file} and it is not a documented legacy exception ` +
      `(add it to PRODUCTION_LEGACY_EXCEPTIONS only if it was applied when the database was provisioned)`
  );
}
for (const [file, reason] of PRODUCTION_LEGACY_EXCEPTIONS) {
  if (productionCounts.has(file)) {
    fail(`${PRODUCTION_WORKFLOW} applies ${file} although it is listed as a legacy exception (${reason})`);
  }
  if (!migrations.some((migration) => migration.file === file)) {
    fail(`PRODUCTION_LEGACY_EXCEPTIONS lists ${file}, which is not in ${MIGRATION_DIR}`);
  }
}
for (let index = 1; index < productionReferences.length; index += 1) {
  if (productionReferences[index].number < productionReferences[index - 1].number) {
    fail(
      `${PRODUCTION_WORKFLOW} applies ${productionReferences[index].file} after ` +
        `${productionReferences[index - 1].file} (out of order)`
    );
  }
}
// The name has to appear inside a read-only schema query, not merely as a file name or a
// step title: a migration file that is applied but never verified is exactly the failure
// mode this check exists for.
const verificationLines = productionText
  .split("\n")
  .filter((line) => /d1\s+execute/.test(line) && /sqlite_master|pragma_table_info/.test(line));
for (const object of REQUIRED_PRODUCTION_SCHEMA_OBJECTS) {
  if (!verificationLines.some((line) => line.includes(object.name))) {
    fail(
      `${PRODUCTION_WORKFLOW} never verifies ${object.name}, which ${object.migration} creates, ` +
        `so a skipped migration would only fail after the Worker rolls`
    );
  }
}
if (/(^|\s)--local\b/.test(productionText)) {
  fail(`${PRODUCTION_WORKFLOW} runs a --local command: the release path must exercise the real database`);
}
if (productionText.includes(STAGING_WORKER)) {
  fail(`${PRODUCTION_WORKFLOW} references the staging Worker ${STAGING_WORKER}`);
}
if (/--env[ =]staging\b/.test(productionText)) {
  fail(`${PRODUCTION_WORKFLOW} carries --env staging: production and staging targets must never mix`);
}

// 5. per-workflow environment targeting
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

// 6. production release stays gated, audit workflows stay guarded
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
  for (const problem of problems) console.error(` - ${problem}`);
  process.exit(1);
}

const highest = String(migrations[migrations.length - 1].number).padStart(4, "0");
const productionRequired = migrations.filter((entry) => entry.number >= PRODUCTION_REQUIRED_FROM).length;
for (const note of notes) console.log(`note: ${note}`);
console.log(
  `Migration tracking OK: ${migrations.length} files (highest ${highest}); every file is referenced; ` +
    `${STAGING_DEPLOYER} applies all migrations from ${String(STAGING_REQUIRED_FROM).padStart(4, "0")} upwards once, in order; ` +
    `${PRODUCTION_WORKFLOW} applies all ${productionRequired} migrations from ` +
    `${String(PRODUCTION_REQUIRED_FROM).padStart(4, "0")} upwards once, in order, plus ` +
    `${productionReferences.length - productionRequired} earlier ones, verifies ` +
    `${REQUIRED_PRODUCTION_SCHEMA_OBJECTS.length} schema objects and keeps its gate; ` +
    `staging workflows target ${STAGING_DB}; production targets ${PRODUCTION_DB} only.`
);
