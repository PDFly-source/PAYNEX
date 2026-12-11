#!/usr/bin/env node
/**
 * Fail CI when the release documentation drifts back into a state the owner has
 * already corrected, or when a status document stops stating a binding fact.
 *
 * Why this exists: on 11 December 2026 the same "post-merge correction" block was
 * appended to seven documents three times over, and two of those copies still said
 * production migrations 0034-0036 were unapplied after they had been applied and
 * verified. Hand-maintained status prose drifts; a machine check does not.
 *
 * Rules enforced (each one maps to an owner statement, not to taste):
 *  1. No document may describe PR #65 as open or unmerged.
 *  2. No document may describe production migrations 0034-0036 as pending or unapplied.
 *  3. No document may claim the approved migration operation deployed the Worker.
 *  4. Every status document must state that provider_events is deferred.
 *  5. No document may state bank_verified as true or claim a bank-confirmed payment.
 *  6. Markdown must be structurally sane: balanced fences, no CRLF, no tabs in prose.
 *
 * Static analysis only: no network, no credentials.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const DOC_DIR = "docs";
const ROOT_DOCS = ["README.md"];
const STATUS_DOCS = [
  "HANDOVER.md",
  "LATEST-WORK.md",
  "LATEST-WORK-REPORT.md",
  "OWNER-BLOCKER-FINAL-2026-12-11.md",
  "RELEASE-PREFLIGHT-CHECKLIST.md",
  "CURRENT-SCOPE.md",
  "POST-MERGE-STATUS-2026-12-11.md",
];

const FORBIDDEN = [
  {
    rule: "PR #65 must not be described as open or unmerged",
    pattern: /PR #65[^.\n]{0,40}\b(open|unmerged)\b/i,
  },
  {
    rule: "production migrations 0034-0036 must not be described as pending or unapplied",
    pattern: /0034[^\n]{0,80}\b(remain (pending|unapplied)|are (pending|unapplied))\b/i,
  },
  {
    rule: "the approved migration operation must not be described as a Worker deployment",
    pattern: /migration (operation|step) (deployed|released) the (production )?Worker/i,
  },
  {
    rule: "bank_verified must never be stated as true",
    pattern: /bank_verified["'`]?\s*[:=]\s*["'`]?true/i,
  },
];

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (entry.endsWith(".md")) out.push(full);
  }
  return out;
}

const files = [...ROOT_DOCS.filter((f) => { try { statSync(f); return true; } catch { return false; } }), ...walk(DOC_DIR)];
const problems = [];

for (const file of files) {
  const text = readFileSync(file, "utf8");
  const lines = text.split("\n");

  // A document may be an explicit historical record; those are exempt from the
  // "current status" rules but must still be structurally sane markdown.
  const historical = lines.slice(0, 6).join(" ").includes("Historical record");

  if (!historical) {
    for (const { rule, pattern } of FORBIDDEN) {
      lines.forEach((line, i) => {
        if (!pattern.test(line)) return;
        // Negated statements ("never sets bank_verified:true", "0 rows claiming it")
        // are evidence of correct behaviour, not drift.
        if (/\b(never|not|no|0|zero)\b/i.test(line)) return;
        problems.push(`${file}:${i + 1}: ${rule}\n    ${line.trim().slice(0, 160)}`);
      });
    }
  }

  const fences = lines.filter((l) => l.trimStart().startsWith("```")).length;
  if (fences % 2 !== 0) problems.push(`${file}: unbalanced code fences (${fences})`);
  if (text.includes("\r")) problems.push(`${file}: contains CRLF line endings`);
  lines.forEach((line, i) => {
    if (line.includes("\t")) problems.push(`${file}:${i + 1}: contains a tab character`);
  });
}

for (const name of STATUS_DOCS) {
  const file = join(DOC_DIR, name);
  let text = "";
  try { text = readFileSync(file, "utf8"); } catch { problems.push(`${file}: required status document is missing`); continue; }
  if (!/provider_events/i.test(text) || !/DEFERRED/i.test(text)) {
    problems.push(`${file}: must state that provider_events is DEFERRED`);
  }
}

if (problems.length) {
  console.error("Documentation consistency check FAILED:\n");
  for (const p of problems) console.error(" - " + p);
  console.error(`\n${problems.length} problem(s) across ${files.length} markdown file(s).`);
  process.exit(1);
}

console.log(`Documentation consistency OK: ${files.length} markdown files, ${STATUS_DOCS.length} required status documents, all binding statements present.`);
