// Tests for scripts/lib/workflow-yaml.mjs, the structural parser the production gate
// depends on, plus a syntax pass over every workflow in .github/workflows.
//
// The parser is deliberately narrow: it must read real GitHub Actions workflows exactly,
// and it must refuse anything it does not understand so the gate can fail closed instead
// of guessing.

import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { parseWorkflowYaml } from "../../scripts/lib/workflow-yaml.mjs";

const WORKFLOW_DIR = fileURLToPath(new URL("../../.github/workflows/", import.meta.url));

test("parses triggers, nested inputs and typed scalars", () => {
  const { value, problems } = parseWorkflowYaml(`on:
  workflow_dispatch:
    inputs:
      confirm:
        required: true
        type: string
      flag:
        required: true
        type: boolean
        default: false
`);
  assert.deepEqual(problems, []);
  assert.deepEqual(Object.keys(value.on), ["workflow_dispatch"]);
  assert.equal(value.on.workflow_dispatch.inputs.confirm.required, true);
  assert.equal(value.on.workflow_dispatch.inputs.flag.default, false);
  assert.equal(value.on.workflow_dispatch.inputs.confirm.type, "string");
});

test("parses sequences of mappings, the shape of a job's steps", () => {
  const { value, problems } = parseWorkflowYaml(`jobs:
  release:
    steps:
      - uses: actions/checkout@v4
      - name: Deploy
        run: npx wrangler@4.173.0 deploy
        env:
          CLOUDFLARE_API_TOKEN: \${{ secrets.CLOUDFLARE_API_TOKEN }}
`);
  assert.deepEqual(problems, []);
  const steps = value.jobs.release.steps;
  assert.equal(steps.length, 2);
  assert.equal(steps[0].uses, "actions/checkout@v4");
  assert.equal(steps[1].name, "Deploy");
  assert.equal(steps[1].env.CLOUDFLARE_API_TOKEN, "${{ secrets.CLOUDFLARE_API_TOKEN }}");
});

test("parses flow sequences", () => {
  const { value, problems } = parseWorkflowYaml("on:\n  push:\n    branches: [main, dev]\n");
  assert.deepEqual(problems, []);
  assert.deepEqual(value.on.push.branches, ["main", "dev"]);
});

test("keeps block scalar bodies verbatim and discards trailing blank lines", () => {
  const { value, problems } = parseWorkflowYaml(`jobs:
  j:
    steps:
      - name: Run
        run: |
          set -euo pipefail
          echo "hi"
        env:
          A: b
`);
  assert.deepEqual(problems, []);
  assert.equal(value.jobs.j.steps[0].run, 'set -euo pipefail\necho "hi"\n');
  assert.equal(value.jobs.j.steps[0].env.A, "b");
});

test("a comment can never be mistaken for a construct", () => {
  const { value, problems } = parseWorkflowYaml(`# contains(github.event.head_commit.message)
on:
  workflow_dispatch:
`);
  assert.deepEqual(problems, []);
  assert.deepEqual(Object.keys(value), ["on"]);
});

test("refuses anchors instead of guessing", () => {
  const { problems } = parseWorkflowYaml("jobs: &jobs\n  j: {}\n");
  assert.equal(problems.length, 1);
  assert.match(problems[0], /not supported/);
});

test("refuses tab indentation", () => {
  const { problems } = parseWorkflowYaml("on:\n\tworkflow_dispatch:\n");
  assert.equal(problems.length, 1);
  assert.match(problems[0], /tab indentation/);
});

test("refuses duplicate keys", () => {
  const { problems } = parseWorkflowYaml("on:\n  push:\n  push:\n");
  assert.equal(problems.length, 1);
  assert.match(problems[0], /duplicate key/);
});

test("refuses unterminated flow collections", () => {
  const { problems } = parseWorkflowYaml("on:\n  push:\n    branches: [main\n");
  assert.equal(problems.length, 1);
  assert.match(problems[0], /unterminated flow sequence/);
});

test("every workflow in the repository parses and declares triggers and jobs", () => {
  const files = readdirSync(WORKFLOW_DIR).filter((name) => name.endsWith(".yml") || name.endsWith(".yaml"));
  assert.ok(files.length >= 9, `expected the repository workflows, found ${files.length}`);
  for (const file of files) {
    const { value, problems } = parseWorkflowYaml(readFileSync(join(WORKFLOW_DIR, file), "utf8"));
    assert.deepEqual(problems, [], `${file}: ${problems[0]}`);
    assert.ok(value && typeof value === "object", `${file}: no document`);
    assert.ok(value.on, `${file}: no on: block`);
    assert.ok(value.jobs && Object.keys(value.jobs).length > 0, `${file}: no jobs`);
  }
});
