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
  assert.ok(worker.includes("Mode B manual reconciliation requires CSV statement source selection"));
  assert.ok(worker.includes("Approve shared Identity KYC and Business KYB"));
  assert.ok(worker.includes("A reviewer note of at least 5 characters is required"));
  assert.ok(worker.includes("if(merchant) await env.DB.prepare(\"UPDATE merchants SET upi_id=?"));
  assert.ok(worker.includes("merchant_review_records (id,merchant_id,review_type,status"));
  assert.ok(worker.includes("WHERE lower(applicant_email)=lower(?) AND merchant_id IS NULL"));
  assert.ok(worker.includes("excluded.upi_id IS merchant_mode_onboarding.upi_id"));
  assert.ok(worker.includes("excluded.provider_code IS merchant_mode_onboarding.provider_code"));
  assert.ok(worker.includes("const latest = new Map()"));
  assert.ok(worker.includes("excluded.identity_type=merchant_mode_onboarding.identity_type"));
  assert.ok(worker.includes("excluded.kyc_evidence_refs_json=merchant_mode_onboarding.kyc_evidence_refs_json"));
  assert.ok(worker.includes("excluded.upi_id IS merchant_mode_onboarding.upi_id"));
  assert.ok(worker.includes("excluded.provider_code IS merchant_mode_onboarding.provider_code"));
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

test("private KYC evidence is encrypted, admin-reviewed and required for identity/business/UPI approvals", () => {
  assert.ok(worker.includes('url.pathname === "/api/merchant/kyc-documents"'));
  assert.ok(worker.includes('url.pathname === "/api/admin/kyc-documents"'));
  assert.ok(worker.includes("encryptSecret(btoa(binary),env.WEBHOOK_ENCRYPTION_KEY)"));
  assert.ok(worker.includes("row.posted_at"));
  assert.ok(worker.includes("itemStatus=\"manual_review\""));
  assert.ok(worker.includes("Approve at least one identity document before approving Identity KYC"));
  assert.ok(worker.includes("Approve at least one business document before approving Business KYB"));
  assert.ok(worker.includes("Approve a bank/UPI ownership evidence document before approving ownership"));
  assert.ok(merchantUi.includes('id="kycIdentityFile"'));
  assert.ok(merchantUi.includes('id="uploadKycEvidence"'));
  assert.ok(adminUi.includes('id="kycEvidenceQueue"'));
  assert.ok(adminUi.includes("Download securely"));
});

test("statement CSV reconciliation is exact-match only and never marks transactions paid", () => {
  assert.ok(worker.includes("parseBankStatementCsv(rawText)"));
  assert.ok(worker.includes('"/api/v1/reconciliation/csv"'));
  assert.ok(worker.includes("source_authenticated:false"));
  assert.ok(worker.includes("payments_marked_paid:0"));
  assert.ok(worker.includes("merchant_uploaded_csv_unverified"));
  assert.ok(merchantUi.includes('csv_text:await file.text()'));
});

test("all deploy workflows include additive onboarding migration", () => {
  for (const workflow of workflows) {
    const steps = ["0022_merchant_attestation_separation.sql","0023_merchant_limited_dashboard_access.sql","0024_merchant_limited_workspace_sandbox.sql","0025_merchant_mode_aware_onboarding.sql","0026_private_kyc_documents.sql"].map(x=>workflow.indexOf(x));
    assert.ok(steps.every(x=>x>=0));
    assert.deepEqual([...steps].sort((a,b)=>a-b),steps);
  }
});
