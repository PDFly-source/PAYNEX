/**
 * Provider-neutral payment contract.
 *
 * This module deliberately contains no provider credentials, endpoint URLs, or
 * assumptions about Paytm checksum formats. A provider adapter must implement
 * the contract using that provider's current official API specification.
 */
const fail = (message) => { throw new Error(message); };

export const PAYMENT_STATES = Object.freeze([
  "created", "pending", "authorized", "succeeded", "failed", "expired",
  "refund_pending", "partially_refunded", "refunded", "disputed"
]);

export function normalizeProviderStatus(rawStatus) {
  const status = String(rawStatus ?? "").trim().toUpperCase();
  if (["SUCCESS", "SUCCEEDED", "CAPTURED", "COMPLETED"].includes(status)) return "succeeded";
  if (["PENDING", "PROCESSING", "INITIATED"].includes(status)) return "pending";
  if (["FAILED", "DECLINED", "CANCELLED"].includes(status)) return "failed";
  if (["EXPIRED", "TIMEOUT"].includes(status)) return "expired";
  if (["AUTHORIZED", "AUTHORISED"].includes(status)) return "authorized";
  if (["REFUND_PENDING", "REFUND_INITIATED"].includes(status)) return "refund_pending";
  if (["REFUNDED", "REFUND_SUCCESS"].includes(status)) return "refunded";
  if (["DISPUTED", "CHARGEBACK"].includes(status)) return "disputed";
  return "pending"; // Unknown provider states fail closed.
}

/**
 * Validate a provider's server-to-server status response before PAYNEX may
 * transition an internal transaction to succeeded.
 *
 * The adapter MUST perform authentication/checksum validation and an
 * authoritative provider status fetch before passing verified=true.
 */
export function validateVerifiedPayment({ expected, actual }) {
  if (!expected || !actual) fail("Expected and actual payment records are required");
  if (actual.verified !== true) fail("Provider verification is required");
  if (!expected.transactionId || actual.paynexTransactionId !== expected.transactionId) {
    fail("PAYNEX transaction reference mismatch");
  }
  if (!expected.providerOrderId || actual.providerOrderId !== expected.providerOrderId) {
    fail("Provider order reference mismatch");
  }
  if (!Number.isSafeInteger(expected.amountMinor) || expected.amountMinor <= 0 ||
      !Number.isSafeInteger(actual.amountMinor) || actual.amountMinor <= 0 ||
      expected.amountMinor !== actual.amountMinor) {
    fail("Payment amount mismatch");
  }
  if (String(expected.currency).toUpperCase() !== String(actual.currency).toUpperCase()) {
    fail("Payment currency mismatch");
  }
  if (String(actual.currency).toUpperCase() !== "INR") fail("Unsupported currency");
  if (normalizeProviderStatus(actual.status) !== "succeeded") {
    fail("Provider has not confirmed successful payment");
  }
  if (!actual.providerTransactionId) fail("Provider transaction ID is required");
  return Object.freeze({
    status: "succeeded",
    transactionId: expected.transactionId,
    providerOrderId: expected.providerOrderId,
    providerTransactionId: actual.providerTransactionId,
    amountMinor: expected.amountMinor,
    currency: "INR"
  });
}

/** Validate the minimum adapter surface at application startup. */
export function assertProviderAdapter(adapter) {
  for (const method of ["createPayment", "fetchPaymentStatus", "verifyWebhook", "requestRefund", "fetchRefundStatus"]) {
    if (typeof adapter?.[method] !== "function") fail(`Provider adapter missing method: ${method}`);
  }
  return adapter;
}
