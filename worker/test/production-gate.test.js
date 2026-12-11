// Regression tests for the production release gate.
//
// Two layers:
//  1. every rule is proven against the REAL workflow (mutate it, the gate must fail);
//  2. deliberately unsafe synthetic workflows prove the rules are not satisfied by
//     coincidence of wording, and that a safe synthetic workflow only passes when every
//     required condition is present.
//
// The gate is structural, so a comment that mentions `contains()` or a `run:` script that
// echoes the confirmation phrase must neither satisfy nor trip a rule. Both directions
// are tested here, because the previous checker was textual and the synthetic fixture
// passed while enforcing neither the event name nor the main branch.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  inspectProductionGate,
  inspectWorkflowCredentials,
  main
} from "../../scripts/check-production-gate.mjs";

const REAL = readFileSync(new URL("../../.github/workflows/deploy-production.yml", import.meta.url), "utf8");

const REAL_CONDITION =
  "if: github.ref == 'refs/heads/main' && github.event_name == 'workflow_dispatch' && " +
  "inputs.release_confirmation == 'DEPLOY-PRODUCTION' && inputs.google_oauth_redirect_ready == true";

function mutateReal(search, replacement) {
  assert.ok(REAL.includes(search), `fixture drift: the real workflow no longer contains ${JSON.stringify(search)}`);
  return REAL.replace(search, replacement);
}

function violationsOf(text) {
  return [...new Set([...inspectProductionGate(text), ...inspectWorkflowCredentials(text)])];
}

function assertUnsafe(text, expectedFragment) {
  const violations = violationsOf(text);
  assert.ok(
    violations.some((violation) => violation.includes(expectedFragment)),
    `expected a violation containing ${JSON.stringify(expectedFragment)}, got: ${violations.join(" | ") || "(none)"}`
  );
}

const SAFE = `name: Deploy production (guarded)
on:
  workflow_dispatch:
    inputs:
      release_confirmation:
        description: Type DEPLOY-PRODUCTION to approve the guarded release
        required: true
        type: string
      google_oauth_redirect_ready:
        description: Confirm the Google OAuth redirect URI is registered
        required: true
        type: boolean
        default: false
permissions:
  contents: read
jobs:
  production-release:
    if: github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main' && inputs.release_confirmation == 'DEPLOY-PRODUCTION' && inputs.google_oauth_redirect_ready == true
    runs-on: ubuntu-latest
    environment:
      name: production
      url: https://paynex-api.example.workers.dev/health
    steps:
      - uses: actions/checkout@v4
      - name: Apply CSP report schema (idempotent)
        run: npx wrangler@4.173.0 d1 execute paynex-db --remote --file=./migrations/0036_csp_reports.sql
        env:
          CLOUDFLARE_API_TOKEN: \${{ secrets.CLOUDFLARE_API_TOKEN }}
      - name: Deploy production Worker
        run: npx wrangler@4.173.0 deploy
        env:
          CLOUDFLARE_API_TOKEN: \${{ secrets.CLOUDFLARE_API_TOKEN }}
`;

// ---------------------------------------------------------------------------
// 1. The real workflow
// ---------------------------------------------------------------------------

test("the real workflow passes the structural gate and the credential audit", () => {
  assert.deepEqual(inspectProductionGate(REAL), []);
  assert.deepEqual(inspectWorkflowCredentials(REAL), []);
});

test("real: a gate without the event-name restriction fails", () => {
  const text = mutateReal(REAL_CONDITION, REAL_CONDITION.replace("github.event_name == 'workflow_dispatch' && ", ""));
  assertUnsafe(text, "github.event_name == 'workflow_dispatch'");
});

test("real: a gate without the main-branch restriction fails", () => {
  const text = mutateReal(REAL_CONDITION, REAL_CONDITION.replace("github.ref == 'refs/heads/main' && ", ""));
  assertUnsafe(text, "github.ref == 'refs/heads/main'");
});

test("real: a gate without the OAuth acknowledgement fails", () => {
  const text = mutateReal(REAL_CONDITION, REAL_CONDITION.replace(" && inputs.google_oauth_redirect_ready == true", ""));
  assertUnsafe(text, "google_oauth_redirect_ready");
});

test("real: the OAuth acknowledgement must be a boolean input", () => {
  const text = mutateReal(
    "        required: true\n        type: boolean\n        default: false",
    "        required: true\n        type: string\n        default: false"
  );
  assertUnsafe(text, "must declare type: boolean");
});

