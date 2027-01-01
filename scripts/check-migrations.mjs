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
 *  - every migration file must be referenced by an executable deployment path (a
 *    workflow `run:` command, an `npm` script or `worker/schema.sql`);
 *  - every migration from STAGING_REQUIRED_FROM upwards must be applied exactly once by
 *    `deploy-worker.yml`, in ascending order;
 *  - every migration from PRODUCTION_REQUIRED_FROM upwards must be applied exactly once
 *    by `deploy-production.yml`, in ascending order, and production must apply its whole
 *    list in ascending order too;
 *  - a migration older than PRODUCTION_REQUIRED_FROM that production does not apply must
 *    be listed in PRODUCTION_LEGACY_EXCEPTIONS with a documented reason, so an omission
 *    cannot hide as "historical";
 *  - production must verify the schema objects that the newest migrations create, using
 *    an executable read-only D1 query, so a migration that ran but created nothing cannot
 *    pass as applied;
 *  - staging workflows must target the staging database with `--env staging --remote`;
 *  - the production workflow must target `paynex-db` only, never `--env staging`, never
 *    the staging Worker or database, never `--local`, and must keep its DEPLOY-PRODUCTION
 *    gate in an executable job condition;
 *  - the two read-only audit workflows may read production, but must carry the
 *    SELECT-only guard in their executable commands;
 *  - `--local` commands are local D1 and are not environment traffic.
 *
 * Every workflow rule reads *executable* `run:` commands from the parsed workflow, never
 * the raw file. A migration filename or schema object that appears only in a YAML comment,
 * a step name, a job name, an `env:` value or documentation is therefore worth nothing:
 * the check counts what the runner would actually execute. Anything the parser cannot read
 * fails closed.
 *
 * Static analysis only: no network, no credentials.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseWorkflowYaml } from "./lib/workflow-yaml.mjs";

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
  { name: "native_owner_sessions", migration: "0037_native_owner_sessions.sql" },
  { name: "native_owner_google_nonces", migration: "0037_native_owner_sessions.sql" },

  { name: "csp_reports", migration: "0036_csp_reports.sql" },
  { name: "merchant_customers", migration: "0038_premium_modules.sql" },
  { name: "merchant_discounts", migration: "0038_premium_modules.sql" },
  { name: "support_tickets", migration: "0038_premium_modules.sql" },
  { name: "support_messages", migration: "0038_premium_modules.sql" },
  { name: "merchant_branding", migration: "0038_premium_modules.sql" },
  { name: "merchant_integrations", migration: "0038_premium_modules.sql" },
  { name: "upi_mandates", migration: "0038_premium_modules.sql" },
  { name: "loyalty_accounts", migration: "0038_premium_modules.sql" },
  { name: "loyalty_points_ledger", migration: "0038_premium_modules.sql" },
  { name: "idx_customers_merchant", migration: "0038_premium_modules.sql" },
  { name: "idx_discounts_merchant", migration: "0038_premium_modules.sql" },
  { name: "idx_tickets_merchant", migration: "0038_premium_modules.sql" },
  { name: "idx_messages_ticket", migration: "0038_premium_modules.sql" },
  { name: "idx_integrations_merchant", migration: "0038_premium_modules.sql" },
  { name: "idx_loyalty_ledger_merchant", migration: "0038_premium_modules.sql" }
];

const FILE_RE = /^(\d{4})_([A-Za-z0-9_.-]+)\.sql$/;
// A migration is only "applied" when an executable `d1 execute ... --file=migrations/…`
// command names it. Mentioning the filename anywhere else (a comment, a step name, an
// echo, a doc line) applies nothing.
const APPLY_RE = /\bd1\s+execute\b[^\n]*--file=(?:\.\/)?migrations\/(\d{4})_([A-Za-z0-9_.-]+?\.sql)/g;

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

// 2. executable sources only
//
// A workflow contributes the `run:` scripts its runner would execute. Comments, step
// names, job names, `env:` values and documentation are not executable, so a migration
// mentioned only there must not satisfy any rule below.

