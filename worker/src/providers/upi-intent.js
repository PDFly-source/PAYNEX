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
 * Merchant Intent Mode: the real no-block route.
 *
 * NPCI disallows app-to-app (intent) P2P payments to a PERSONAL VPA
 * (since 1 Apr 2024); no intent format, header or trick in PAYNEX can
 * override that — payer apps/banks enforce it. A merchant/business VPA
 * is issued by a PSP/acquiring bank (free Paytm/PhonePe/GPay/BharatPe
 * Business account the owner obtains themselves; PAYNEX is not a PSP
 * and charges no fee) together with its MCC. It is collected with:
 *   upi://pay?pa=<merchant VPA>&pn=<merchant name>&mc=<4-digit MCC>
 *     &tr=<order reference>&tn=<note>&am=<amount>&cu=INR&mode=04
 *     [&orgid=<PSP org id>][&sign=<provider signature>]
 * NPCI mode values: 01 = QR, 02 = secure QR, 04 = intent,
 * 05 = secure intent. (mode=02 on an app-to-app intent was a bug: it
 * declares a secure QR.) QR payload and Open-UPI-App intent therefore
 * differ ONLY in mode; both collect to the same merchant account with
 * the same reference.
 *
 * orgid/sign are OPTIONAL and are only ever copied from what the
 * owner's PSP/acquiring bank/gateway issued (merchant QR import or
 * owner entry). PAYNEX never invents, derives or guesses them: a
 * signed (secure) intent's sign is computed by the bank/gateway over
 * that transaction's parameters, so a sign copied from a static QR may
 * not validate for a different amount/reference — the owner is warned
 * wherever the field is entered, and unsigned mode=04 is the default.
 * Even a merchant intent can still be declined by the payer app/bank
 * for its own reasons (limits, risk, self-payment); PAYNEX cannot
 * guarantee acceptance and never claims it can.
 */
export const MCC_RE = /^\d{4}$/;
export const ORGID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/;
export const SIGN_RE = /^[A-Za-z0-9+/=_-]{8,1024}$/;
export const UPI_MODE_LABELS = {
  "01": "QR", "02": "Secure QR", "04": "Intent", "05": "Secure intent"
};

/** NPCI mode for a merchant payload: QR 01/02, intent 04/05 (secure iff sign). */
export function merchantUpiMode({ channel = "intent", sign = null } = {}) {
  const secure = Boolean(sign && String(sign).trim());
  if (channel === "qr") return secure ? "02" : "01";
  if (channel === "intent") return secure ? "05" : "04";
  throw new Error("Merchant UPI channel must be intent or qr");
}

export function buildMerchantUpiIntent({
  upiId, payeeName, amountMinor, currency = "INR", transactionId,
  note = null, mcc, orgid = null, sign = null, channel = "intent"
}) {
  const { pa, pn, cu, am } = validateCommon({ upiId, payeeName, amountMinor, currency });
  const tr = String(transactionId || "").trim();
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(tr)) throw new Error("A valid transaction reference is required");
  const mc = String(mcc || "").trim();
  if (!MCC_RE.test(mc)) throw new Error("A valid 4-digit merchant category code (MCC) is required");
  const org = orgid === null || orgid === undefined || String(orgid).trim() === ""
    ? null : String(orgid).trim();
  if (org !== null && !ORGID_RE.test(org)) throw new Error("Invalid merchant orgid");
  // Provider-issued only; never generated here.
  const signature = sign === null || sign === undefined || String(sign).trim() === ""
    ? null : String(sign).trim();
  if (signature !== null && !SIGN_RE.test(signature)) {
    throw new Error("Invalid merchant sign (paste it exactly as your provider issued it, or leave it blank)");
  }
  const tn = String(note || "").trim().slice(0, 80) || ("PAYNEX " + tr);
  const pairs = [
    ["pa", pa], ["pn", pn], ["mc", mc], ["tr", tr], ["tn", tn],
    ["am", am], ["cu", cu], ["mode", merchantUpiMode({ channel, sign: signature })]
  ];
  if (org) pairs.push(["orgid", org]);
  if (signature) pairs.push(["sign", signature]);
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

const PROVIDER_SUFFIX_HINTS = [
  [/paytm$/i, "paytm"], [/(^|\.)(ybl|ibl|axl)$/i, "phonepe"],
  [/^ok[a-z]+$/i, "gpay"], [/bharatpe/i, "bharatpe"]
];

/**
 * Parse + verify a merchant QR payload (decoded on-device by ML Kit
 * barcode scanning, or pasted). Pure; never throws. Returns the
 * fields to auto-fill setup plus explicit warnings — auto-fill is NOT
 * verification: PAYNEX cannot confirm with NPCI/the PSP that the VPA
 * is a live merchant account, so the owner still attests and runs the
 * Rs1 test matrix. A payload without mc is a personal QR and cannot
 * enable Merchant Intent Mode.
 */
