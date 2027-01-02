/**
 * Build standards-shaped UPI intents for a merchant-owned VPA.
 *
 * NPCI rule (research finding, 2027-01-02): P2P intent transactions
 * to a personal VPA have been disallowed since 1 Apr 2024, so an
 * app-to-app intent can be blocked by any payer app (Paytm does so
 * under its UPI Risk Policy) and can never be guaranteed. QR scan is
 * the device-proven primary path; intent is secondary only.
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
 *  1. no_name   — pa/am/cu (first variant). Drops pn so
 *     the payer app resolves the registered name from the VPA itself;
 *     a pn that differs from the bank-registered name is a known
 *     risk-engine trigger.
 *  2. universal — pa/pn/am/cu, am always 2-decimal ("1.00"), pa
 *     emitted verbatim with a literal "@" (never %40: naive payer-app
 *     parsers that split on "@" fail on the encoded form), pn
 *     percent-encoded with %20 (never "+", which some UPI parsers
 *     show literally in the payee name).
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

/**
 * Encode ordered [key, value] pairs. Values are percent-encoded with
 * %20 for space (never "+"), EXCEPT pa: the VPA is emitted verbatim
 * with a literal "@" because naive payer-app parsers split pa on "@"
 * and fail on %40. pa is regex-validated before this point, so the
 * verbatim form contains no characters that need encoding.
 */
function encodeParams(pairs) {
  const qs = pairs.map(([key, value]) => {
    const encoded = encodeURIComponent(String(value));
    return key + "=" + (key === "pa" ? encoded.replace(/%40/g, "@") : encoded);
  }).join("&");
  return "upi://pay?" + qs;
}

/** Indian mobile number embedded in a VPA local part, else null. */
export function mobileFromUpiId(upiId) {
  const local = String(upiId || "").trim().split("@")[0] || "";
  return /^[6-9]\d{9}$/.test(local) ? local : null;
}

export function buildUpiIntent({ upiId, payeeName, amountMinor, currency = "INR", transactionId }) {
  const { pa, pn, cu, am } = validateCommon({ upiId, payeeName, amountMinor, currency });
  const tr = String(transactionId || "").trim();
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(tr)) throw new Error("A valid transaction reference is required");
  return encodeParams([["pa", pa], ["pn", pn], ["am", am], ["cu", cu], ["tr", tr], ["tn", "PAYNEX " + tr]]);
}

export const UPI_OPEN_VARIANT_IDS = ["no_name", "universal", "minimal"];

const UPI_VARIANT_META = {
  no_name: ["Without payee name", "May be blocked by your app — it shows the name registered to the UPI ID"],
  universal: ["With payee name", "Standard payment request including the payee name"],
  minimal: ["Simplest request", "Only UPI ID and exact amount"]
};

/** One Open-UPI-App variant intent. Never carries tr/tn. */
export function buildUpiOpenVariant({ upiId, payeeName, amountMinor, currency = "INR", variant = "no_name" }) {
  const { pa, pn, cu, am } = validateCommon({ upiId, payeeName, amountMinor, currency });
  if (!UPI_OPEN_VARIANT_IDS.includes(variant)) {
    throw new Error("Unknown UPI open variant: " + variant);
  }
  const pairs = [["pa", pa]];
  if (variant === "universal") pairs.push(["pn", pn]);
  pairs.push(["am", am]);
  if (variant !== "minimal") pairs.push(["cu", cu]);
  return encodeParams(pairs);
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
  // Merchant intents are already the supported app-to-app shape; never
  // strip mc/tr/mode/orgid off them.
  if (isMerchantUpiIntent(intent)) return String(intent);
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
    // URL parsing above accepts both pa forms (verbatim "@" and the
    // legacy %40); output is always verbatim "@".
    const pairs = [["pa", pa]];
    if (variant === "universal") pairs.push(["pn", pn]);
    pairs.push(["am", am.toFixed(2)]);
    if (variant !== "minimal") pairs.push(["cu", cu.toUpperCase()]);
    return encodeParams(pairs);
  } catch {
    return null;
  }
}

