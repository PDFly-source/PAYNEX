/**
 * Build standards-shaped UPI intents for a merchant-owned VPA.
 *
 * Shapes, deliberately different:
 *  - buildUpiIntent (QR payload): full intent incl. tr/tn so a scanned QR
 *    carries the order reference. Device-proven: QR screenshot scan paid
 *    and auto-confirmed (₹1, 2027-01-02).
 *  - "Open UPI App" variants (app-to-app intent): NO tr/tn. Device
 *    evidence: Paytm rejected the full intent under UPI Risk Policy
 *    ("try again with a new QR") and FamX declined the simple intent
 *    ("security: sending money from FamX account not permitted") while
 *    the same order paid fine by QR scan. Those declines are the payer
 *    app/bank's own security, wallet-account and self-payment rules —
 *    PAYNEX cannot override them and no intent format is guaranteed.
 *    Evidence points at pn as a risk trigger (Paytm risk policy and
 *    the FamX decline both happened with pn present; QR scan paid),
 *    so what PAYNEX can do is offer the no-pn intent first, then the
 *    other variants, plus an instant QR / copy-UPI-ID fallback when
 *    the payer returns unpaid.
 *
 * Variant ladder (best first):
 *  1. no_name   — pa/am/cu (FIRST, recommended default). Drops pn so
 *     the payer app resolves the registered name from the VPA itself;
 *     a pn that differs from the bank-registered name is a known
 *     risk-engine trigger.
 *  2. universal — pa/pn/am/cu, am always 2-decimal ("1.00"), pa
 *     percent-encoded (%40), pn percent-encoded with %20 (never "+",
 *     which some UPI parsers show literally in the payee name).
 *  3. minimal   — pa/am only, the smallest intent every UPI app parses.
 * Matching never depends on tr/tn: auto-confirm is exact amount +
 * trusted credit notification, which is how it already works.
 *
 * No shape is evidence of payment and none may mark a PAYNEX
 * transaction as paid.
 */
function validateCommon({ upiId, payeeName, amountMinor, currency = "INR" }) {
  const pa = String(upiId || "").trim();
  const pn = String(payeeName || "").trim();
  const cu = String(currency || "").toUpperCase();
  if (!/^[A-Za-z0-9._-]{2,128}@[A-Za-z0-9.-]{2,128}$/.test(pa)) {
    throw new Error("A valid merchant UPI ID is required");
  }
  if (!pn || pn.length > 100) throw new Error("A valid payee name is required");
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 1 || amountMinor > 100000000) {
    throw new Error("Amount must be a positive integer number of paise within the supported limit");
  }
  if (cu !== "INR") throw new Error("UPI intent currently supports INR only");
  return { pa, pn, cu, am: (amountMinor / 100).toFixed(2) };
}

/** URLSearchParams encodes space as "+"; UPI apps expect %20. Literal "+"
 *  in a value is encoded %2B by URLSearchParams, so this replace is safe. */
function encodeParams(params) {
  return "upi://pay?" + params.toString().replace(/\+/g, "%20");
}

export function buildUpiIntent({ upiId, payeeName, amountMinor, currency = "INR", transactionId }) {
  const { pa, pn, cu, am } = validateCommon({ upiId, payeeName, amountMinor, currency });
  const tr = String(transactionId || "").trim();
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(tr)) throw new Error("A valid transaction reference is required");
  const params = new URLSearchParams({ pa, pn, am, cu, tr, tn: "PAYNEX " + tr });
  return encodeParams(params);
}

export const UPI_OPEN_VARIANT_IDS = ["no_name", "universal", "minimal"];

const UPI_VARIANT_META = {
  no_name: ["Without payee name", "Recommended — your app shows the name registered to the UPI ID"],
  universal: ["With payee name", "Standard payment request including the payee name"],
  minimal: ["Simplest request", "Only UPI ID and exact amount"]
};

/** One Open-UPI-App variant intent. Never carries tr/tn. */
export function buildUpiOpenVariant({ upiId, payeeName, amountMinor, currency = "INR", variant = "no_name" }) {
  const { pa, pn, cu, am } = validateCommon({ upiId, payeeName, amountMinor, currency });
  const params = new URLSearchParams();
  params.set("pa", pa);
  if (variant === "universal") params.set("pn", pn);
  params.set("am", am);
  if (variant !== "minimal") params.set("cu", cu);
  if (!UPI_OPEN_VARIANT_IDS.includes(variant)) {
    throw new Error("Unknown UPI open variant: " + variant);
  }
  return encodeParams(params);
}

/**
 * Ordered Open-UPI-App variants for chooser/fallback UI.
 * Returns [{ id, label, hint, intent }] best-first.
 */
export function buildUpiOpenVariants({ upiId, payeeName, amountMinor, currency = "INR" }) {
  const meta = UPI_VARIANT_META;
  return UPI_OPEN_VARIANT_IDS.map((id) => ({
    id,
    label: meta[id][0],
    hint: meta[id][1],
    intent: buildUpiOpenVariant({ upiId, payeeName, amountMinor, currency, variant: id })
  }));
}

/** Default Open-UPI-App intent (no_name variant): pa/am/cu only — no tr, no tn. */
export function buildSimpleUpiIntent({ upiId, payeeName, amountMinor, currency = "INR" }) {
  return buildUpiOpenVariant({ upiId, payeeName, amountMinor, currency, variant: UPI_OPEN_VARIANT_IDS[0] });
}

/**
 * Strip a full intent down to an Open-UPI-App variant.
 * variant: "no_name" (pa/am/cu, default) | "universal" (pa/pn/am/cu) |
 * "minimal" (pa/am). Returns null when the input is not a usable
 * upi://pay intent. Amount is re-normalised to 2 decimals.
 */
export function simplifyUpiIntent(intent, variant = "no_name") {
  try {
    if (!UPI_OPEN_VARIANT_IDS.includes(variant)) return null;
    const url = new URL(String(intent || ""));
    if (url.protocol !== "upi:" || url.hostname !== "pay") return null;
    const pa = url.searchParams.get("pa");
    const pn = url.searchParams.get("pn");
    const amRaw = url.searchParams.get("am");
    const cu = url.searchParams.get("cu") || "INR";
    if (!pa || !amRaw || (variant === "universal" && !pn)) return null;
    const am = Number(amRaw);
    if (!Number.isFinite(am) || am <= 0) return null;
    const params = new URLSearchParams();
    params.set("pa", pa);
    if (variant === "universal") params.set("pn", pn);
    params.set("am", am.toFixed(2));
    if (variant !== "minimal") params.set("cu", cu.toUpperCase());
    return encodeParams(params);
  } catch {
    return null;
  }
}

/** All Open-UPI-App variants derived from a full QR intent (or null). */
export function upiOpenVariantsFromIntent(intent) {
  const meta = UPI_VARIANT_META;
  const variants = UPI_OPEN_VARIANT_IDS.map((id) => ({
    id,
    label: meta[id][0],
    hint: meta[id][1],
    intent: simplifyUpiIntent(intent, id)
  }));
  return variants.every((v) => v.intent) ? variants : null;
}
