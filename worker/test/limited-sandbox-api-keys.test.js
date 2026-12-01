import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration = await readFile(new URL("../migrations/0030_limited_sandbox_api_keys.sql", import.meta.url), "utf8");
const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
const dashboard = await readFile(new URL("../../dashboard/index.html", import.meta.url), "utf8");

test("sandbox keys are stored separately and cannot be mistaken for live API keys", () => {
  assert.match(migration, /CREATE TABLE IF NOT EXISTS sandbox_api_keys/);
  assert.match(migration, /key_hash TEXT NOT NULL UNIQUE/);
  assert.match(migration, /revoked_at TEXT/);
  assert.doesNotMatch(migration, /INSERT\s+INTO\s+api_keys/i);
});

test("limited merchant API key routes require the limited-access gate", () => {
  const gate = worker.indexOf('if (url.pathname.startsWith("/api/v1/limited/"))');
  const route = worker.indexOf('url.pathname === "/api/v1/limited/api-keys"', gate);
  assert.ok(gate >= 0 && route > gate);
  assert.match(worker, /pn_test_/);
  assert.match(worker, /sandbox_api_keys/);
  assert.match(worker, /A verified account with an active limited-access grant is required/);
  assert.ok(worker.includes("const keyBody=await request.json()"));
});

test("sandbox key auth remains confined to limited merchant routes", () => {
  assert.match(worker, /FROM sandbox_api_keys k JOIN merchants m/);
  assert.match(worker, /UPDATE sandbox_api_keys SET last_used_at/);
  assert.ok(worker.includes("const sandboxBody=await request.json()"));
  assert.match(worker, /\/api\/v1\/sandbox\/me/);
  assert.match(worker, /\/api\/v1\/sandbox\/checkouts/);
  assert.match(worker, /FROM api_keys k JOIN merchants m/);
});

test("limited workspace provides sandbox key create, revoke and one-time reveal UI", () => {
  for (const marker of ["limitedApiKeys","createLimitedSandboxKey","limitedSandboxKeyResult","/api/v1/limited/api-keys"]) {
    assert.ok(dashboard.includes(marker), "missing " + marker);
  }
});
