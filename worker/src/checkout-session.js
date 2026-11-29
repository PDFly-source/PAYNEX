const TOKEN_BYTES = 32;

export function createCheckoutSessionToken(cryptoImpl = globalThis.crypto) {
  const bytes = cryptoImpl.getRandomValues(new Uint8Array(TOKEN_BYTES));
  return [...bytes].map((value) => value.toString(16).padStart(2, "0")).join("");
}

export function chooseUniquePaiseOffset({ occupiedOffsets = [], maxOffsetPaise = 3 }) {
  if (!Number.isInteger(maxOffsetPaise) || maxOffsetPaise < 1 || maxOffsetPaise > 9) {
    throw new Error("maxOffsetPaise must be an integer from 1 to 9");
  }
  const occupied = new Set(occupiedOffsets.map(Number));
  for (let offset = 1; offset <= maxOffsetPaise; offset += 1) {
    if (!occupied.has(offset)) return offset;
  }
  return null;
}

export function buildCheckoutStatusPayload(row) {
  if (!row) throw new Error("Checkout transaction is required");
  return {
    transaction_id: row.id,
    status: row.status,
    amount_minor: Number(row.amount_minor),
    currency: row.currency,
    verified_at: row.verified_at || null,
    fulfillment_status: row.fulfillment_status || null,
    subscription_expires_at: row.subscription_expires_at || null
  };
}

export const TERMINAL_CHECKOUT_STATES = Object.freeze(["verified", "failed", "expired", "refunded"]);
