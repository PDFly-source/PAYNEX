import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration = await readFile(new URL("../migrations/0023_merchant_limited_dashboard_access.sql", import.meta.url), "utf8");

test("limited merchant dashboard access is separate from merchant live status and API keys", () => {
  assert.ok(migration.includes("CREATE TABLE IF NOT EXISTS merchant_limited_access"));
  assert.ok(migration.includes("merchant_id TEXT PRIMARY KEY REFERENCES merchants(id)"));
  assert.ok(migration.includes("granted_by TEXT NOT NULL"));
  assert.ok(migration.includes("revoked_at TEXT"));
  assert.ok(migration.includes("reason TEXT NOT NULL"));
  assert.ok(!/UPDATE\s+merchants\s+SET\s+status\s*=\s*'active'/i.test(migration));
  assert.ok(!/INSERT\s+INTO\s+api_keys/i.test(migration));
});
