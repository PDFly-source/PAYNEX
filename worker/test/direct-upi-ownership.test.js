import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const sql = await readFile(new URL("../migrations/0010_direct_upi_ownership_gate.sql", import.meta.url), "utf8");
const schema = await readFile(new URL("../schema.sql", import.meta.url), "utf8");
test("Direct UPI account type is part of the baseline schema and ownership is disabled by default",()=>{
  assert.match(schema,/upi_account_type TEXT NOT NULL DEFAULT 'personal'/i);
  assert.match(sql,/upi_ownership_verified INTEGER NOT NULL DEFAULT 0/i);
  assert.match(sql,/CHECK\(upi_ownership_verified IN \(0,1\)\)/i);
  assert.doesNotMatch(sql,/ADD COLUMN upi_account_type/i);
});
