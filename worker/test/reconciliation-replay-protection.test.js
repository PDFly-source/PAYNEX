import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("production migration enforces one-time use of matched bank references and transactions", async () => {
  const sql = await readFile(new URL("../migrations/0021_reconciliation_replay_protection.sql", import.meta.url), "utf8");
  assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS idx_reconciliation_matched_ref_once/);
  assert.match(sql, /ON reconciliation_items \(merchant_id, external_reference\)/);
  assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS idx_reconciliation_matched_transaction_once/);
  assert.match(sql, /ON reconciliation_items \(merchant_id, transaction_id\)/);
  assert.equal((sql.match(/WHERE item_status = 'matched'/g) || []).length, 2);
});
