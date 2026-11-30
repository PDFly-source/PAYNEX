import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration = await readFile(new URL("../migrations/0025_merchant_mode_aware_onboarding.sql", import.meta.url), "utf8");
const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
const merchantUi = await readFile(new URL("../../dashboard/index.html", import.meta.url), "utf8");
const adminUi = await readFile(new URL("../../dashboard/admin.html", import.meta.url), "utf8");
const workflows = await Promise.all([
  readFile(new URL("../../.github/workflows/deploy-production.yml", import.meta.url), "utf8"),
  readFile(new URL("../../.github/workflows/deploy-v2-staging.yml", import.meta.url), "utf8"),
  readFile(new URL("../../.github/workflows/deploy-worker.yml", import.meta.url), "utf8")
]);

test("mode onboarding stores shared KYC and independent A/B/C review states", () => {
  for (const field of ["identity_review_status","business_review_status","mode_a_status","mode_b_status","mode_c_status","upi_review_status","statement_source","provider_code","kyc_evidence_refs_json"]) assert.ok(migration.includes(field));
  assert.ok(migration.includes("applicant_email TEXT PRIMARY KEY"));
});

test("verified applicant can save UPI before merchant activation without enabling public collection", () => {
  assert.ok(worker.includes('url.pathname === "/api/merchant/mode-onboarding"'));
  assert.ok(worker.includes("getVerifiedSession(request, env)"));
  assert.ok(worker.includes("upi_ownership_verified=0"));
  assert.ok(worker.includes("Personal UPI is not treated as business ownership proof"));
});

test("Mode A/B/C admin review is separately authorised and audited", () => {
  assert.ok(worker.includes('url.pathname === "/api/admin/mode-onboarding"'));
  assert.ok(worker.includes('url.pathname === "/api/admin/mode-onboarding/review"'));
  assert.ok(worker.includes('"merchant.mode_onboarding."+type+".reviewed"'));
  assert.ok(worker.includes("Personal UPI cannot be marked as business-owned"));
  assert.ok(worker.includes("Mode B approval requires a configured statement source"));
  assert.ok(worker.includes("Mode C cannot be approved until the selected provider connection is approved and active"));
});

test("merchant portal captures all three modes and UPI profile", () => {
  for (const id of ["modeA","modeB","modeC","onboardingUpiId","onboardingUpiType","onboardingStatementSource","onboardingProviderCode","onboardingEvidenceRefs","onboardingComplianceAck"]) assert.ok(merchantUi.includes('id="'+id+'"'));
  assert.ok(merchantUi.includes("/api/merchant/mode-onboarding"));
});

test("admin portal exposes onboarding queue and independent review controls", () => {
  assert.ok(adminUi.includes("/api/admin/mode-onboarding"));
  assert.ok(adminUi.includes("submitModeReview"));
  assert.ok(adminUi.includes("mode_a"));
  assert.ok(adminUi.includes("mode_b"));
  assert.ok(adminUi.includes("mode_c"));
});

test("all deploy workflows include additive onboarding migration", () => {
  for (const workflow of workflows) assert.ok(workflow.includes("0025_merchant_mode_aware_onboarding.sql"));
});
