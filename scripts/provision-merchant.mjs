#!/usr/bin/env node
/**
 * Generate a merchant record and one-time API key.
 * Run locally: node scripts/provision-merchant.mjs "Business name" "owner@example.com" "merchant@upi"
 * The generated SQL contains only the SHA-256 hash. The plaintext API key is printed once.
 * Apply SQL with: npx wrangler d1 execute paynex-db --remote --command "<SQL>"
 */
import { randomBytes, createHash, randomUUID } from "node:crypto";

const [businessName, email = "", upiId = ""] = process.argv.slice(2);
if (!businessName?.trim()) {
  console.error('Usage: node scripts/provision-merchant.mjs "Business name" "email" "merchant@upi"');
  process.exit(1);
}
const merchantId = randomUUID();
const apiKey = "pn_live_" + randomBytes(32).toString("base64url");
const keyHash = createHash("sha256").update(apiKey).digest("hex");
const sqlString = (value) => "'" + String(value).replaceAll("'", "''") + "'";
const statements = [
  `INSERT INTO merchants (id,business_name,email,upi_id,status) VALUES (${sqlString(merchantId)},${sqlString(businessName.trim())},${sqlString(email)},${sqlString(upiId)},'active');`,
  `INSERT INTO api_keys (id,merchant_id,key_hash,label) VALUES (${sqlString(randomUUID())},${sqlString(merchantId)},${sqlString(keyHash)},'Initial API key');`
];
console.log("\nPAYNEX merchant provisioned locally (not yet inserted into D1).\n");
console.log("Merchant ID:", merchantId);
console.log("API key (copy now; it cannot be recovered):", apiKey);
console.log("\nApply this SQL to D1:\n");
console.log(statements.join("\n"));
console.log("\nKeep the API key in a password manager or server-side secret store. Never put it in frontend code or commit it to Git.");
