/**
 * Build standards-shaped UPI intents for a merchant-owned VPA.
 *
 * Two shapes, deliberately different:
 *  - buildUpiIntent (QR payload): full intent incl. tr/tn so a scanned QR
 *    carries the order reference.
 *  - buildSimpleUpiIntent ("Open UPI App" button): pa/pn/am/cu ONLY.
 *    Device evidence (2027-01-02): Paytm rejected the full intent under
 *    UPI Risk Policy ("Transaction failed, try again with a new QR")
 *    while the same order paid fine by QR scan. The tr/tn parameters are
 *    what risk engines flag on app-to-app intents for personal VPAs, so
 *    the open-app intent omits them; matching then happens by exact
 *    amount + notification, which is how auto-confirm already works.
 *
 * Neither shape is evidence of payment and neither may mark a PAYNEX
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

export function buildUpiIntent({ upiId, payeeName, amountMinor, currency = "INR", transactionId }) {
  const { pa, pn, cu, am } = validateCommon({ upiId, payeeName, amountMinor, currency });
  const tr = String(transactionId || "").trim();
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(tr)) throw new Error("A valid transaction reference is required");
  const params = new URLSearchParams({ pa, pn, am, cu, tr, tn: "PAYNEX " + tr });
  return "upi://pay?" + params.toString();
}

/** Open-UPI-App intent: pa/pn/am/cu only — no tr, no tn (Paytm risk policy). */
export function buildSimpleUpiIntent({ upiId, payeeName, amountMinor, currency = "INR" }) {
  const { pa, pn, cu, am } = validateCommon({ upiId, payeeName, amountMinor, currency });
  const params = new URLSearchParams({ pa, pn, am, cu });
  return "upi://pay?" + params.toString();
}

/**
 * Strip a full intent down to pa/pn/am/cu for the Open UPI App button.
 * Returns null when the input is not a usable upi://pay intent.
 */
export function simplifyUpiIntent(intent) {
  try {
    const url = new URL(String(intent || ""));
    if (url.protocol !== "upi:" || url.hostname !== "pay") return null;
    const params = new URLSearchParams();
    for (const key of ["pa", "pn", "am", "cu"]) {
      const value = url.searchParams.get(key);
      if (!value) return null;
      params.set(key, value);
    }
    return "upi://pay?" + params.toString();
  } catch {
    return null;
  }
}