test("real: an OAuth input with no type fails", () => {
  const text = mutateReal(
    "        required: true\n        type: boolean\n        default: false",
    "        required: true\n        default: false"
  );
  assertUnsafe(text, "must declare type: boolean");
});

test("real: an OAuth input defaulting to true fails", () => {
  const text = mutateReal(
    "        required: true\n        type: boolean\n        default: false",
    "        required: true\n        type: boolean\n        default: true"
  );
  assertUnsafe(text, "must default to false");
});

test("real: an OAuth input defaulting to the string 'true' fails", () => {
  const text = mutateReal(
    "        required: true\n        type: boolean\n        default: false",
    "        required: true\n        type: boolean\n        default: 'true'"
  );
  assertUnsafe(text, "must default to false");
});

test("real: an OAuth input that is not required fails", () => {
  const text = mutateReal(
    "        required: true\n        type: boolean\n        default: false",
    "        required: false\n        type: boolean\n        default: false"
  );
  assertUnsafe(text, "not declared required");
});

test("real: a bare truthy OAuth reference is not explicit enough", () => {
  const text = mutateReal(
    REAL_CONDITION,
    REAL_CONDITION.replace(" && inputs.google_oauth_redirect_ready == true", " && inputs.google_oauth_redirect_ready")
  );
  assertUnsafe(text, "explicit inputs.google_oauth_redirect_ready == true");
});

test("real: the OAuth acknowledgement condition is explicitly truthy", () => {
  assert.match(REAL, /inputs\.google_oauth_redirect_ready\s*==\s*true/);
});

test("real: the wrong event in the condition fails", () => {
  const text = mutateReal(REAL_CONDITION, REAL_CONDITION.replace("github.event_name == 'workflow_dispatch'", "github.event_name == 'push'"));
  assertUnsafe(text, "github.event_name == 'workflow_dispatch'");
  assertUnsafe(text, "compares github.event_name with an event other than workflow_dispatch");
});

test("real: the wrong branch in the condition fails", () => {
  const text = mutateReal(REAL_CONDITION, REAL_CONDITION.replace("'refs/heads/main'", "'refs/heads/dev'"));
  assertUnsafe(text, "github.ref == 'refs/heads/main'");
});

test("real: the wrong confirmation fails", () => {
  const text = mutateReal(REAL_CONDITION, REAL_CONDITION.replace("inputs.release_confirmation == 'DEPLOY-PRODUCTION'", "inputs.release_confirmation != ''"));
  assertUnsafe(text, "exact inputs.release_confirmation == 'DEPLOY-PRODUCTION'");
});

test("real: a near-miss confirmation phrase fails", () => {
  const text = mutateReal(REAL_CONDITION, REAL_CONDITION.replace("'DEPLOY-PRODUCTION'", "'DEPLOY-PRODUCTION-NOW'"));
  assertUnsafe(text, "exact inputs.release_confirmation == 'DEPLOY-PRODUCTION'");
});

test("real: a disjunctive condition that can widen the gate fails", () => {
  const text = mutateReal(
    REAL_CONDITION,
    "if: github.event_name == 'workflow_dispatch' || github.event_name == 'push'"
  );
  assertUnsafe(text, "uses ||");
});

test("real: a push trigger fails", () => {
  const text = mutateReal("on:\n  # Manual dispatch", "on:\n  push:\n    branches: [main]\n  # Manual dispatch");
  assertUnsafe(text, "push trigger present");
});

test("real: a pull_request trigger fails", () => {
  const text = mutateReal("on:\n  # Manual dispatch", "on:\n  pull_request:\n    branches: [main]\n  # Manual dispatch");
  assertUnsafe(text, "pull_request trigger present");
});

test("real: a pull_request_target trigger fails", () => {
  const text = mutateReal(
    "on:\n  # Manual dispatch",
    "on:\n  pull_request_target:\n    branches: [main]\n  # Manual dispatch"
  );
  assertUnsafe(text, "pull_request_target trigger present");
});

test("real: a commit subject cannot authorize the release", () => {
  const text = mutateReal(
    REAL_CONDITION,
    "if: contains(github.event.head_commit.message, 'DEPLOY-PRODUCTION')"
  );
  assertUnsafe(text, "github.event.head_commit");
  assertUnsafe(text, "contains() used in a gate condition");
});

