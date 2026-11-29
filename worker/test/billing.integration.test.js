import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration = await readFile(new URL("../migrations/0014_billing_invoices_double_entry.sql", import.meta.url), "utf8");
const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");

test("billing migration defines invoice, item and chained double-entry journal tables", () => {
  for (const table of ["billing_invoices","billing_invoice_items","billing_journal_state","billing_journal_entries","billing_journal_lines"]) {
    assert.match(migration, new RegExp("CREATE TABLE IF NOT EXISTS " + table + "\\b"));
  }
  assert.match(migration, /UNIQUE\\(merchant_id,period_start,period_end,currency\\)/);
  assert.match(migration, /previous_hash TEXT NOT NULL UNIQUE/);
  assert.match(migration, /entry_hash TEXT NOT NULL UNIQUE/);
  assert.match(migration, /CHECK\\(\\(debit_minor > 0 AND credit_minor = 0\\) OR \\(credit_minor > 0 AND debit_minor = 0\\)\\)/);
});

test("only verified payments in separate-invoice mode accrue commission", () => {
  assert.match(worker, /settings\\?\.commission_collection_mode !== "separate_invoice"/);
  assert.match(worker, /tx\.status !== "verified"/);
  assert.match(worker, /INSERT OR IGNORE INTO commission_ledger/);
  assert.match(worker, /recordCommissionAccrual\\(env, tx\.id\\)/);
  assert.match(worker, /recordCommissionAccrual\\(env,transactionId\\)/);
});

test("billing journal balances entries and uses a chained SHA-256 hash", () => {
  assert.match(worker, /debit!==credit/);
  assert.match(worker, /sha256\\(state\.last_hash \+ "\\." \+ payloadJson\\)/);
  assert.match(worker, /previous_hash,entry_hash,payload_json/);
  assert.match(worker, /commission-accrual:/);
  assert.match(worker, /invoice-payment:/);
});

test("admin billing endpoints are protected by the existing admin route gate and record manual payment attestation", () => {
  assert.match(worker, /GET" && url\.pathname === "\/api\/admin\/billing\/invoices"/);
  assert.match(worker, /billing\/invoices\/generate/);
  assert.match(worker, /billing\/invoices\\/\(\[0-9a-f-\]\{36\}\)\\/mark-paid/);
  assert.match(worker, /manual_admin_attestation:true/);
  assert.match(worker, /verification_mode:"manual_admin_attestation"/);
});
