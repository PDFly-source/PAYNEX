#!/usr/bin/env node
// Structural guard for the production release workflow.
//
// The 11 Dec 2026 incident: the release job matched the approval phrase anywhere in
// the squash commit message, so a merge whose body merely QUOTED the phrase released
// to production. This checker fails CI if the workflow regains a push/PR trigger, reads
// commit text, drops a gate condition, loses its protected environment, gains a staging
// target, or runs a remote Cloudflare command without step-level credentials.
//
// The checks are structural, not textual: `scripts/lib/workflow-yaml.mjs` parses the
// workflow, so a comment that *describes* `contains()` can never satisfy or trip a rule,
// and a `run:` script that merely prints the confirmation phrase is not mistaken for the
// job condition. Anything the parser cannot read fails closed: an unreadable workflow is
// reported as unsafe, never as safe.

import { parseWorkflowYaml } from "./lib/workflow-yaml.mjs";

const REQUIRED_EVENT = "workflow_dispatch";
const REQUIRED_BRANCH = "refs/heads/main";
const REQUIRED_CONFIRMATION = "DEPLOY-PRODUCTION";
const REQUIRED_ENVIRONMENT = "production";
const REQUIRED_OAUTH_INPUT = "google_oauth_redirect_ready";
const REQUIRED_CONFIRMATION_INPUT = "release_confirmation";
const SECRET_REF_RE = /^\$\{\{\s*secrets\.[A-Za-z0-9_]+\s*\}\}$/;

const isPlainObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const jobSteps = (job) => (isPlainObject(job) && Array.isArray(job.steps) ? job.steps.filter(isPlainObject) : []);

/** Every string in the document, with the path that reached it. */
function walkStrings(node, path = [], out = []) {
  if (typeof node === "string") {
    out.push({ path, value: node });
    return out;
  }
  if (Array.isArray(node)) {
    node.forEach((item, index) => walkStrings(item, [...path, index], out));
    return out;
  }
  if (isPlainObject(node)) {
    for (const [key, value] of Object.entries(node)) walkStrings(value, [...path, key], out);
  }
  return out;
}

/** Every `if:` expression in the document (job level and step level). */
function walkConditions(node, path = [], out = []) {
  if (Array.isArray(node)) {
    node.forEach((item, index) => walkConditions(item, [...path, index], out));
    return out;
  }
  if (isPlainObject(node)) {
    for (const [key, value] of Object.entries(node)) {
      if (key === "if" && typeof value === "string") out.push({ path: [...path, key], value });
      else walkConditions(value, [...path, key], out);
    }
  }
  return out;
}

/** Join shell line continuations so a command split over lines is still one command. */
function shellLines(run) {
  const joined = String(run).replace(/\\\r?\n/g, " ");
  return joined.split(/\r?\n/);
}

const isRemoteCloudflareLine = (line) =>
  /\bwrangler(?:@[A-Za-z0-9_.-]+)?\b/.test(line) &&
  /\b(d1\s+(?:execute|export)|deploy)\b/.test(line) &&
  !/--local\b/.test(line);

const isProductionDeployStep = (step) =>
  shellLines(step.run ?? "").some(
    (line) =>
      /\bwrangler(?:@[A-Za-z0-9_.-]+)?\b/.test(line) &&
      /\bdeploy\b/.test(line) &&
      !/--env[ =]staging\b/.test(line) &&
      !/--local\b/.test(line)
  );

function inspectDispatchInputs(dispatch, violations) {
  const inputs = isPlainObject(dispatch) ? dispatch.inputs : null;
  if (!isPlainObject(inputs)) {
    violations.push("workflow_dispatch declares no inputs: the release has no explicit confirmation");
    return;
  }
  const confirmation = inputs[REQUIRED_CONFIRMATION_INPUT];
  if (!isPlainObject(confirmation)) {
    violations.push(`the ${REQUIRED_CONFIRMATION_INPUT} input is not declared`);
  } else if (confirmation.required !== true) {
    violations.push(`the ${REQUIRED_CONFIRMATION_INPUT} input is not declared required`);
  }
  const oauth = inputs[REQUIRED_OAUTH_INPUT];
  if (!isPlainObject(oauth)) {
    violations.push(`the ${REQUIRED_OAUTH_INPUT} input is not declared`);
    return;
  }
  if (oauth.required !== true) violations.push(`the ${REQUIRED_OAUTH_INPUT} input is not declared required`);
  // The acknowledgement must be a boolean input. As a string input, any non-empty value
  // (including "false") is truthy, so a type slip would turn the gate into a formality.
  if (oauth.type !== "boolean") {
    violations.push(
      `the ${REQUIRED_OAUTH_INPUT} input must declare type: boolean, found ` +
        `${oauth.type === undefined ? "no type" : JSON.stringify(oauth.type)}`
    );
  }
  // Absent default means GitHub supplies an empty value, which fails the truthy check.
  // Anything other than boolean false pre-approves releases nobody reviewed.
  if (Object.prototype.hasOwnProperty.call(oauth, "default") && oauth.default !== false) {
    violations.push(
      `the ${REQUIRED_OAUTH_INPUT} input must default to false or declare no default, found ` +
        `${JSON.stringify(oauth.default)}`
    );
  }
}

