import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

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

test("Direct UPI bank confirmation records verification evidence and dispatches post-verification work", async () => {
  const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
  assert.match(worker, /merchant_manual_bank_statement_attestation/);
  assert.match(worker, /enqueueVerifiedTransactionEvent\(env,transactionId,"payment\.succeeded"\)/);
  assert.match(worker, /fulfillVerifiedTransaction\(env,transactionId\)/);
  assert.match(worker, /bank_reference:bankReference/);
  assert.match(worker, /PAYNEX did not independently access or verify the bank account/);
});
