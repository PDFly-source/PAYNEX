/**
 * Screenshot/UTR verification + Merchant Intent Mode — shared copy and
 * pure helpers (OCR field extraction, payee matching, setup guide).
 *
 * Honesty rules baked in:
 *  - Screenshot/UTR auto-confirm is labelled exactly
 *    "Auto-confirmed • Screenshot/UTR matched" with bank_verified=false.
 *    It is NOT bank verification. A fake/edited screenshot or an
 *    invented 12-digit UTR matching exact amount + unique UTR + payee
 *    can confirm an order that was never paid. The toggle defaults ON
 *    only because the owner explicitly asked for automatic confirmation;
 *    the risk note travels with settings, checkout and the owner app.
 *  - OCR runs ON-DEVICE in the owner app (ML Kit text recognition).
 *    The checkout page does no OCR (no server OCR, no heavy client
 *    library): the payer pastes the 12-digit UTR + exact amount, or
 *    uploads the screenshot which is stored for owner-app OCR review.
 *    Extracted fields are evidence claims, never proof of payment.
 *  - Merchant Intent Mode cannot override NPCI: app-to-app intent to a
 *    personal VPA is disallowed since 1 Apr 2024 and payer apps may
 *    block it. The no-block route is a real merchant/business VPA the
 *    owner obtains free from Paytm/PhonePe/GPay Business, collected
 *    with merchant intent parameters. PAYNEX is not a PSP, charges no
 *    fee and never holds funds.
 */

export const SCREENSHOT_UTR_LABEL = "Auto-confirmed • Screenshot/UTR matched";
export const SCREENSHOT_UTR_RISK_NOTE =
  "Screenshot/UTR auto-confirm is ON: a payment confirms automatically when a " +
  "12-digit UTR matches a pending live order's exact amount, is unique, and the " +
  "payee matches. A fake or edited screenshot, or an invented UTR from anyone " +
  "with the checkout link, can confirm an order you were not paid for. " +
  "bank_verified stays false — this is not bank verification. Turn " +
  "auto_confirm_screenshot_utr_enabled off to send every screenshot/UTR to " +
  "Observed Review instead.";

export const MERCHANT_INTENT_NOTICE =
  "Merchant Intent Mode: this payment goes to the owner's verified merchant " +
  "UPI ID, so opening your UPI app is the supported route (unlike a personal " +
  "UPI ID, where NPCI does not allow app-to-app payments since 1 April 2024). " +
  "Your app or bank can still decline for its own reasons (limits, risk " +
  "checks); if it does, scan the QR code or copy the UPI ID and exact amount. " +
  "Money goes directly to the merchant account — PAYNEX never holds funds " +
  "and charges no fee.";

export const MERCHANT_INTENT_SETUP_GUIDE = [
  {
    step: 1,
    title: "Get a free merchant/business UPI account",
    detail:
      "Install Paytm Business, PhonePe Business or Google Pay for Business " +
      "(free) and register your shop/business with your mobile number. " +
      "Complete the provider's KYC (PAN/Aadhaar/bank account as asked). " +
      "PAYNEX cannot create this account for you and never asks for its password."
  },
  {
    step: 2,
    title: "Find your merchant VPA, MCC and orgid",
    detail:
      "In the business app, open your QR / UPI ID section. The merchant VPA " +
      "looks like yourshop@paytm, yourshop@ybl or similar. The MCC is the " +
      "4-digit merchant category code and orgid is the PSP organisation id — " +
      "both are inside your merchant QR code. If the app does not show them, " +
      "ask the provider's support for your MCC and orgid, or scan your own " +
      "merchant QR with any QR reader and read mc= and orgid= from the text."
  },
  {
    step: 3,
    title: "Enter them in PAYNEX and attest",
    detail:
      "Paste merchant VPA, merchant/business name (exactly as registered), " +
      "MCC and orgid here, tick that this is your verified business account, " +
      "then enable Merchant Intent Mode. PAYNEX cannot verify the VPA with " +
      "NPCI — your attestation is what is recorded."
  },
  {
    step: 4,
    title: "Test the intent with ₹1",
    detail:
      "Tap Test intent, pay ₹1 from a different UPI account/app, and check " +
      "the money lands in your merchant account. Mark the test result here. " +
      "Do not pay yourself from the same account — self-payments are blocked " +
      "by UPI apps and prove nothing."
  },
  {
    step: 5,
    title: "Collect",
    detail:
      "With Merchant Intent Mode ON, checkout and Collect use the merchant " +
      "VPA with merchant intent parameters (pa/pn/mc/tr/tn/am/cu/mode/orgid), " +
      "so Open UPI App becomes the primary route and QR is the fallback. " +
      "Turn it OFF any time to return to personal QR-first collection. " +
      "Your provider's own terms/fees, if any, are between you and the " +
      "provider; PAYNEX charges no PSP fee."
  }
];