function inspectReleaseJob(jobName, job, violations) {
  const condition = typeof job.if === "string" ? job.if.trim() : "";
  const label = `job "${jobName}"`;

  if (condition === "") {
    violations.push(`${label} has no if: condition, so nothing restricts the release`);
  } else {
    if (condition.includes("||")) {
      violations.push(`${label} condition uses ||, which can widen the gate past every required check`);
    }
    const conjuncts = condition.split("&&").map((part) => part.trim()).filter((part) => part !== "");
    const has = (regex) => conjuncts.some((conjunct) => regex.test(conjunct));

    if (!has(/^github\.event_name\s*==\s*['"]workflow_dispatch['"]$/)) {
      violations.push(`${label} condition does not require github.event_name == 'workflow_dispatch'`);
    }
    if (!has(/^github\.ref\s*==\s*['"]refs\/heads\/main['"]$/)) {
      violations.push(`${label} condition does not require github.ref == 'refs/heads/main'`);
    }
    if (!has(/^inputs\.release_confirmation\s*==\s*['"]DEPLOY-PRODUCTION['"]$/)) {
      violations.push(`${label} condition does not require exact inputs.release_confirmation == 'DEPLOY-PRODUCTION'`);
    }
    // Explicit truthiness only. A bare `inputs.google_oauth_redirect_ready` is truthy for
    // the string "false" if the input type ever slips back to string, so the gate must
    // compare against true rather than rely on the input type staying correct.
    if (!has(/^inputs\.google_oauth_redirect_ready\s*==\s*(?:true|'true'|"true")$/)) {
      violations.push(
        `${label} condition does not require an explicit inputs.google_oauth_redirect_ready == true`
      );
    }
    for (const conjunct of conjuncts) {
      if (/github\.event_name\s*==/.test(conjunct) && !/['"]workflow_dispatch['"]/.test(conjunct)) {
        violations.push(`${label} condition compares github.event_name with an event other than workflow_dispatch`);
      }
      if (/github\.ref\s*==/.test(conjunct) && !/['"]refs\/heads\/main['"]/.test(conjunct)) {
        violations.push(`${label} condition compares github.ref with a branch other than refs/heads/main`);
      }
      if (/inputs\.release_confirmation\s*(?:!=|~=|\^=|\*=)/.test(conjunct)) {
        violations.push(`${label} condition does not use exact equality for release_confirmation`);
      }
    }
  }

  const environment = job.environment;
  const environmentName = typeof environment === "string"
    ? environment
    : isPlainObject(environment)
      ? environment.name
      : null;
  if (environmentName !== REQUIRED_ENVIRONMENT) {
    violations.push(
      `${label} does not declare environment: ${REQUIRED_ENVIRONMENT}, so no reviewer gate applies`
    );
  }
}

/** Structural safety of the production release gate. Empty list means safe. */
export function inspectProductionGate(text) {
  const violations = [];
  const { value: doc, problems } = parseWorkflowYaml(text);
  if (problems.length > 0) {
    return [`workflow YAML is not structurally readable, so the gate cannot be verified: ${problems[0]}`];
  }
  if (!isPlainObject(doc)) return ["workflow document is not a mapping"];

  // 1. Triggers: workflow_dispatch and nothing else.
  const triggers = doc.on;
  if (triggers === undefined) {
    violations.push("the on: trigger block is missing");
  } else if (!isPlainObject(triggers)) {
    violations.push("the on: block is not a trigger mapping, so its triggers cannot be verified");
  } else {
    for (const key of Object.keys(triggers)) {
      if (key !== REQUIRED_EVENT) {
        violations.push(`${key} trigger present: only ${REQUIRED_EVENT} may release production`);
      }
    }
    if (!Object.prototype.hasOwnProperty.call(triggers, REQUIRED_EVENT)) {
      violations.push(`${REQUIRED_EVENT} trigger missing: production must be manual only`);
    } else {
      inspectDispatchInputs(triggers[REQUIRED_EVENT], violations);
    }
  }

  // 2. Exactly one job may deploy, and that job must carry the whole gate.
  const jobs = doc.jobs;
  if (!isPlainObject(jobs) || Object.keys(jobs).length === 0) {
    violations.push("the workflow declares no jobs");
  } else {
    const deployJobs = Object.entries(jobs).filter(([, job]) => jobSteps(job).some(isProductionDeployStep));
    if (deployJobs.length === 0) {
      violations.push("no production deploy step found: there is no release path to guard");
    } else if (deployJobs.length > 1) {
      violations.push(
        `more than one job can deploy production (${deployJobs.map(([name]) => name).join(", ")}), so a gate can be bypassed`
      );
    }
    for (const [jobName, job] of deployJobs) inspectReleaseJob(jobName, job, violations);
  }

  // 3. Document-wide rules, evaluated on parsed values only.
  for (const { value } of walkStrings(doc)) {
    if (/github\.event\.head_commit|\bhead_commit\b/.test(value)) {
      violations.push("workflow reads github.event.head_commit: commit text must never authorize a release");
    }
    if (/paynex-v2-staging|paynex-api-v2-staging/.test(value)) {
      violations.push("staging database or Worker referenced: production and staging targets must never mix");
    }
    if (/--env[ =]staging\b/.test(value)) {
      violations.push("--env staging present: production and staging targets must never mix");
    }
  }
  for (const { value } of walkConditions(doc)) {
    if (/\bcontains\s*\(/.test(value)) {
      violations.push("contains() used in a gate condition: substring matching can be satisfied by quoted text");
    }
    if (/\b(?:startsWith|endsWith)\s*\(/.test(value)) {
      violations.push("startsWith()/endsWith() used in a gate condition: partial matching is not an exact confirmation");
    }
  }

  return [...new Set(violations)];
}

/**
 * Every remote Cloudflare operation must carry its own step-level credential, and the
 * credential must be a secret reference rather than a literal. A step that inherits
 * nothing fails at runtime with an authentication error *after* earlier steps have
 * already touched production, which is why this is a gate rule and not a nicety.
 */
export function inspectWorkflowCredentials(text) {
  const { value: doc, problems } = parseWorkflowYaml(text);
  if (problems.length > 0) {
    return [`workflow YAML is not structurally readable, so credentials cannot be audited: ${problems[0]}`];
  }
  if (!isPlainObject(doc) || !isPlainObject(doc.jobs)) return ["the workflow declares no jobs to audit"];

  const violations = [];
  for (const [jobName, job] of Object.entries(doc.jobs)) {
    const steps = jobSteps(job);
    steps.forEach((step, index) => {
      const run = typeof step.run === "string" ? step.run : "";
      if (run === "") return;
      const lines = shellLines(run);
      const remote = lines.filter(isRemoteCloudflareLine);
      // A step needs the credential when it drives a remote wrangler command, or when it
      // calls the Cloudflare API directly (the secret-presence probe uses curl).
      const needsCredential = remote.length > 0 || /\bCLOUDFLARE_API_TOKEN\b/.test(run);
      if (!needsCredential) return;

      const label = `job "${jobName}" step ${index + 1}${step.name ? ` ("${step.name}")` : ""}`;
      const env = isPlainObject(step.env) ? step.env : {};
      const token = env.CLOUDFLARE_API_TOKEN;
      if (token === undefined) {
        violations.push(`${label}: remote Cloudflare command without a step-level CLOUDFLARE_API_TOKEN`);
      } else if (typeof token !== "string" || !SECRET_REF_RE.test(token.trim())) {
        violations.push(`${label}: CLOUDFLARE_API_TOKEN is not a secret reference`);
      }
      if (/\becho\b[^\n]*CLOUDFLARE_API_TOKEN/.test(run)) {
        violations.push(`${label}: the run script echoes the Cloudflare API token`);
      }
      if (/\bset\s+-[a-zA-Z]*x/.test(run)) {
        violations.push(`${label}: shell xtrace would print the credential into the run log`);
      }
    });
  }
  return [...new Set(violations)];
}

/** CLI: exit 1 and print violations when the workflow is unsafe. */
export function main(text, log = console.log) {
  const violations = [...new Set([...inspectProductionGate(text), ...inspectWorkflowCredentials(text)])];
  if (violations.length === 0) {
    log(
      "Production gate OK: dispatch-only, exact confirmation, protected environment, no commit-text matching, " +
        "no staging target, every remote Cloudflare command carries its own credential."
    );
    return 0;
  }
  log("Production gate UNSAFE:");
  for (const violation of violations) log(` - ${violation}`);
  return 1;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { readFileSync } = await import("node:fs");
  const path = process.argv[2] || ".github/workflows/deploy-production.yml";
  process.exit(main(readFileSync(path, "utf8")));
}
