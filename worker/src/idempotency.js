/**
 * Ensure an idempotency key is replayed only for the same merchant payment
 * request. Amounts are stored as integer minor units.
 */
export function matchesIdempotentPaymentRequest(original, requested) {
  if (!original || !requested) return false;
  return original.payment_link_id === requested.payment_link_id &&
    Number(original.amount_minor) === Number(requested.amount_minor) &&
    original.currency === requested.currency;
}
