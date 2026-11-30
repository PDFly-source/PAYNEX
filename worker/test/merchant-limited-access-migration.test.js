import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration = await readFile(new URL("../migrations/0023_merchant_limited_dashboard_access.sql", import.meta.url), "utf8");

test("limited merchant dashboard access is separate from merchant live status and API keys", () => {
  assert.match(migration, /CREATE TABLE IF NOT EXISTS merchant_limited_access/i);
  assert.match(migration, /merchant_id TEXT PRIMARY KEY REFERENCES merchants\\(id\\)/i);
  assert.match(migration, /granted_by TEXT NOT NULL/i);
  assert.match(migration, /revoked_at TEXT/i);
  assert.match(migration, /reason TEXT NOT NULL/i);
  assert.doesNotMatch(migration, /UPDATE\\s+merchants\\s+SET\\s+status\\s*=\\s*'active'/i);
  assert.doesNotMatch(migration, /INSERT\\s+INTO\\s+api_keys/i);
});
