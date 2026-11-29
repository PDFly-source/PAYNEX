import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const sql = await readFile(new URL("../migrations/0010_direct_upi_ownership_gate.sql", import.meta.url), "utf8");
test("Direct UPI is disabled by default until business account ownership review",()=>{
  assert.match(sql,/upi_account_type TEXT NOT NULL DEFAULT 'personal'/i);
  assert.match(sql,/upi_ownership_verified INTEGER NOT NULL DEFAULT 0/i);
  assert.match(sql,/CHECK\(upi_ownership_verified IN \(0,1\)\)/i);
});
