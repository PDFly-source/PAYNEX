import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration = await readFile(new URL("../migrations/0014_billing_invoices_double_entry.sql", import.meta.url), "utf8");
const creditMigration = await readFile(new URL("../migrations/0016_invoice_item_credit_status.sql", import.meta.url), "utf8");
const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
const merchantDashboard = await readFile(new URL("../../dashboard/index.html", import.meta.url), "utf8");

test("billing migration defines invoice, item and chained double-entry journal tables", () => {
  for (const table of ["billing_invoices","billing_invoice_items","billing_journal_state","billing_journal_entries","billing_journal_lines"]) {
    assert.match(migration, new RegExp("CREATE TABLE IF NOT EXISTS " + table + "\\b"));
  }
  assert.ok(migration.includes("UNIQUE(merchant_id,period_start,period_end,currency)"));
  assert.match(migration, /previous_hash TEXT NOT NULL UNIQUE/);
  assert.match(migration, /entry_hash TEXT NOT NULL UNIQUE/);
  assert.ok(migration.includes("CHECK((debit_minor > 0 AND credit_minor = 0) OR (credit_minor > 0 AND debit_minor = 0))"));
});

test("only verified payments in separate-invoice mode accrue commission", () => {
  assert.ok(worker.includes('settings?.commission_collection_mode !== "separate_invoice"'));
  assert.ok(worker.includes('tx.status !== "verified"'));
  assert.ok(worker.includes("INSERT OR IGNORE INTO commission_ledger"));
  assert.ok(worker.includes("recordCommissionAccrual(env, tx.id)"));
  assert.ok(worker.includes("recordCommissionAccrual(env,transactionId)"));
});

test("billing journal balances entries and uses a chained SHA-256 hash", () => {
  assert.ok(worker.includes("debit!==credit"));
  assert.ok(worker.includes('sha256(state.last_hash + "." + payloadJson)'));
  assert.ok(worker.includes("previous_hash,entry_hash,payload_json"));
  assert.ok(worker.includes("commission-accrual:"));
  assert.ok(worker.includes("invoice-payment:"));
});

test("admin billing endpoints are protected by the existing admin route gate and record manual payment attestation", () => {
  assert.ok(worker.includes('/api/admin/billing/invoices'));
  assert.ok(worker.includes('/api/admin/billing/invoices/generate'));
  assert.ok(worker.includes('invoicePaidMatch'));
  assert.ok(worker.includes('manual_admin_attestation:true'));
  assert.ok(worker.includes('verification_mode:"manual_admin_attestation"'));
});

test("monthly invoice automation and online hash-chain verification are wired", async () => {
  const config = await readFile(new URL("../wrangler.toml", import.meta.url), "utf8");
  assert.ok(config.includes('"0 2 1 * *"'));
  assert.ok(worker.includes('controller.cron==="0 2 1 * *"'));
  assert.ok(worker.includes('/api/admin/billing/journal/verify'));
  assert.ok(migration.includes("billing_journal_entries_no_update"));
  assert.ok(migration.includes("billing_journal_lines_no_delete"));
  assert.ok(creditMigration.includes("CREATE TABLE IF NOT EXISTS billing_invoice_item_credits"));
});

test("merchant invoice history is scoped to the authenticated merchant", () => {
  assert.ok(worker.includes('/api/v1/billing/invoices'));
  assert.ok(worker.includes('WHERE merchant_id=? ORDER BY created_at DESC LIMIT 100'));
  assert.ok(merchantDashboard.includes('id="merchantBilling"'));
  assert.ok(merchantDashboard.includes('id="refreshMerchantBilling"'));
});

test("provider-confirmed refunds reverse unpaid commission and flag paid invoices for credit-note review", () => {
  assert.ok(worker.includes("reverseCommissionAccrual(env,transactionId)"));
  assert.ok(worker.includes("commission-reversal:"));
  assert.ok(worker.includes("billing.refund_after_invoice_paid_review"));
  assert.ok(worker.includes("billing_invoice_item_credits"));
});

test("invoice payment state, audit and journal append share one atomic batch", () => {
  const start = worker.indexOf('const extraStatements=invoice.status==="open"?');
  const end = worker.indexOf('if(!journal.appended && !journal.duplicate)', start);
  assert.ok(start >= 0 && end > start);
  const block = worker.slice(start, end);
  assert.ok(block.includes('UPDATE billing_invoices SET status=\'paid\''));
  assert.ok(block.includes('UPDATE commission_ledger SET status=\'collected\''));
  assert.ok(block.includes('billing.invoice_marked_paid'));
  assert.ok(block.includes('},extraStatements)'));
});