/** All Open-UPI-App variants derived from a full QR intent (or null). */
export function upiOpenVariantsFromIntent(intent) {
  // A merchant intent (mc present) must never be stripped down to a
  // personal variant — that would re-create the NPCI-blocked P2P shape.
  if (isMerchantUpiIntent(intent)) {
    return [{
      id: "merchant",
      label: "Merchant payment request",
      hint: "Verified merchant UPI ID — app-to-app payment is the supported route",
      intent: String(intent)
    }];
  }
  const meta = UPI_VARIANT_META;
  const variants = UPI_OPEN_VARIANT_IDS.map((id) => ({
    id,
    label: meta[id][0],
    hint: meta[id][1],
    intent: simplifyUpiIntent(intent, id)
  }));
  return variants.every((v) => v.intent) ? variants : null;
}

// ------------------------------------------------------- Merchant Intent
/**
 * Merchant Intent Mode (2027-01-02): the real no-block route.
 *
 * NPCI disallows app-to-app (intent) P2P payments to a PERSONAL VPA
 * (since 1 Apr 2024); no intent format, header or trick in PAYNEX can
 * override that — payer apps/banks enforce it. A verified
 * merchant/business VPA (free Paytm/PhonePe/GPay Business account the
 * owner obtains themselves; PAYNEX is not a PSP and charges no fee) is
 * collected with the NPCI merchant intent shape:
 *   upi://pay?pa=<merchant VPA>&pn=<merchant name>&mc=<4-digit MCC>
 *     &tr=<order reference>&tn=<note>&am=<amount>&cu=INR&mode=02
 *     [&orgid=<PSP org id>]
 * mode=02 marks an intent (app-to-app) transaction in the NPCI UPI
 * linking spec. The same string is used as the QR payload, so QR scan
 * and Open-UPI-App collect to the same merchant account with the same
 * reference. Even a merchant intent can still be declined by the payer
 * app/bank for its own reasons (limits, risk, self-payment); PAYNEX
 * cannot guarantee acceptance and never claims it can.
 */
export const MCC_RE = /^\d{4}$/;
export const ORGID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/;

export function buildMerchantUpiIntent({
  upiId, payeeName, amountMinor, currency = "INR", transactionId,
  note = null, mcc, orgid = null
}) {
  const { pa, pn, cu, am } = validateCommon({ upiId, payeeName, amountMinor, currency });
  const tr = String(transactionId || "").trim();
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(tr)) throw new Error("A valid transaction reference is required");
  const mc = String(mcc || "").trim();
  if (!MCC_RE.test(mc)) throw new Error("A valid 4-digit merchant category code (MCC) is required");
  const org = orgid === null || orgid === undefined || String(orgid).trim() === ""
    ? null : String(orgid).trim();
  if (org !== null && !ORGID_RE.test(org)) throw new Error("Invalid merchant orgid");
  const tn = String(note || "").trim().slice(0, 80) || ("PAYNEX " + tr);
  const pairs = [
    ["pa", pa], ["pn", pn], ["mc", mc], ["tr", tr], ["tn", tn],
    ["am", am], ["cu", cu], ["mode", "02"]
  ];
  if (org) pairs.push(["orgid", org]);
  return encodeParams(pairs);
}

/** True when the intent carries merchant parameters (mc). */
export function isMerchantUpiIntent(intent) {
  try {
    const url = new URL(String(intent || ""));
    return url.protocol === "upi:" && url.hostname === "pay" &&
      MCC_RE.test(url.searchParams.get("mc") || "");
  } catch {
    return false;
  }
}

/**
 * Intent for an order snapshot: merchant shape when the order was
 * created in Merchant Intent Mode, personal QR shape otherwise.
 * Toggling the mode never rewrites an issued order.
 */
export function buildIntentForOrder({
  upiId, payeeName, amountMinor, currency = "INR", reference, note = null,
  collectionMode = "personal_qr", mcc = null, orgid = null
}) {
  if (collectionMode === "merchant_intent") {
    return buildMerchantUpiIntent({
      upiId, payeeName, amountMinor, currency, transactionId: reference,
      note, mcc, orgid
    });
  }
  return buildUpiIntent({
    upiId, payeeName, amountMinor, currency, transactionId: reference
  });
}