test("real: a commit body cannot authorize the release through contains()", () => {
  const text = mutateReal(
    REAL_CONDITION,
    "if: contains(github.event.head_commit.message, 'DEPLOY-PRODUCTION') && github.event_name == 'workflow_dispatch'"
  );
  assertUnsafe(text, "contains() used in a gate condition");
});

test("real: a missing production environment fails", () => {
  const text = mutateReal("      name: production\n      url:", "      name: preview\n      url:");
  assertUnsafe(text, "does not declare environment: production");
});

test("real: an environment declared only as a string label elsewhere fails", () => {
  const text = mutateReal("    environment:\n      name: production\n      url: https://paynex-api.sbn50088.workers.dev/health\n", "");
  assertUnsafe(text, "does not declare environment: production");
});

test("real: a staging target inside the production workflow fails", () => {
  const text = mutateReal(
    "        run: npx wrangler@4.173.0 d1 execute paynex-db --remote --file=./migrations/0035_admin_sessions.sql",
    "        run: npx wrangler@4.173.0 d1 execute paynex-v2-staging --remote --file=./migrations/0035_admin_sessions.sql"
  );
  assertUnsafe(text, "production and staging targets must never mix");
});

test("real: a step-level --env staging fails", () => {
  const text = mutateReal(
    "        run: npx wrangler@4.173.0 d1 execute paynex-db --remote --file=./migrations/0034_rate_limit_prune.sql",
    "        run: npx wrangler@4.173.0 d1 execute paynex-db --remote --file=./migrations/0034_rate_limit_prune.sql --env staging"
  );
  assertUnsafe(text, "--env staging present");
});

test("real: a remote migration step without its own credential fails", () => {
  const text = mutateReal(
    "        run: npx wrangler@4.173.0 d1 execute paynex-db --remote --file=./migrations/0034_rate_limit_prune.sql\n        env:\n          CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}\n",
    "        run: npx wrangler@4.173.0 d1 execute paynex-db --remote --file=./migrations/0034_rate_limit_prune.sql\n"
  );
  assertUnsafe(text, "remote Cloudflare command without a step-level CLOUDFLARE_API_TOKEN");
});

test("real: a literal Cloudflare token instead of a secret reference fails", () => {
  const text = mutateReal(
    "        run: npx wrangler@4.173.0 d1 execute paynex-db --remote --file=./migrations/0033_personal_sweep.sql\n        env:\n          CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}",
    "        run: npx wrangler@4.173.0 d1 execute paynex-db --remote --file=./migrations/0033_personal_sweep.sql\n        env:\n          CLOUDFLARE_API_TOKEN: abc123-literal-token"
  );
  assertUnsafe(text, "CLOUDFLARE_API_TOKEN is not a secret reference");
});

test("real: a run script that echoes the token fails", () => {
  const text = mutateReal(
    '          echo "Required production secret bindings are present. Values were not read or printed."',
    '          echo "token is ${CLOUDFLARE_API_TOKEN}"'
  );
  assertUnsafe(text, "echoes the Cloudflare API token");
});

test("real: shell xtrace on a credentialed step fails", () => {
  const text = mutateReal(
    "          set -euo pipefail\n          mkdir -p artifacts",
    "          set -euxo pipefail\n          mkdir -p artifacts"
  );
  assertUnsafe(text, "shell xtrace");
});

test("real: documentation comments cannot trip or satisfy a rule", () => {
  const text = mutateReal(
    "on:\n  # Manual dispatch",
    "on:\n  # never add push: or contains(github.event.head_commit.message) here\n  # Manual dispatch"
  );
  assert.deepEqual(violationsOf(text), []);
});

// ---------------------------------------------------------------------------
// 2. Synthetic workflows
// ---------------------------------------------------------------------------

test("synthetic: a fully gated workflow passes", () => {
  assert.deepEqual(violationsOf(SAFE), []);
});

test("synthetic: SAFE without the event-name restriction fails (previous false positive)", () => {
  const text = SAFE.replace("github.event_name == 'workflow_dispatch' && ", "");
  assertUnsafe(text, "github.event_name == 'workflow_dispatch'");
});

test("synthetic: SAFE without the main-branch restriction fails (previous false positive)", () => {
  const text = SAFE.replace("github.ref == 'refs/heads/main' && ", "");
  assertUnsafe(text, "github.ref == 'refs/heads/main'");
});

