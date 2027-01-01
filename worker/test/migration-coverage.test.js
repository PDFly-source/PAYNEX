// Regression tests for scripts/check-migrations.mjs.
//
// Each case copies the real repository's migration and workflow files into a temporary
// tree, applies one deliberate defect, and runs the checker as CI runs it. That way the
// production-coverage rules are proven against the real files instead of a hand-written
// fixture that could drift away from them.

import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const CHECKER = join(REPO_ROOT, "scripts/check-migrations.mjs");
const PRODUCTION_WORKFLOW = join(".github", "workflows", "deploy-production.yml");
const STAGING_WORKFLOW = join(".github", "workflows", "deploy-worker.yml");

function buildTree(mutate) {
  const root = mkdtempSync(join(tmpdir(), "paynex-migrations-"));
  cpSync(join(REPO_ROOT, "worker", "migrations"), join(root, "worker", "migrations"), { recursive: true });
  cpSync(join(REPO_ROOT, "worker", "schema.sql"), join(root, "worker", "schema.sql"));
  cpSync(join(REPO_ROOT, "worker", "package.json"), join(root, "worker", "package.json"));
  cpSync(join(REPO_ROOT, ".github", "workflows"), join(root, ".github", "workflows"), { recursive: true });
  if (mutate) mutate(root);
  return root;
}

function runChecker(root) {
  const result = spawnSync(process.execPath, [CHECKER], { cwd: root, encoding: "utf8" });
  return { status: result.status, output: `${result.stdout ?? ""}${result.stderr ?? ""}` };
}

function editFile(root, relativePath, edit) {
  const path = join(root, relativePath);
  const before = readFileSync(path, "utf8");
  const after = edit(before);
  assert.notEqual(after, before, `fixture edit to ${relativePath} changed nothing`);
  writeFileSync(path, after);
}

