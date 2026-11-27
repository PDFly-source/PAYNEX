#!/usr/bin/env node
/**
 * Create a pending merchant application record. This does NOT activate the merchant
 * and does NOT issue an API key. An authorised operator must complete due diligence
 * and run approve-merchant.mjs after approval.
 *
 * Run locally:
 *   node scripts/provision-merchant.mjs "Business name" "owner@example.com" "merchant@upi"
 *
 * Apply the generated SQL to the configured D1 database using an authorised account.
 */
import { randomUUID } from "node:crypto";

const [businessName, email = "", upiId = ""] = process.argv.slice(2);
if (!businessName?.trim() || businessName.trim().length > 160 || email.length > 254 || upiId.length > 120) {
  console.error('Usage: node scripts/provision-merchant.mjs "Business name" "email" "merchant@upi"');
  process.exit(1);
}
const merchantId = randomUUID();
const sqlString = (value) => "'" + String(value).replaceAll("'", "''") + "'";
const statement = `INSERT INTO merchants (id,business_name,email,upi_id,status) VALUES (${sqlString(merchantId)},${sqlString(businessName.trim())},${sqlString(email.trim())},${sqlString(upiId.trim())},'pending');`;
console.log("\nPAYNEX merchant application prepared. It remains PENDING and has no API key.\n");
console.log("Merchant ID:", merchantId);
console.log("\nApply this SQL to D1:\n");
console.log(statement);
console.log("\nAfter independently verifying the business, ownership, email and required KYC, an authorised operator may run:");
console.log(`node scripts/approve-merchant.mjs "${merchantId}"`);
console.log("\nDo not approve unverified applicants. Keep generated credentials out of browser code, logs and Git.");