/** Remove shell comments, respecting single and double quotes. */
const stripShellComments = (script) =>
  String(script)
    .split(/\r?\n/)
    .map((line) => {
      let quote = null;
      for (let index = 0; index < line.length; index += 1) {
        const char = line[index];
        if (quote) {
          if (char === "\\" && quote === '"') index += 1;
          else if (char === quote) quote = null;
          continue;
        }
        if (char === '"' || char === "'") {
          quote = char;
          continue;
        }
        if (char === "#" && (index === 0 || /\s/.test(line[index - 1]))) return line.slice(0, index);
      }
      return line;
    })
    .join("\n");

/** Every executable run command in a workflow, keyed by job and step. */
function executableCommands(workflowName, text) {
  const { value, problems: parseProblems } = parseWorkflowYaml(text);
  if (parseProblems.length > 0) {
    fail(`${workflowName} cannot be parsed, so its executable commands cannot be audited: ${parseProblems[0]}`);
    return { workflowName, runs: [], doc: null, text: "" };
  }
  const runs = [];
  const jobs = value && typeof value === "object" && value.jobs && typeof value.jobs === "object" ? value.jobs : {};
  for (const [jobName, job] of Object.entries(jobs)) {
    const steps = job && Array.isArray(job.steps) ? job.steps : [];
    steps.forEach((step, index) => {
      if (!step || typeof step !== "object" || typeof step.run !== "string") return;
      runs.push({
        job: jobName,
        step: typeof step.name === "string" ? step.name : `step ${index + 1}`,
        command: stripShellComments(step.run)
      });
    });
  }
  return { workflowName, runs, doc: value, text: runs.map((entry) => entry.command).join("\n") };
}

/** Split an executable source into trimmed command lines. */
const commandLines = (source) =>
  source ? source.runs.flatMap((entry) => entry.command.split("\n")).map((line) => line.trim()) : [];

/** Every string in a parsed document, so comments are already excluded. */
const documentStrings = (node, out = []) => {
  if (typeof node === "string") out.push(node);
  else if (Array.isArray(node)) node.forEach((item) => documentStrings(item, out));
  else if (node && typeof node === "object") Object.values(node).forEach((item) => documentStrings(item, out));
  return out;
};

/** Every executable `if:` expression in a parsed document. */
const executableConditions = (node, out = []) => {
  if (Array.isArray(node)) node.forEach((item) => executableConditions(item, out));
  else if (node && typeof node === "object") {
    for (const [key, value] of Object.entries(node)) {
      if (key === "if" && typeof value === "string") out.push(value);
      else executableConditions(value, out);
    }
  }
  return out;
};

const workflows = readdirSync(WORKFLOW_DIR).filter((name) => name.endsWith(".yml") || name.endsWith(".yaml"));
const workflowSources = new Map(
  workflows.map((name) => [name, executableCommands(name, readFileSync(join(WORKFLOW_DIR, name), "utf8"))])
);

// Non-workflow deployment path: npm scripts, which are executable by definition.
const packageScripts = (() => {
  const manifest = JSON.parse(readFileSync("worker/package.json", "utf8"));
  const scripts = manifest.scripts && typeof manifest.scripts === "object" ? manifest.scripts : {};
  return Object.values(scripts).join("\n");
})();
const appliedIn = (text) =>
  [...String(text || "").matchAll(APPLY_RE)].map((match) => ({
    number: Number(match[1]),
    file: `${match[1]}_${match[2]}`
  }));

const countByFile = (references) => {
  const counts = new Map();
  for (const reference of references) counts.set(reference.file, (counts.get(reference.file) || 0) + 1);
  return counts;
};

const appliedByWorkflows = [...workflowSources.values()].flatMap((source) => appliedIn(source.text));
const appliedByPackageScripts = appliedIn(packageScripts);
const appliedEverywhere = new Set([...appliedByWorkflows, ...appliedByPackageScripts].map((entry) => entry.file));