export function parseMerchantQrPayload(payload) {
  const raw = String(payload || "").trim().slice(0, 4096);
  const out = {
    ok: false, is_merchant_qr: false, can_autofill: false,
    vpa: null, name: null, mcc: null, orgid: null, sign: null,
    sign_present: false, mode: null, mode_label: null,
    amount_minor: null, reference: null, provider_hint: null,
    missing: [], warnings: []
  };
  let params;
  try {
    const url = new URL(raw);
    if (url.protocol !== "upi:" || url.hostname !== "pay") {
      out.warnings.push("Not a upi://pay QR payload.");
      return out;
    }
    params = url.searchParams;
  } catch {
    out.warnings.push("Could not read this QR text as a UPI payment QR.");
    return out;
  }
  const get = (k) => { const v = params.get(k); return v && v.trim() ? v.trim() : null; };
  out.vpa = get("pa")?.toLowerCase() || null;
  out.name = get("pn");
  out.mcc = get("mc");
  out.orgid = get("orgid");
  out.sign = get("sign");
  out.sign_present = Boolean(out.sign);
  out.mode = get("mode");
  out.mode_label = out.mode ? (UPI_MODE_LABELS[out.mode] || "Unknown mode") : null;
  out.reference = get("tr");
  const am = Number(get("am"));
  out.amount_minor = Number.isFinite(am) && am > 0 ? Math.round(am * 100) : null;
  if (out.vpa) {
    const suffix = out.vpa.split("@")[1] || "";
    out.provider_hint = PROVIDER_SUFFIX_HINTS.find(([re]) => re.test(suffix))?.[1] || null;
  }
  if (!out.vpa || !/^[A-Za-z0-9._-]{2,128}@[A-Za-z0-9.-]{2,128}$/.test(out.vpa)) {
    out.missing.push("merchant_vpa"); out.warnings.push("QR has no valid pa= merchant VPA.");
  }
  if (!out.name) { out.missing.push("merchant_name"); out.warnings.push("QR has no pn= merchant name — type the registered name exactly."); }
  if (!out.mcc || !MCC_RE.test(out.mcc)) {
    out.missing.push("merchant_mcc");
    out.warnings.push("QR has no valid mc= 4-digit MCC. This looks like a PERSONAL QR: " +
      "app-to-app intent to a personal VPA is disallowed by NPCI (since 1 Apr 2024) " +
      "and cannot enable Merchant Intent Mode. Import your business/merchant QR instead.");
  }
  if (out.orgid && !ORGID_RE.test(out.orgid)) {
    out.warnings.push("orgid= in this QR is not a recognised shape — it was not auto-filled.");
    out.orgid = null;
  }
  if (out.sign && !SIGN_RE.test(out.sign)) {
    out.warnings.push("sign= in this QR is not a recognised shape — it was not auto-filled.");
    out.sign = null; out.sign_present = false;
  }
  if (out.sign_present) {
    out.warnings.push("This QR is signed (secure). A provider signature is computed over " +
      "that QR's parameters and may not validate for PAYNEX orders with a different " +
      "amount/reference. Leave sign blank unless your provider confirms it is reusable " +
      "for link/intent payments; unsigned merchant intent is mode=04.");
  }
  if (!out.orgid) out.warnings.push("No orgid= in this QR (optional — only add one your provider issued).");
  if (out.mode && !UPI_MODE_LABELS[out.mode]) {
    out.warnings.push("Unknown mode=" + out.mode + " in this QR.");
  }
  out.is_merchant_qr = Boolean(out.vpa && out.mcc && MCC_RE.test(out.mcc));
  out.can_autofill = out.is_merchant_qr;
  out.ok = out.can_autofill && Boolean(out.name);
  return out;
}

/**
 * Intent for an order snapshot: merchant shape when the order was
 * created in Merchant Intent Mode, personal QR shape otherwise.
 * channel "qr" -> mode 01/02 payload; "intent" -> mode 04/05.
 * Toggling the mode never rewrites an issued order.
 */
export function buildIntentForOrder({
  upiId, payeeName, amountMinor, currency = "INR", reference, note = null,
  collectionMode = "personal_qr", mcc = null, orgid = null, sign = null,
  channel = "intent"
}) {
  if (collectionMode === "merchant_intent") {
    return buildMerchantUpiIntent({
      upiId, payeeName, amountMinor, currency, transactionId: reference,
      note, mcc, orgid, sign, channel
    });
  }
  return buildUpiIntent({
    upiId, payeeName, amountMinor, currency, transactionId: reference
  });
}
