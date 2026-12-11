#!/usr/bin/env node
// Static guard for the production release workflow.
//
// The 11 Dec 2026 incident: the release job matched the approval phrase anywhere in
// the squash commit message, so a merge whose body merely QUOTED the phrase released
// to production. This checker fails CI if the workflow ever regains a push trigger,
// reads the commit message, or stops requiring an exact dispatch confirmation.

const REQUIRED_ENVIRONMENT = "production";
const REQUIRED_CONFIRMATION = "DEPLOY-PRODUCTION";

/** Returns a list of violations. Empty means the gate is safe. */
export function inspectProductionGate(text) {
  const violations = [];
  const src = String(text || "");
  const lines = src.split(/\r?\n/);

  const triggerBlock = (() => {
    const start = lines.findIndex((l) => /^on:\s*$/.test(l));
    if (start === -1) return "";
    const out = [];
    for (let i = start + 1; i < lines.length; i += 1) {
      const line = lines[i];
      if (/^\S/.test(line) && line.trim() !== "") break;
      out.push(line);
    }
    return out.join("\n");
  })();

  if (/\bpush:/.test(triggerBlock)) {
    violations.push("push trigger present: a merge must never release production");
  }
  if (/\bpull_request(_target)?:/.test(triggerBlock)) {
    violations.push("pull_request trigger present: a PR must never release production");
  }
  if (!/\bworkflow_dispatch:/.test(triggerBlock)) {
    violations.push("workflow_dispatch trigger missing: production must be manual only");
  }
  if (/\bhead_commit\./.test(src)) {
    violations.push("workflow reads github.event.head_commit: commit text must never authorize a release");
  }
  if (/\bcontains\(/.test(src)) {
    violations.push("contains() used in the gate: substring matching can be satisfied by quoted text");
  }
  if (!src.includes(REQUIRED_CONFIRMATION)) {
    violations.push("exact confirmation input is not required");
  }
  if (!/inputs\.release_confirmation\s*==\s*['"]DEPLOY-PRODUCTION['"]/.test(src)) {
    violations.push("release_confirmation is not compared with exact equality to the phrase");
  }
  if (!/google_oauth_redirect_ready/.test(src)) {
    violations.push("the OAuth redirect acknowledgement input is missing");
  }
  const envOk =
    new RegExp(`environment:\\s*${REQUIRED_ENVIRONMENT}\\b`).test(src) ||
    new RegExp(`environment:\\s*\\n\\s+name:\\s*${REQUIRED_ENVIRONMENT}\\b`).test(src);
  if (!envOk) {
    violations.push(`environment: ${REQUIRED_ENVIRONMENT} is missing, so no reviewer gate applies`);
  }
  if (/if:\s*.*github\.event_name\s*==\s*['"]push['"]/.test(src)) {
    violations.push("job condition still allows a push event to run the release");
  }
  return violations;
}

/** CLI: exit 1 and print violations when the workflow is unsafe. */
export function main(text, log = console.log) {
  const violations = inspectProductionGate(text);
  if (violations.length === 0) {
    log("Production gate OK: dispatch-only, exact confirmation, protected environment, no commit-text matching.");
    return 0;
  }
  log("Production gate UNSAFE:");
  for (const v of violations) log(` - ${v}`);
  return 1;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { readFileSync } = await import("node:fs");
  const path = process.argv[2] || ".github/workflows/deploy-production.yml";
  process.exit(main(readFileSync(path, "utf8")));
}
