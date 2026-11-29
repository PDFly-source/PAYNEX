const RAILS = new Set(["upi_api","gateway","direct_upi"]);
const CURRENCIES = /^[A-Z]{3}$/;

export function validateMoney(amountMinor, currency = "INR") {
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 1 || amountMinor > 10000000000) {
    throw new TypeError("amount_minor must be a positive safe integer");
  }
  const normalized = String(currency).toUpperCase();
  if (!CURRENCIES.test(normalized)) throw new TypeError("currency must be a three-letter ISO code");
  return { amountMinor, currency: normalized };
}

export function calculateSaasFee(amountMinor, basisPoints) {
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) throw new TypeError("Invalid amount_minor");
  if (!Number.isInteger(basisPoints) || basisPoints < 0 || basisPoints > 200) throw new TypeError("fee_basis_points must be between 0 and 200");
  // Round half up in the smallest currency unit.
  return Math.floor((amountMinor * basisPoints + 5000) / 10000);
}

export function choosePaymentRail({ rules = [], availableRails = [], amountMinor, currency = "INR" }) {
  const available = new Set(availableRails.filter(rail => RAILS.has(rail)));
  const ordered = [...rules].filter(rule => rule.enabled !== 0 && rule.enabled !== false)
    .sort((a,b) => Number(a.priority ?? 100) - Number(b.priority ?? 100));
  for (const rule of ordered) {
    if (String(rule.currency || "INR").toUpperCase() !== currency) continue;
    if (rule.min_amount_minor != null && amountMinor < Number(rule.min_amount_minor)) continue;
    if (rule.max_amount_minor != null && amountMinor > Number(rule.max_amount_minor)) continue;
    let rails;
    try { rails = JSON.parse(rule.allowed_rails_json); } catch { continue; }
    if (!Array.isArray(rails)) continue;
    const selected = rails.find(rail => available.has(rail));
    if (selected) return { rail: selected, ruleId: rule.id, feeMode: rule.fee_mode || "merchant_absorbs" };
  }
  const fallback = ["upi_api","gateway","direct_upi"].find(rail => available.has(rail));
  return fallback ? { rail: fallback, ruleId: null, feeMode: "merchant_absorbs" } : null;
}

export function canStartAnotherAttempt(attempts = []) {
  return !attempts.some(item => ["created","pending","unknown"].includes(String(item.status)));
}

export function matchStatementRow({ externalReference, amountMinor, currency, transactions = [] }) {
  if (!externalReference || !Number.isSafeInteger(amountMinor) || amountMinor < 1) return { status: "manual_review", transaction: null };
  const matches = transactions.filter(tx =>
    String(tx.provider_reference || "") === String(externalReference) &&
    Number(tx.amount_minor) === amountMinor &&
    String(tx.currency || "INR").toUpperCase() === String(currency || "INR").toUpperCase()
  );
  if (matches.length === 1) return { status: "matched", transaction: matches[0] };
  if (matches.length > 1) return { status: "duplicate", transaction: null };
  const referenceMatches = transactions.filter(tx => String(tx.provider_reference || "") === String(externalReference));
  return { status: referenceMatches.length ? "amount_mismatch" : "unmatched", transaction: null };
}

export const PAYMENT_RAILS = Object.freeze([...RAILS]);
