/**
 * Build a standards-shaped UPI collect intent for a merchant-owned VPA.
 *
 * This only launches a payment request. It is NOT evidence of payment and
 * must never be used to mark a PAYNEX transaction as paid.
 */
export function buildUpiIntent({ upiId, payeeName, amountMinor, currency = "INR", transactionId }) {
  const pa = String(upiId || "").trim();
  const pn = String(payeeName || "").trim();
  const cu = String(currency || "").toUpperCase();
  const tr = String(transactionId || "").trim();

  if (!/^[A-Za-z0-9._-]{2,128}@[A-Za-z0-9.-]{2,128}$/.test(pa)) {
    throw new Error("A valid merchant UPI ID is required");
  }
  if (!pn || pn.length > 100) throw new Error("A valid payee name is required");
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 1 || amountMinor > 100000000) {
    throw new Error("Amount must be a positive integer number of paise within the supported limit");
  }
  if (cu !== "INR") throw new Error("UPI intent currently supports INR only");
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(tr)) throw new Error("A valid transaction reference is required");

  const params = new URLSearchParams({
    pa,
    pn,
    am: (amountMinor / 100).toFixed(2),
    cu,
    tr,
    tn: "PAYNEX " + tr
  });
  return "upi://pay?" + params.toString();
}
