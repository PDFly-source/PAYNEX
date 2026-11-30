import test from "node:test";
import assert from "node:assert/strict";
import { getPhaseCapabilitySnapshot, isPhaseCOperationAllowed } from "../src/phase-gates.js";

test("PAYNEX V3 exposes Phase A and B as active software phases", () => {
  const snapshot = getPhaseCapabilitySnapshot();
  assert.equal(snapshot.architecture_version, "3.0");
  assert.equal(snapshot.phases.A.status, "active");
  assert.equal(snapshot.phases.B.status, "active");
});

test("Phase C remains hard-locked regardless of runtime configuration", () => {
  assert.equal(isPhaseCOperationAllowed({ PHASE_C_ENABLED: "true", RBI_APPROVED: "true" }), false);
  assert.equal(getPhaseCapabilitySnapshot().phases.C.enabled, false);
  assert.equal(getPhaseCapabilitySnapshot().phases.C.status, "locked");
});

test("verification never auto-confirms from customer supplied evidence", () => {
  const v = getPhaseCapabilitySnapshot().payment_verification;
  assert.equal(v.customer_screenshot_as_proof, false);
  assert.equal(v.customer_entered_utr_as_proof, false);
  assert.equal(v.automatic_paid_without_trusted_evidence, false);
  assert.equal(v.trusted_live_bank_feed, false);
});

test("consumer payment apps, SMS and email listeners are not dependencies", () => {
  const d = getPhaseCapabilitySnapshot().dependencies;
  assert.equal(d.paytm_business_required, false);
  assert.equal(d.phonepe_business_required, false);
  assert.equal(d.google_pay_business_required, false);
  assert.equal(d.sms_listener, false);
  assert.equal(d.email_listener, false);
});