test("synthetic: SAFE without the OAuth acknowledgement fails", () => {
  const text = SAFE.replace(" && inputs.google_oauth_redirect_ready == true", "");
  assertUnsafe(text, "google_oauth_redirect_ready");
});

test("synthetic: SAFE with an OAuth input defaulting to true fails", () => {
  const text = SAFE.replace("        required: true\n        type: boolean\n        default: false", "        required: true\n        type: boolean\n        default: true");
  assertUnsafe(text, "must default to false");
});

test("synthetic: a string-typed OAuth input fails", () => {
  const text = SAFE.replace("        type: boolean", "        type: string");
  assertUnsafe(text, "must declare type: boolean");
});

test("synthetic: an OAuth input with no type fails", () => {
  const text = SAFE.replace("        type: boolean\n", "");
  assertUnsafe(text, "must declare type: boolean");
});

test("synthetic: an OAuth default of the string 'true' fails", () => {
  const text = SAFE.replace("        default: false", "        default: 'true'");
  assertUnsafe(text, "must default to false");
});

test("synthetic: an OAuth input with no default at all still passes", () => {
  const text = SAFE.replace("        default: false\n", "");
  assert.deepEqual(violationsOf(text), []);
});

test("synthetic: a bare OAuth reference in the condition fails", () => {
  const text = SAFE.replace(" && inputs.google_oauth_redirect_ready == true", " && inputs.google_oauth_redirect_ready");
  assertUnsafe(text, "explicit inputs.google_oauth_redirect_ready == true");
});

test("synthetic: SAFE without a deploy step is not a guardable release", () => {
  const text = SAFE.replace("      - name: Deploy production Worker\n        run: npx wrangler@4.173.0 deploy\n        env:\n          CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}\n", "");
  assertUnsafe(text, "no production deploy step found");
});

test("synthetic: a second ungated deploy job fails", () => {
  const text = `${SAFE}  side-release:\n    runs-on: ubuntu-latest\n    steps:\n      - name: Deploy from a second job\n        run: npx wrangler@4.173.0 deploy\n        env:\n          CLOUDFLARE_API_TOKEN: \${{ secrets.CLOUDFLARE_API_TOKEN }}\n`;
  assertUnsafe(text, "more than one job can deploy production");
});

test("synthetic: a workflow with no confirmation input fails", () => {
  const text = SAFE.replace(/ {4}inputs:\n(?: {6}.*\n)+/, "");
  assertUnsafe(text, "declares no inputs");
});

test("synthetic: a phrase printed by a run script does not satisfy the gate", () => {
  const text = SAFE.replace(
    "    if: github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main' && inputs.release_confirmation == 'DEPLOY-PRODUCTION' && inputs.google_oauth_redirect_ready == true\n",
    ""
  ).replace(
    "      - uses: actions/checkout@v4",
    "      - name: Print the phrase\n        run: echo DEPLOY-PRODUCTION"
  );
  assertUnsafe(text, "has no if: condition");
});

test("synthetic: an unreadable workflow fails closed", () => {
  const anchored = SAFE.replace("jobs:\n", "jobs: &jobs\n");
  assertUnsafe(anchored, "not structurally readable");
  const tabbed = SAFE.replace("  workflow_dispatch:", "\tworkflow_dispatch:");
  assertUnsafe(tabbed, "not structurally readable");
});

test("synthetic: duplicate trigger keys fail closed", () => {
  const duplicated = SAFE.replace("on:\n  workflow_dispatch:", "on:\n  workflow_dispatch:\n  workflow_dispatch:");
  assertUnsafe(duplicated, "not structurally readable");
});

// ---------------------------------------------------------------------------
// 3. CLI contract
// ---------------------------------------------------------------------------

test("the CLI reports success for the real workflow", () => {
  const logged = [];
  assert.equal(main(REAL, (message) => logged.push(message)), 0);
  assert.match(logged.join(" "), /dispatch-only/);
});

test("the CLI exits non-zero for an unsafe workflow so CI blocks the merge", () => {
  const unsafe = SAFE.replace("on:\n", "on:\n  push:\n    branches: [main]\n");
  const logged = [];
  assert.equal(main(unsafe, (message) => logged.push(message)), 1);
  assert.match(logged.join(" "), /UNSAFE/);
});