function check(root) {
  try {
    return runChecker(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("the real tree passes migration tracking", () => {
  const root = buildTree();
  const { status, output } = check(root);
  assert.equal(status, 0, output);
  assert.match(output, /Migration tracking OK/);
  assert.match(output, /deploy-production\.yml applies all 11 migrations from 0033 upwards once, in order/);
});

test("production must apply 0033_personal_sweep.sql", () => {
  const root = buildTree((tree) =>
    editFile(tree, PRODUCTION_WORKFLOW, (text) =>
      text.replace(
        "        run: npx wrangler@4.173.0 d1 execute paynex-db --remote --file=./migrations/0033_personal_sweep.sql\n",
        ""
      )
    )
  );
  const { status, output } = check(root);
  assert.equal(status, 1, output);
  assert.match(output, /never applies 0033_personal_sweep\.sql/);
});

test("production must apply 0034_rate_limit_prune.sql", () => {
  const root = buildTree((tree) =>
    editFile(tree, PRODUCTION_WORKFLOW, (text) =>
      text.replace(
        "        run: npx wrangler@4.173.0 d1 execute paynex-db --remote --file=./migrations/0034_rate_limit_prune.sql\n",
        ""
      )
    )
  );
  const { status, output } = check(root);
  assert.equal(status, 1, output);
  assert.match(output, /never applies 0034_rate_limit_prune\.sql/);
});

test("production must apply 0038_premium_modules.sql", () => {
  const root = buildTree((tree) =>
    editFile(tree, PRODUCTION_WORKFLOW, (text) =>
      text.replace(
        "        run: npx wrangler@4.173.0 d1 execute paynex-db --remote --file=./migrations/0038_premium_modules.sql\n",
        ""
      )
    )
  );
  const { status, output } = check(root);
  assert.equal(status, 1, output);
  assert.match(output, /never applies 0038_premium_modules\.sql/);
});

test("production must apply 0035_admin_sessions.sql", () => {
  const root = buildTree((tree) =>
    editFile(tree, PRODUCTION_WORKFLOW, (text) =>
      text.replace(
        "        run: npx wrangler@4.173.0 d1 execute paynex-db --remote --file=./migrations/0035_admin_sessions.sql\n",
        ""
      )
    )
  );
  const { status, output } = check(root);
  assert.equal(status, 1, output);
  assert.match(output, /never applies 0035_admin_sessions\.sql/);
});

test("production must apply 0036_csp_reports.sql", () => {
  const root = buildTree((tree) =>
    editFile(tree, PRODUCTION_WORKFLOW, (text) =>
      text.replace(
        "        run: npx wrangler@4.173.0 d1 execute paynex-db --remote --file=./migrations/0036_csp_reports.sql\n",
        ""
      )
    )
  );
  const { status, output } = check(root);
  assert.equal(status, 1, output);
  assert.match(output, /never applies 0036_csp_reports\.sql/);
});

test("production must not apply the same migration twice", () => {
  const root = buildTree((tree) =>
    editFile(tree, PRODUCTION_WORKFLOW, (text) =>
      text.replace(
        "      - name: Apply rate limit pruning migration (idempotent)\n",
        "      - name: Apply rate limit pruning migration again (idempotent)\n        run: npx wrangler@4.173.0 d1 execute paynex-db --remote --file=./migrations/0034_rate_limit_prune.sql\n      - name: Apply rate limit pruning migration (idempotent)\n"
      )
    )
  );
  const { status, output } = check(root);
  assert.equal(status, 1, output);
  assert.match(output, /applies 0034_rate_limit_prune\.sql 2 times/);
});

test("production must apply its migrations in ascending order", () => {
  const root = buildTree((tree) =>
    editFile(tree, PRODUCTION_WORKFLOW, (text) => {
      const line0033 = "      - name: Apply personal sweep automation schema (idempotent)\n        run: npx wrangler@4.173.0 d1 execute paynex-db --remote --file=./migrations/0033_personal_sweep.sql\n        env:\n          CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}\n";
      assert.ok(text.includes(line0033), "fixture drift: the 0033 step changed shape");
      const without = text.replace(line0033, "");
      return without.replace("      - name: Deploy production Worker and dashboard assets\n", `${line0033}      - name: Deploy production Worker and dashboard assets\n`);
    })
  );
  const { status, output } = check(root);
  assert.equal(status, 1, output);
  assert.match(output, /out of order/);
});

test("production must verify the csp_reports table before deploying", () => {
  const root = buildTree((tree) =>
    editFile(tree, PRODUCTION_WORKFLOW, (text) =>
      text.replace(
        "          npx wrangler@4.173.0 d1 execute paynex-db --remote --command \"SELECT name FROM sqlite_master WHERE type='table' AND name='csp_reports'\" --json\n",
        ""
      )
    )
  );
  const { status, output } = check(root);
  assert.equal(status, 1, output);
  assert.match(output, /never verifies csp_reports/);
});

test("production must verify the admin_sessions table before deploying", () => {
  const root = buildTree((tree) =>
    editFile(tree, PRODUCTION_WORKFLOW, (text) =>
      text.replace(
        "          npx wrangler@4.173.0 d1 execute paynex-db --remote --command \"SELECT name FROM sqlite_master WHERE type='table' AND name='admin_sessions'\" --json\n",
        ""
      )
    )
  );
  const { status, output } = check(root);
  assert.equal(status, 1, output);
  assert.match(output, /never verifies admin_sessions/);
});

test("production must verify the 0034 retention index before deploying", () => {
  const root = buildTree((tree) =>
    editFile(tree, PRODUCTION_WORKFLOW, (text) =>
      text.replace(
        "          npx wrangler@4.173.0 d1 execute paynex-db --remote --command \"SELECT name FROM sqlite_master WHERE type='index' AND name='idx_rate_limits_window_started_at'\" --json\n",
        ""
      )
    )
  );
  const { status, output } = check(root);
  assert.equal(status, 1, output);
  assert.match(output, /never verifies idx_rate_limits_window_started_at/);
});

test("a silently dropped earlier production migration fails instead of hiding as legacy", () => {
  const root = buildTree((tree) =>
    editFile(tree, PRODUCTION_WORKFLOW, (text) =>
      text.replace(
        "          npx wrangler@4.173.0 d1 execute paynex-db --remote --file=./migrations/0009_gateway_applications.sql\n",
        ""
      )
    )
  );
  const { status, output } = check(root);
  assert.equal(status, 1, output);
  assert.match(output, /does not apply 0009_gateway_applications\.sql/);
});

test("production and staging targets cannot be mixed", () => {
  const root = buildTree((tree) =>
    editFile(tree, PRODUCTION_WORKFLOW, (text) =>
      text.replace(
        "        run: npx wrangler@4.173.0 d1 execute paynex-db --remote --file=./migrations/0036_csp_reports.sql\n",
        "        run: npx wrangler@4.173.0 d1 execute paynex-db --remote --file=./migrations/0036_csp_reports.sql --env staging\n"
      )
    )
  );
  const { status, output } = check(root);
  assert.equal(status, 1, output);
  assert.match(output, /production and staging targets must never mix/);
});

test("the production release path must not run --local commands", () => {
  const root = buildTree((tree) =>
    editFile(tree, PRODUCTION_WORKFLOW, (text) =>
      text.replace(
        "        run: npx wrangler@4.173.0 d1 execute paynex-db --remote --file=./migrations/0036_csp_reports.sql\n",
        "        run: npx wrangler@4.173.0 d1 execute paynex-db --local --file=./migrations/0036_csp_reports.sql\n"
      )
    )
  );
  const { status, output } = check(root);
  assert.equal(status, 1, output);
  assert.match(output, /--local command/);
});

test("the staging deployer must still apply 0036_csp_reports.sql", () => {
  const root = buildTree((tree) =>
    editFile(tree, STAGING_WORKFLOW, (text) =>
      text.replace(
        "        run: npx wrangler@4.173.0 d1 execute paynex-v2-staging --remote --file=./migrations/0036_csp_reports.sql --env staging\n",
        ""
      )
    )
  );
  const { status, output } = check(root);
  assert.equal(status, 1, output);
  assert.match(output, /deploy-worker\.yml never applies 0036_csp_reports\.sql/);
});

// ---------------------------------------------------------------------------
// Executable-only evidence: a comment, a step name or an echo applies nothing.
// ---------------------------------------------------------------------------

test("a migration filename that appears only in a comment is not applied", () => {
  const root = buildTree((tree) =>
    editFile(tree, PRODUCTION_WORKFLOW, (text) =>
      text.replace(
        "        run: npx wrangler@4.173.0 d1 execute paynex-db --remote --file=./migrations/0036_csp_reports.sql\n",
        "        run: |\n          # npx wrangler@4.173.0 d1 execute paynex-db --remote --file=./migrations/0036_csp_reports.sql\n"
      )
    )
  );
  const { status, output } = check(root);
  assert.equal(status, 1, output);
  assert.match(output, /never applies 0036_csp_reports\.sql/);
});

test("a migration filename that appears only in a step name is not applied", () => {
  const root = buildTree((tree) =>
    editFile(tree, PRODUCTION_WORKFLOW, (text) =>
      text
        .replace(
          "      - name: Apply admin session migration (idempotent)\n        run: npx wrangler@4.173.0 d1 execute paynex-db --remote --file=./migrations/0035_admin_sessions.sql\n",
          "      - name: Apply 0035_admin_sessions.sql (idempotent)\n        run: echo \"the admin session schema is handled by the staging deployer\"\n"
        )
    )
  );
  const { status, output } = check(root);
  assert.equal(status, 1, output);
  assert.match(output, /never applies 0035_admin_sessions\.sql/);
});

test("a migration filename that appears only in an echo is not applied", () => {
  const root = buildTree((tree) =>
    editFile(tree, PRODUCTION_WORKFLOW, (text) =>
      text.replace(
        "        run: npx wrangler@4.173.0 d1 execute paynex-db --remote --file=./migrations/0033_personal_sweep.sql\n",
        "        run: echo \"0033_personal_sweep.sql\"\n"
      )
    )
  );
  const { status, output } = check(root);
  assert.equal(status, 1, output);
  assert.match(output, /never applies 0033_personal_sweep\.sql/);
});

test("a schema object that appears only in a comment is not verified", () => {
  const root = buildTree((tree) =>
    editFile(tree, PRODUCTION_WORKFLOW, (text) =>
      text.replace(
        "          npx wrangler@4.173.0 d1 execute paynex-db --remote --command \"SELECT name FROM sqlite_master WHERE type='table' AND name='csp_reports'\" --json\n",
        "          # npx wrangler@4.173.0 d1 execute paynex-db --remote --command \"SELECT name FROM sqlite_master WHERE type='table' AND name='csp_reports'\" --json\n"
      )
    )
  );
  const { status, output } = check(root);
  assert.equal(status, 1, output);
  assert.match(output, /never verifies csp_reports with an executable read-only D1 query/);
});

test("a schema object that appears only in a step name is not verified", () => {
  const root = buildTree((tree) =>
    editFile(tree, PRODUCTION_WORKFLOW, (text) =>
      text
        .replace(
          "      - name: Verify production schema before Worker rollout\n",
          "      - name: Verify production schema (admin_sessions) before Worker rollout\n"
        )
        .replace(
          "          npx wrangler@4.173.0 d1 execute paynex-db --remote --command \"SELECT name FROM sqlite_master WHERE type='table' AND name='admin_sessions'\" --json\n",
          ""
        )
    )
  );
  const { status, output } = check(root);
  assert.equal(status, 1, output);
  assert.match(output, /never verifies admin_sessions with an executable read-only D1 query/);
});

test("a new migration mentioned only in a comment is not tracked at all", () => {
  const root = buildTree((tree) => {
    writeFileSync(
      join(tree, "worker", "migrations", "0037_future.sql"),
      "CREATE TABLE IF NOT EXISTS future_thing (id TEXT PRIMARY KEY);\n"
    );
    editFile(tree, PRODUCTION_WORKFLOW, (text) =>
      text.replace(
        "      - name: Apply CSP report schema (idempotent)\n",
        "      # 0037_future.sql is applied by a future release\n      - name: Apply CSP report schema (idempotent)\n"
      )
    );
  });
  const { status, output } = check(root);
  assert.equal(status, 1, output);
  assert.match(output, /0037_future\.sql is not applied by any executable/);
});

// ---------------------------------------------------------------------------
// Unguarded column additions need an executable existence guard.
// ---------------------------------------------------------------------------

test("a bare ALTER TABLE step without a column probe fails", () => {
  const root = buildTree((tree) =>
    editFile(tree, PRODUCTION_WORKFLOW, (text) =>
      text.replace(
        '        run: |\n          set -euo pipefail\n          schema="$(npx wrangler@4.173.0 d1 execute paynex-db --remote --command "SELECT COUNT(*) AS present FROM pragma_table_info(\'merchants\') WHERE name = \'upi_account_type\'" --json)"\n          if printf \'%s\' "$schema" | grep -Eq \'"present"[[:space:]]*:[[:space:]]*1\'; then\n            echo "upi_account_type already exists; skipping."\n          else\n            npx wrangler@4.173.0 d1 execute paynex-db --remote --file=./migrations/0012_merchant_upi_account_type.sql\n          fi\n',
        "        run: npx wrangler@4.173.0 d1 execute paynex-db --remote --file=./migrations/0012_merchant_upi_account_type.sql\n"
      )
    )
  );
  const { status, output } = check(root);
  assert.equal(status, 1, output);
  assert.match(output, /adds merchants\.upi_account_type without IF NOT EXISTS/);
});

test("a bare ALTER TABLE step whose probe names the wrong column fails", () => {
  const root = buildTree((tree) =>
    editFile(tree, PRODUCTION_WORKFLOW, (text) =>
      text.replace("WHERE name = 'upi_account_type'", "WHERE name = 'upi_account_kind'")
    )
  );
  const { status, output } = check(root);
  assert.equal(status, 1, output);
  assert.match(output, /adds merchants\.upi_account_type without IF NOT EXISTS/);
});
