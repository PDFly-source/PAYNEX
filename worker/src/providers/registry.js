/**
 * BYOK provider registry.
 *
 * Registry entries describe the adapter contract and onboarding state. A
 * provider is not checkout-enabled merely because a merchant stored keys.
 * Each adapter must pass official-provider onboarding, credential validation,
 * signed webhook/status verification and refund conformance tests before its
 * status can be changed to live by a reviewed release.
 */
const definitions = [
  { code: "paytm", label: "Paytm for Business", capabilities: ["upi", "cards", "netbanking", "status_lookup", "refunds"], adapter_status: "existing_platform_adapter_not_yet_byok_enabled" },
  { code: "phonepe", label: "PhonePe Business", capabilities: ["upi", "cards", "netbanking", "status_lookup", "refunds"], adapter_status: "contract_only" },
  { code: "razorpay", label: "Razorpay", capabilities: ["upi", "cards", "netbanking", "status_lookup", "refunds"], adapter_status: "contract_only" },
  { code: "cashfree", label: "Cashfree", capabilities: ["upi", "cards", "netbanking", "status_lookup", "refunds"], adapter_status: "contract_only" }
];

export const PAYMENT_ADAPTERS = Object.freeze(definitions.map((item) => Object.freeze({
  ...item,
  checkout_enabled: false
})));

export function getPaymentAdapter(providerCode) {
  return PAYMENT_ADAPTERS.find((item) => item.code === String(providerCode || "").toLowerCase()) || null;
}

export function validateAdapterPayment({ expected, actual }) {
  if (!expected || !actual) throw new Error("Expected and actual provider payment records are required");
  if (String(actual.merchant_reference || "") !== String(expected.merchant_reference || "")) throw new Error("Provider merchant reference mismatch");
  if (Number(actual.amount_minor) !== Number(expected.amount_minor)) throw new Error("Provider amount mismatch");
  if (String(actual.currency || "").toUpperCase() !== String(expected.currency || "").toUpperCase()) throw new Error("Provider currency mismatch");
  if (actual.authoritative !== true || actual.signature_verified !== true || actual.status !== "succeeded") {
    throw new Error("Only an authenticated authoritative provider success can verify a payment");
  }
  if (!actual.provider_transaction_id) throw new Error("Provider transaction reference is required");
  return true;
}
