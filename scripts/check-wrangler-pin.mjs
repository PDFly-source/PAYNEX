#!/usr/bin/env node
/**
 * Fail CI if any workflow invokes Wrangler without an exact version.
 *
 * Wrangler runs with CLOUDFLARE_API_TOKEN in the deployment workflows, so an
 * implicit "latest" resolution is a supply-chain risk: a compromised or simply
 * incompatible release would execute with production credentials. Every
 * invocation must name one reviewed version.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const EXPECTED = "4.173.0";
const DIR = ".github/workflows";
const UNPINNED = /npx\s+wrangler(?!@\d+\.\d+\.\d+)/g;

let failed = false;
let invocations = 0;
const versions = new Set();

for (const file of readdirSync(DIR).filter((f) => f.endsWith(".yml") || f.endsWith(".yaml"))) {
  const text = readFileSync(join(DIR, file), "utf8");
  for (const match of text.matchAll(/npx\s+wrangler@(\d+\.\d+\.\d+)/g)) {
    invocations += 1;
    versions.add(match[1]);
  }
  const unpinned = text.match(UNPINNED);
  if (unpinned) {
    failed = true;
    console.error(`${file}: ${unpinned.length} unpinned Wrangler invocation(s)`);
  }
}

for (const version of versions) {
  if (version !== EXPECTED) {
    failed = true;
    console.error(`Wrangler ${version} is used, expected ${EXPECTED}`);
  }
}

if (failed) {
  console.error(`\nPin every Wrangler invocation to npx wrangler@${EXPECTED}.`);
  process.exit(1);
}

console.log(`Wrangler pinning OK: ${invocations} invocation(s), all at ${EXPECTED}.`);
