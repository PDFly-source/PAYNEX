// Regression tests for the production release gate.
//
// Each case is a synthetic workflow file. The gate must be unreachable from any
// event that a merge, a PR or a quoted phrase could produce.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { inspectProductionGate, main } from "../../scripts/check-production-gate.mjs";

const REAL = readFileSync(new URL("../../.github/workflows/deploy-production.yml", import.meta.url), "utf8");

const SAFE = `name: Deploy production (guarded)
on:
  workflow_dispatch:
    inputs:
      release_confirmation:
        required: true
        type: string
      google_oauth_redirect_ready:
        required: true
        type: boolean
jobs:
  production-release:
    if: github.ref == 'refs/heads/main' && inputs.release_confirmation == 'DEPLOY-PRODUCTION' && inputs.google_oauth_redirect_ready
    environment: production
    runs-on: ubuntu-latest
`;

test("the real workflow passes the gate checker", () => {
  assert.deepEqual(inspectProductionGate(REAL), []);
});

test("a phrase in the commit body cannot release: no push trigger is allowed", () => {
  const withPush = SAFE.replace("on:\n", "on:\n  push:\n    branches: [main]\n");
  const v = inspectProductionGate(withPush);
  assert.ok(v.some((m) => m.includes("push trigger")), v.join("; "));
});

test("a phrase in the commit subject cannot release: head_commit is never read", () => {
  const reads = SAFE.replace(
    "if: github.ref == 'refs/heads/main'",
    "if: contains(github.event.head_commit.message, 'DEPLOY-PRODUCTION') && github.ref == 'refs/heads/main'"
  );
  const v = inspectProductionGate(reads);
  assert.ok(v.some((m) => m.includes("head_commit")), v.join("; "));
  assert.ok(v.some((m) => m.includes("contains(")), v.join("; "));
});

test("a phrase in a PR title or body cannot release: PR triggers are rejected", () => {
  const withPr = SAFE.replace("on:\n", "on:\n  pull_request:\n    branches: [main]\n");
  const v = inspectProductionGate(withPr);
  assert.ok(v.some((m) => m.includes("pull_request trigger")), v.join("; "));
});

test("a wrong dispatch confirmation is not accepted as approval", () => {
  const loose = SAFE.replace(
    "inputs.release_confirmation == 'DEPLOY-PRODUCTION'",
    "inputs.release_confirmation != ''"
  );
  const v = inspectProductionGate(loose);
  assert.ok(v.some((m) => m.includes("exact equality")), v.join("; "));
});

test("a release without the protected environment is rejected", () => {
  const noEnv = SAFE.replace("    environment: production\n", "");
  const v = inspectProductionGate(noEnv);
  assert.ok(v.some((m) => m.includes("environment")), v.join("; "));
});

test("a job condition that still allows push events is rejected", () => {
  const pushIf = SAFE.replace(
    "if: github.ref == 'refs/heads/main' &&",
    "if: github.event_name == 'push' ||"
  );
  const v = inspectProductionGate(pushIf);
  assert.ok(v.length > 0, "unsafe condition must be reported");
});

test("the exact approved dispatch path remains eligible", () => {
  assert.deepEqual(inspectProductionGate(SAFE), []);
  const logged = [];
  assert.equal(main(SAFE, (m) => logged.push(m)), 0);
  assert.match(logged.join(" "), /dispatch-only/);
});

test("an unsafe workflow exits non-zero so CI blocks the merge", () => {
  const unsafe = SAFE.replace("on:\n", "on:\n  push:\n    branches: [main]\n");
  const logged = [];
  assert.equal(main(unsafe, (m) => logged.push(m)), 1);
  assert.match(logged.join(" "), /UNSAFE/);
});