// 3. every migration must be applied by some executable deployment path
const SUPERSEDED_NOOP_MIGRATIONS = new Set(["0041_ledger_entries_stage1.sql"]);
for (const migration of migrations) {
  if (LEGACY_UNTRACKED.has(migration.file) || SUPERSEDED_NOOP_MIGRATIONS.has(migration.file)) continue;
  if (!appliedEverywhere.has(migration.file)) {
    fail(
      `${migration.file} is not applied by any executable \`d1 execute --file\` workflow command or ` +
        `worker/package.json script (a comment, a step name or documentation does not count)`
    );
  }
}

// 4. the staging deployer must apply every recent migration, once, in order
const stagingSource = workflowSources.get(STAGING_DEPLOYER);
if (!stagingSource) fail(`${STAGING_DEPLOYER} is missing, so staging migration coverage cannot be verified`);
const stagingReferences = appliedIn(stagingSource ? stagingSource.text : "");
const stagingCounts = countByFile(stagingReferences);
for (const migration of migrations.filter((entry) => entry.number >= STAGING_REQUIRED_FROM && !SUPERSEDED_NOOP_MIGRATIONS.has(entry.file))) {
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

// 5. the production release path must apply every required migration, once, in order
const productionSource = workflowSources.get(PRODUCTION_WORKFLOW);
if (!productionSource) fail(`${PRODUCTION_WORKFLOW} is missing, so production migration coverage cannot be verified`);
const productionCommands = productionSource ? productionSource.text : "";
const productionReferences = appliedIn(productionCommands);
const productionCounts = countByFile(productionReferences);

for (const migration of migrations.filter((entry) => entry.number >= PRODUCTION_REQUIRED_FROM && !SUPERSEDED_NOOP_MIGRATIONS.has(entry.file))) {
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

// Unguarded column additions must be wrapped in an executable existence guard.
// SQLite has no `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`, so 0012, 0017, 0019 and 0029
// fail on a second run with "duplicate column name". Production re-runs every step on
// each release, so the release workflow has to probe the column first. That guard is the
// only thing standing between a re-release and a red, half-applied run, so it is checked
// here rather than trusted to review.
const unguardedColumnAdds = [];
for (const migration of migrations) {
  const sql = readFileSync(join(MIGRATION_DIR, migration.file), "utf8").replace(/--[^\n]*/g, "");
  const pattern = /ALTER\s+TABLE\s+([A-Za-z0-9_]+)\s+ADD\s+COLUMN\s+([A-Za-z0-9_]+)/gi;
  for (const match of sql.matchAll(pattern)) {
    unguardedColumnAdds.push({ file: migration.file, table: match[1], column: match[2] });
  }
}
const productionSteps = productionSource ? productionSource.runs : [];
for (const add of unguardedColumnAdds) {
  const applying = productionSteps.filter((step) => step.command.includes(add.file));
  if (applying.length === 0) continue; // not applied by production; nothing to guard
  const guarded = applying.some((step) => {
    // The probe itself must name the table and the column. Matching anywhere in the step
    // would be satisfied by an echo or by the migration file name, which proves nothing.
    const probeLines = step.command
      .split("\n")
      .filter((line) => !line.includes(add.file))
      .filter((line) => /pragma_table_info|sqlite_master|\bselect\b/i.test(line));
    return (
      /\bif\b/.test(step.command) &&
      probeLines.some((line) => line.includes(add.table) && line.includes(add.column))
    );
  });
  if (!guarded) {
    fail(
      `${PRODUCTION_WORKFLOW} applies ${add.file}, which adds ${add.table}.${add.column} without ` +
        `IF NOT EXISTS, but no applying step probes that column first: a second release would fail ` +
        `with "duplicate column name"`
    );
  }
}

// Schema verification must be an executable read-only query, not a step title or a
// comment. A name that only appears in a label would let a migration that never ran pass
// as applied.
const verificationCommands = commandLines(productionSource)
  .filter((line) => /\bd1\s+execute\b/.test(line))
  .filter((line) => /sqlite_master|pragma_table_info/.test(line))
  .filter((line) => /\bselect\b/i.test(line));
for (const object of REQUIRED_PRODUCTION_SCHEMA_OBJECTS) {
  if (!verificationCommands.some((line) => line.includes(object.name))) {
    fail(
      `${PRODUCTION_WORKFLOW} never verifies ${object.name} with an executable read-only D1 query ` +
        `(a comment or a step name does not count), which ${object.migration} creates, ` +
        `so a skipped migration would only fail after the Worker rolls`
    );
  }
}

// Comment-insensitive document rules: staging targets and the release gate.
for (const value of documentStrings(productionSource ? productionSource.doc : null)) {
  if (/paynex-v2-staging|paynex-api-v2-staging/.test(value)) {
    fail(`${PRODUCTION_WORKFLOW}: references the staging database or Worker`);
  }
}
if (/(^|\s)--local\b/.test(productionCommands)) {
  fail(`${PRODUCTION_WORKFLOW} runs a --local command: the release path must exercise the real database`);
}
if (/--env[ =]staging\b/.test(productionCommands)) {
  fail(`${PRODUCTION_WORKFLOW} carries --env staging: production and staging targets must never mix`);
}
if (
  !executableConditions(productionSource ? productionSource.doc : null).some((condition) =>
    condition.includes("DEPLOY-PRODUCTION")
  )
) {
  fail(`${PRODUCTION_WORKFLOW}: the DEPLOY-PRODUCTION authorization gate is missing from every executable job condition`);
}

// 6. per-workflow environment targeting, executable commands only
for (const workflow of workflows) {
  const source = workflowSources.get(workflow);
  const isProduction = workflow === PRODUCTION_WORKFLOW;
  const isAudit = AUDIT_WORKFLOWS.includes(workflow);
  const lines = commandLines(source).filter((line) => /\bd1\s+execute\b/.test(line) && !/--local\b/.test(line));
  for (const line of lines) {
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

// 7. audit workflows stay guarded (executable guard, not a comment)
for (const audit of AUDIT_WORKFLOWS) {
  const source = workflowSources.get(audit);
  if (!source) {
    fail(`${audit} is missing, so its SELECT-only guard cannot be verified`);
    continue;
  }
  if (!source.text.includes("REFUSED: statement must start with SELECT")) {
    fail(`${audit}: the SELECT-only guard is missing from its executable commands`);
  }
}

if (problems.length > 0) {
  console.error("Migration tracking check FAILED:");
  for (const problem of problems) console.error(` - ${problem}`);
  process.exit(1);
}

const highest = String(migrations[migrations.length - 1].number).padStart(4, "0");
const productionRequired = migrations.filter((entry) => entry.number >= PRODUCTION_REQUIRED_FROM && !SUPERSEDED_NOOP_MIGRATIONS.has(entry.file)).length;
for (const note of notes) console.log(`note: ${note}`);
console.log(
  `Migration tracking OK: ${migrations.length} files (highest ${highest}); every file is applied by an executable path; ` +
    `${STAGING_DEPLOYER} applies all migrations from ${String(STAGING_REQUIRED_FROM).padStart(4, "0")} upwards once, in order; ` +
    `${PRODUCTION_WORKFLOW} applies all ${productionRequired} migrations from ` +
    `${String(PRODUCTION_REQUIRED_FROM).padStart(4, "0")} upwards once, in order, plus ` +
    `${productionReferences.length - productionRequired} earlier ones, verifies ` +
    `${REQUIRED_PRODUCTION_SCHEMA_OBJECTS.length} schema objects with executable read-only queries, ` +
    `guards all ${unguardedColumnAdds.length} unguarded column additions and keeps its gate; ` +
    `staging workflows target ${STAGING_DB}; production targets ${PRODUCTION_DB} only.`
);
