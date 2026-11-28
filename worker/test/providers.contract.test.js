import test from "node:test";
import assert from "node:assert/strict";
import {
  PAYMENT_STATES,
  normalizeProviderStatus,
  validateVerifiedPayment,
  assertProviderAdapter
} from "../src/providers/contract.js";

const expected = {
  transactionId: "paynex-tx-1",
  providerOrderId: "provider-order-1",
  amountMinor: 6900,
  currency: "INR"
};
const actual = {
  verified: true,
  paynexTransactionId: "paynex-tx-1",
  providerOrderId: "provider-order-1",
  providerTransactionId: "provider-tx-1",
  amountMinor: 6900,
  currency: "INR",
  status: "SUCCESS"
};

test("normalizes known provider statuses", () => {
  assert.equal(normalizeProviderStatus("CAPTURED"), "succeeded");
  assert.equal(normalizeProviderStatus("PROCESSING"), "pending");
  assert.equal(normalizeProviderStatus("DECLINED"), "failed");
  assert.equal(normalizeProviderStatus("unknown-new-status"), "pending");
});

test("accepts only fully matched server-verified payments", () => {
  assert.equal(validateVerifiedPayment({ expected, actual }).status, "succeeded");
});

test("rejects client-only or unverified success claims", () => {
  assert.throws(() => validateVerifiedPayment({ expected, actual: { ...actual, verified: false } }), /verification/);
});

test("rejects transaction, provider order, amount and currency mismatches", () => {
  assert.throws(() => validateVerifiedPayment({ expected, actual: { ...actual, paynexTransactionId: "other" } }), /transaction reference/);
  assert.throws(() => validateVerifiedPayment({ expected, actual: { ...actual, providerOrderId: "other" } }), /order reference/);
  assert.throws(() => validateVerifiedPayment({ expected, actual: { ...actual, amountMinor: 6800 } }), /amount mismatch/);
  assert.throws(() => validateVerifiedPayment({ expected, actual: { ...actual, currency: "USD" } }), /currency mismatch/);
});

test("rejects non-success states and missing provider transaction IDs", () => {
  assert.throws(() => validateVerifiedPayment({ expected, actual: { ...actual, status: "PENDING" } }), /not confirmed/);
  assert.throws(() => validateVerifiedPayment({ expected, actual: { ...actual, providerTransactionId: "" } }), /transaction ID/);
});

test("requires the complete provider adapter surface", () => {
  const adapter = Object.fromEntries(["createPayment", "fetchPaymentStatus", "verifyWebhook", "requestRefund", "fetchRefundStatus"].map(k => [k, async () => ({})]));
  assert.equal(assertProviderAdapter(adapter), adapter);
  assert.throws(() => assertProviderAdapter({}), /missing method/);
});

test("documents the complete canonical state vocabulary", () => {
  assert.ok(PAYMENT_STATES.includes("partially_refunded"));
  assert.ok(PAYMENT_STATES.includes("disputed"));
});
