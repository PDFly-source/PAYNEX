// Public capability contract. Phase C is deliberately hard-locked in code;
// environment variables or merchant/provider configuration cannot activate it.
const PHASE_C_LOCKED = true;

export function getPhaseCapabilitySnapshot() {
  return Object.freeze({
    architecture_version: "3.0",
    phases: Object.freeze({
      A: Object.freeze({ status: "active", mode: "independent_merchant_direct", scope: "software, orders, checkout initiation, merchant-owned bank acceptance, statement reconciliation, ledger and SaaS billing" }),
      B: Object.freeze({ status: "active", mode: "provider_neutral_orchestration", scope: "routing, evidence validation, reconciliation, risk, webhooks, sandbox and provider adapters subject to provider approval" }),
      C: Object.freeze({ status: PHASE_C_LOCKED ? "locked" : "inactive", enabled: false, scope: "own PA/PSP/TPAP, escrow, pooled settlement, network participation and other regulated operator functions", activation: "not available through runtime configuration; requires a separate legally authorised and reviewed release" })
    }),
    payment_verification: Object.freeze({ trusted_live_bank_feed: false, authorised_provider_adapter: false, statement_import_reconciliation: true, merchant_bank_statement_attestation: true, customer_screenshot_as_proof: false, customer_entered_utr_as_proof: false, automatic_paid_without_trusted_evidence: false }),
    dependencies: Object.freeze({ paytm_business_required: false, phonepe_business_required: false, google_pay_business_required: false, sms_listener: false, email_listener: false }),
    funds_policy: "Customer funds flow directly to the merchant's eligible bank/provider relationship; PAYNEX does not custody or pool funds"
  });
}

export function isPhaseCOperationAllowed() {
  return false;
}