const UTR_12_RE = /^\d{12}$/;
const VPA_RE = /[A-Za-z0-9][A-Za-z0-9._-]{1,63}@[A-Za-z][A-Za-z0-9.-]{1,63}/g;

/** Normalise a pasted UTR: strip spaces/hyphens, uppercase. */
export function normalizeUtr(raw) {
  return String(raw ?? "").replace(/[\s-]/g, "").toUpperCase().slice(0, 30);
}
export function isValidUtr12(raw) {
  return UTR_12_RE.test(normalizeUtr(raw));
}
export function maskUtr12(raw) {
  const clean = normalizeUtr(raw);
  return clean.length <= 4 ? "****" : "*".repeat(clean.length - 4) + clean.slice(-4);
}

function amountToMinor(text) {
  const value = parseFloat(String(text).replace(/,/g, ""));
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.round(value * 100);
}

/**
 * Extract payment fields from OCR text (owner-app ML Kit output, or
 * text a client supplies). Pure and conservative: returns nulls rather
 * than guessing. Never throws.
 * -> { utr, amount_minor, payee_vpa, payee_name, paid_at, success, failed }
 * paid_at is an ISO string only when a full date+time is readable;
 * otherwise null (a time-only screenshot never blocks a match).
 */
export function extractOcrFields(rawText) {
  const text = String(rawText ?? "").slice(0, 20000);
  const flat = text.replace(/\s+/g, " ");
  const out = {
    utr: null, amount_minor: null, payee_vpa: null, payee_name: null,
    paid_at: null, success: false, failed: false
  };
  if (!flat.trim()) return out;

  out.failed = /\b(payment failed|transaction failed|declined|unsuccessful|payment unsuccessful)\b/i.test(flat);
  out.success = /\b(payment successful|paid successfully|transaction successful|payment completed|successfully paid|payment done)\b/i.test(flat);

  // UTR: labelled first (UTR / UPI Ref / Reference No / Transaction ID),
  // then a standalone 12-digit run that is not part of a longer number
  // and does not look like a date-prefixed phone entry.
  const labelled = flat.match(
    /(?:UTR|UPI\s*(?:Ref(?:erence)?|Txn|Transaction)(?:\s*(?:No|ID|Id))?|Reference\s*(?:No|ID)?|Transaction\s*ID)\s*[:#-]?\s*(\d[\d\s-]{10,16}\d)/i);
  if (labelled) {
    const candidate = normalizeUtr(labelled[1]);
    if (UTR_12_RE.test(candidate)) out.utr = candidate;
  }
  if (!out.utr) {
    const runs = flat.match(/(?<!\d)\d{12}(?!\d)/g) || [];
    // A 12-digit run starting with a plausible year+month is more likely
    // a timestamp fragment; prefer the first run that is not.
    out.utr = runs.find((r) => !/^(19|20)\d{2}(0[1-9]|1[0-2])/.test(r)) || runs[0] || null;
  }

  // Amount: currency-marked amounts; prefer one near Paid/Amount, else
  // the first. Bare numbers (UTR, phone, date) are never amounts.
  const amounts = [];
  const amountRe = /(?:₹|Rs\.?|INR)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/gi;
  let m;
  while ((m = amountRe.exec(flat)) !== null) {
    const minor = amountToMinor(m[1]);
    if (minor) amounts.push({ minor, index: m.index });
  }
  if (amounts.length) {
    const paidIdx = flat.search(/\b(paid|amount|total)\b/i);
    const near = paidIdx >= 0
      ? amounts.find((a) => a.index >= paidIdx) || amounts[0]
      : amounts[0];
    out.amount_minor = near.minor;
  }

  // Payee VPA: prefer the VPA after "to", else first VPA that is not
  // an email-looking support address.
  const vpas = [...flat.matchAll(VPA_RE)].map((x) => x[0])
    .filter((v) => !/\.(com|in|org|net)$/i.test(v.split("@")[1] || ""));
  if (vpas.length) {
    const toMatch = flat.match(/\b(?:paid to|to|payee)\s*:?\s*([A-Za-z0-9][A-Za-z0-9._-]{1,63}@[A-Za-z][A-Za-z0-9.-]{1,63})/i);
    out.payee_vpa = (toMatch ? toMatch[1] : vpas[0]).toLowerCase();
  }

  // Payee name: "Paid to NAME" / "To: NAME" line, stopping at VPA,
  // amount, UTR labels or sentence end. Kept short and name-like.
  const nameMatch = text.match(
    /(?:paid to|payee|to)\s*:?\s+([A-Za-z][A-Za-z .&'-]{1,48}?)(?=\s*(?:\n|@|₹|Rs\.?|UTR|UPI|Ref|on\s+\d|at\s+\d|$))/i);
  if (nameMatch) {
    const name = nameMatch[1].replace(/\s+/g, " ").trim()
      .replace(/\b(successful|successfully|payment|paid)$/i, "").trim();
    if (name.length >= 2 && !/^(your|the|a|an)$/i.test(name)) out.payee_name = name;
  }

  // Paid-at: full date + time only (dd MMM yyyy / dd/mm/yyyy + hh:mm).
  const dt = flat.match(
    /(\d{1,2})[\s/-](Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*[\s/-](\d{4})(?:\s*(?:at|,)?\s*(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?)?/i) ||
    flat.match(
      /(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s*(?:at|,)?\s*(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?)?/);
  if (dt) {
    const months = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
    let day, month, year;
    if (/^[A-Za-z]{3}/.test(dt[2])) {
      day = Number(dt[1]); month = months[dt[2].slice(0, 3).toLowerCase()]; year = Number(dt[3]);
    } else {
      day = Number(dt[1]); month = Number(dt[2]) - 1; year = Number(dt[3]);
    }
    let hour = dt[4] ? Number(dt[4]) : 0;
    const minute = dt[5] ? Number(dt[5]) : 0;
    const second = dt[6] ? Number(dt[6]) : 0;
    const ampm = (dt[7] || "").toLowerCase();
    if (ampm === "pm" && hour < 12) hour += 12;
    if (ampm === "am" && hour === 12) hour = 0;
    if (month >= 0 && month <= 11 && day >= 1 && day <= 31 && hour <= 23 && minute <= 59) {
      // Screenshot times are IST wall-clock; convert to UTC ISO.
      const utcMs = Date.UTC(year, month, day, hour, minute, second) - (5 * 60 + 30) * 60000;
      out.paid_at = new Date(utcMs).toISOString();
    }
  }
  return out;
}

function normalizeName(name) {
  return String(name ?? "").toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Payee match between an order and extracted/claimed payee evidence.
 * Returns true (match), false (present but different) or null (no
 * payee evidence supplied). VPA equality wins; otherwise name token
 * containment (registered names and screenshot names differ in case,
 * initials and suffixes, so exact string equality would false-review
 * real payments — while a completely different name still fails).
 */
export function payeeMatches(order, { payeeVpa = null, payeeName = null } = {}) {
  const orderVpa = String(order?.upi_id || "").trim().toLowerCase();
  const claimedVpa = String(payeeVpa || "").trim().toLowerCase();
  if (claimedVpa && orderVpa) return claimedVpa === orderVpa;
  const orderName = normalizeName(order?.payee_name);
  const claimedName = normalizeName(payeeName);
  if (claimedName && orderName) {
    if (claimedName === orderName) return true;
    const a = new Set(orderName.split(" ").filter((t) => t.length > 1));
    const b = new Set(claimedName.split(" ").filter((t) => t.length > 1));
    if (!a.size || !b.size) return claimedName === orderName;
    const [small, big] = a.size <= b.size ? [a, b] : [b, a];
    return [...small].every((t) => big.has(t));
  }
  if (claimedVpa || claimedName) return false;
  return null;
}

/** Merchant config completeness for enabling Merchant Intent Mode. */
export function merchantConfigStatus(settings) {
  const m = settings?.merchant_intent || {};
  const missing = [];
  if (!m.vpa) missing.push("merchant_vpa");
  if (!m.name) missing.push("merchant_name");
  if (!m.mcc) missing.push("merchant_mcc");
  return {
    enabled: Boolean(m.enabled),
    configured: missing.length === 0,
    missing,
    orgid_present: Boolean(m.orgid),
    verified_attested: Boolean(m.verified_at),
    last_test_status: m.last_test_status || null,
    last_test_at: m.last_test_at || null
  };
}
