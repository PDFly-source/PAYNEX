import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const sql = await readFile(new URL("../migrations/0018_pay-nex-10-system-foundation.sql", import.meta.url), "utf8");

test("PAYNEX 0018 migration is additive and does not destroy existing data", () => {
  assert.match(sql, /CREATE TABLE IF NOT EXISTS merchant_payment_provider_connections/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS payment_routing_rules/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS orders/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS payment_attempts/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS reconciliation_batches/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS reconciliation_items/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS saas_billing_profiles/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS saas_invoices/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS saas_invoice_lines/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS payment_disputes/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS merchant_review_records/i);
  assert.doesNotMatch(sql, /\bDROP\s+(TABLE|COLUMN|INDEX)\b/i);
  assert.doesNotMatch(sql, /\bDELETE\s+FROM\b/i);
});

test("provider secrets are represented only as encrypted ciphertext fields", () => {
  assert.match(sql, /credential_ciphertext TEXT/i);
  assert.match(sql, /credential_key_version TEXT/i);
  assert.doesNotMatch(sql, /credential_plaintext|api_secret_plain/i);
});

test("payment attempts support an idempotency key and unknown state", () => {
  assert.match(sql, /'unknown'/i);
  assert.match(sql, /UNIQUE\s*\(merchant_id,idempotency_key\)/i);
});

test("SaaS fee configuration is capped at two percent", () => {
  assert.match(sql, /fee_basis_points INTEGER NOT NULL DEFAULT 100 CHECK\(fee_basis_points BETWEEN 0 AND 200\)/i);
});

test("provider connection foundation uses a versioned table name to preserve legacy provider schema", async () => {
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  assert.match(sql, /CREATE TABLE IF NOT EXISTS merchant_payment_provider_connections/i);
  assert.doesNotMatch(sql, /CREATE TABLE IF NOT EXISTS merchant_provider_connections/i);
  assert.match(worker, /merchant_payment_provider_connections/);
});

test("PAYNEX V2 integration preserves verified-session admin authentication", async () => {
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  assert.match(worker, /createPaynexAuth/);
  assert.match(worker, /emailVerified !== true/);
  assert.match(worker, /verifyAdminKeySession/);
  assert.doesNotMatch(worker, /const expected = env\.ADMIN_API_TOKEN \|\| env\.ADMIN_ACCESS_KEY/);
});

test("merchant attestation is isolated from verified payment state and fulfilment", async () => {
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  const migration = await readFile(new URL("../migrations/0022_merchant_attestation_separation.sql", import.meta.url), "utf8");
  assert.match(migration, /CREATE TABLE IF NOT EXISTS merchant_payment_confirmations/i);
  assert.match(migration, /UNIQUE\(merchant_id,merchant_reference\)/i);
  assert.match(migration, /payment_attempt_id TEXT NOT NULL UNIQUE/i);
  assert.match(worker, /merchant_attests_received_credit!==true/);
  assert.match(worker, /status:"merchant_confirmed"/);
  assert.match(worker, /bank_verified:false/);
  assert.match(worker, /fulfillment_triggered:false/);
  assert.doesNotMatch(worker, /UPDATE orders SET status='paid'.*merchant/i);
  assert.match(worker, /payment\.merchant_confirmed/);
  assert.match(worker, /parseBankStatementCsv\(rawText\)/);
  assert.match(worker, /source_authenticated:false/);
  assert.match(worker, /payments_marked_paid:0/);
  assert.match(worker, /url\.pathname === "\/api\/v1\/reconciliation\/rows"/);
});

test("V2 merchant dashboard script is valid and contains no upload controls", async () => {
  const dashboard = await readFile(new URL("../../dashboard/v2-payments.html", import.meta.url), "utf8");
  const script = dashboard.match(/<script>([\s\S]*?)<\/script>/i)?.[1];
  assert.ok(script, "dashboard inline script exists");
  assert.doesNotThrow(() => new vm.Script(script));
  assert.doesNotMatch(dashboard, /type=["']file["']|statementFile|reconcileCsv|statementRows/i);
  assert.match(dashboard, /Merchant confirmation engine/);
  assert.match(dashboard, /MERCHANT_CONFIRMED/);
});

test("Direct UPI availability requires a verified eligible business UPI profile", async () => {
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  assert.match(worker, /merchant\.upi_account_type === "business" && Number\(merchant\.upi_ownership_verified\) === 1/);
  assert.match(worker, /No implemented live adapter or approved business UPI profile is available/);
});
