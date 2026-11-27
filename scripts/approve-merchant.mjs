#!/usr/bin/env node
/**
 * Approve a pending merchant and issue its first API key.
 * Run only after independent business, ownership, email and applicable KYC checks.
 *
 * Usage:
 *   PAYNEX_APPROVER="admin@example.com" node scripts/approve-merchant.mjs "<merchant-uuid>"
 *
 * The script prints SQL, not a database mutation. Review and apply it using an
 * authorised D1 operator account. The plaintext API key is printed once.
 */
import { randomBytes, createHash, randomUUID } from "node:crypto";

const [merchantId] = process.argv.slice(2);
const approver = (process.env.PAYNEX_APPROVER || "").trim();
if (!merchantId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(merchantId) ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(approver)) {
  console.error('Usage: PAYNEX_APPROVER="admin@example.com" node scripts/approve-merchant.mjs "<merchant-uuid>"');
  process.exit(1);
}
const apiKey = "pn_live_" + randomBytes(32).toString("base64url");
const keyHash = createHash("sha256").update(apiKey).digest("hex");
const keyId = randomUUID();
const auditId = randomUUID();
const sqlString = (value) => "'" + String(value).replaceAll("'", "''") + "'";
const sql = [
  "BEGIN IMMEDIATE;",
  `UPDATE merchants SET status='active' WHERE id=${sqlString(merchantId)} AND status='pending';`,
  `INSERT INTO api_keys (id,merchant_id,key_hash,label) SELECT ${sqlString(keyId)},id,${sqlString(keyHash)},'Initial approved key' FROM merchants WHERE id=${sqlString(merchantId)} AND status='active' AND changes()=1;`,
  `INSERT INTO audit_logs (id,merchant_id,actor,action,resource_type,resource_id) SELECT ${sqlString(auditId)},${sqlString(merchantId)},${sqlString(approver)},'merchant.approved','merchant',${sqlString(merchantId)} WHERE EXISTS (SELECT 1 FROM api_keys WHERE id=${sqlString(keyId)} AND merchant_id=${sqlString(merchantId)});`,
  "COMMIT;"
].join("\n");
console.log("\nReview the pending merchant and complete all required checks before applying.\n");
console.log("Merchant ID:", merchantId);
console.log("Approver:", approver);
console.log("One-time API key (only usable if the conditional approval SQL succeeds):", apiKey);
console.log("\nApply this SQL to the correct PAYNEX D1 database:\n");
console.log(sql);
console.log("\nThen verify merchant status is active and the key row exists. If the merchant was not pending, no key is issued by the SQL. Store the plaintext key in an approved secret manager; never commit it or embed it in browser code.");
