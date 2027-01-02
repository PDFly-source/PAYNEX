/**
 * Public checkout link helpers for the personal collection lane.
 *
 * A checkout link fixes the amount AND the customer reference on the server, so the
 * public path can never choose its own amount, and the merchant API key never leaves
 * the Worker. Nothing here marks a payment paid: an order created from a public link
 * still needs a signed device observation and the owner's explicit attestation.
 */

const TOKEN_RE = /^[A-Za-z0-9_-]{16,80}$/;
const MIN_LINK_AMOUNT_MINOR = 100;
const MAX_LINK_AMOUNT_MINOR = 100000000;
const MAX_LINK_USES = 1000;

export const PUBLIC_ORDER_STATUS_LABELS = Object.freeze({
  pending: "Waiting for payment",
  observed_paid: "Payment detected, awaiting owner confirmation",
  confirmed: "Payment confirmed by the owner",
  expired: "This payment window closed",
  cancelled: "This payment request was cancelled"
});

/** A random, unguessable public token. Never derived from the order id. */
export function newPublicToken(cryptoImpl = globalThis.crypto) {
  const bytes = cryptoImpl.getRandomValues(new Uint8Array(24));
  return [...bytes].map((value) => value.toString(16).padStart(2, "0")).join("");
}

export function isPublicToken(value) {
  return TOKEN_RE.test(String(value ?? ""));
}

/**
 * Validate an owner-supplied link definition.
 * The amount is a whole rupee figure: the paise offset is added per order later.
 */
export function validateCheckoutLinkInput(body = {}) {
  const amountMinor = Number(body.amount_minor);
  if (!Number.isSafeInteger(amountMinor) || amountMinor < MIN_LINK_AMOUNT_MINOR || amountMinor > MAX_LINK_AMOUNT_MINOR) {
    throw new Error("amount_minor must be a whole number of paise between 100 and 100000000");
  }
  if (amountMinor % 100 !== 0) {
    throw new Error("amount_minor must be a whole rupee amount; the paise offset is added per order");
  }
  const customerRef = String(body.customer_ref ?? "").trim().slice(0, 120);
  if (customerRef.length < 2) {
    throw new Error("A customer reference is required because the personal lane is allowlist-only");
  }
  const label = String(body.label ?? "").trim().slice(0, 120) || null;
  const note = String(body.note ?? "").trim().slice(0, 200) || null;
  const rawMaxUses = body.max_uses === undefined || body.max_uses === null ? 1 : Number(body.max_uses);
  if (!Number.isInteger(rawMaxUses) || rawMaxUses < 1 || rawMaxUses > MAX_LINK_USES) {
    throw new Error(`max_uses must be a whole number between 1 and ${MAX_LINK_USES}`);
  }
  let expiresAt = null;
  if (body.expires_at !== undefined && body.expires_at !== null && String(body.expires_at).trim() !== "") {
    const raw = String(body.expires_at).trim();
    if (!Number.isFinite(Date.parse(raw))) throw new Error("expires_at must be a valid ISO date-time");
    expiresAt = raw;
  }
  return { amountMinor, customerRef, label, note, maxUses: rawMaxUses, expiresAt };
}

/** Can this link still mint an order? */
export function checkLinkUsable(link, nowMs = Date.now()) {
  if (!link) return { usable: false, status: 404, reason: "link_not_found" };
  if (!Number(link.enabled)) return { usable: false, status: 410, reason: "link_disabled" };
  if (Number(link.uses) >= Number(link.max_uses)) return { usable: false, status: 410, reason: "link_exhausted" };
  if (link.expires_at) {
    const expiresMs = Date.parse(String(link.expires_at).replace(" ", "T") + (String(link.expires_at).includes("Z") ? "" : "Z"));
    if (Number.isFinite(expiresMs) && nowMs > expiresMs) {
      return { usable: false, status: 410, reason: "link_expired" };
    }
  }
  return { usable: true, status: 200, reason: null };
}

/**
 * The only order shape a public caller may see.
 * No merchant id, no internal customer reference, no observation ids, no raw text.
 */
export function publicOrderView(order, { upiIntent = null, upiOpenIntent = null } = {}) {
  if (!order) return null;
  const status = String(order.status || "pending");
  return {
    reference: order.reference,
    status,
    status_label: PUBLIC_ORDER_STATUS_LABELS[status] || "Unknown state",
    base_amount_minor: Number(order.base_amount_minor),
    payable_amount_minor: Number(order.payable_amount_minor),
    currency: String(order.currency || "INR"),
    note: order.note || null,
    expires_at: order.expires_at || null,
    observed_at: order.observed_at || null,
    confirmed_at: order.confirmed_at || null,
    upi_intent: status === "pending" ? upiIntent : null,
    // Open-UPI-App button intent (pa/pn/am/cu only); QR uses upi_intent.
    upi_open_intent: status === "pending" ? upiOpenIntent : null,
    lane: "personal_collection",
    bank_verified: false
  };
}
