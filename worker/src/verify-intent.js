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
export const NOTIFICATION_LABEL = "Auto-confirmed Notification matched";
/** Owner priority (2027-01-02, after UTR-paste device proof):
 * 1 notification instant, 2 UTR only if notification fails,
 * 3 screenshot OCR only if UTR has a problem. Any ONE confirms,
 * exactly once; later proofs of the same payment are idempotent. */
export const VERIFICATION_PRIORITY = [
  { rank: 1, kind: "notification", label: "1. Notification (instant)",
    detail: "Trusted UPI/bank credit notification auto-confirms first — no UTR needed, no waiting." },
  { rank: 2, kind: "utr", label: "2. UTR ID (only if notification fails)",
    detail: "Paste the 12-digit UTR + exact amount only when the notification did not confirm." },
  { rank: 3, kind: "screenshot", label: "3. Screenshot (only if UTR has a problem)",
    detail: "Upload the payment screenshot last; OCR must read UTR + exact amount + payee + success." }
];
export const VERIFICATION_PRIORITY_NOTE =
  "Verification priority: 1) Notification first — instant auto-confirm, no waiting for UTR. " +
  "2) UTR ID second — only if the notification fails. 3) Screenshot third — only if the UTR " +
  "has a problem; OCR reads the UTR/amount/payee. Any one proof confirms exactly once; " +
  "the same payment arriving again by another proof never double-confirms, double-ledgers " +
  "or double-webhooks. Bank verified: No.";
export const VERIFICATION_WAITING_COPY =
  "Waiting for payment confirmation — 1) notification first (instant), " +
  "2) UTR ID if the notification fails, 3) screenshot if the UTR has a problem.";
export const SCREENSHOT_UTR_RISK_NOTE =
  "Priority: notification first (instant), UTR second only if notification fails, " +
  "screenshot third only if UTR has a problem. Screenshot/UTR auto-confirm is ON: a " +
  "payment confirms automatically when a unique 12-digit UTR matches a pending live " +
  "order's exact amount (and, for screenshots, OCR payee + success). A fake or edited " +
  "screenshot, or an invented UTR from anyone with the checkout link, can confirm an " +
  "order you were not paid for — duplicate UTR/screenshot, replay, amount/payee/time " +
  "mismatch and repeated attempts are blocked, rate-limited and sent to suspicious " +
  "review with an audit log. bank_verified stays false — this is not bank verification. " +
  "Turn auto_confirm_screenshot_utr_enabled off to send every UTR/screenshot to " +
  "Observed Review instead.";

export const MERCHANT_INTENT_NOTICE =
  "Merchant Intent Mode: this payment goes to the owner's verified merchant " +
  "UPI ID, so opening your UPI app is the supported route (unlike a personal " +
  "UPI ID, where NPCI does not allow app-to-app payments since 1 April 2024). " +
  "Your app or bank can still decline for its own reasons (limits, risk " +
  "checks); if it does, scan the QR code or copy the UPI ID and exact amount. " +
  "Money goes directly to the merchant account — PAYNEX never holds funds " +
  "and charges no fee.";

export const PROVIDER_LINK_PAYMENT_QUESTION =
  "Ask your provider (Paytm/PhonePe/Google Pay/BharatPe Business support) exactly: " +
  "\"Is my merchant VPA enabled for UPI intent / link payments (app-to-app, mode=04) " +
  "from my own website/app, not only QR scan? What are my MCC and orgid? Do I need a " +
  "signed intent (mode=05) with orgid/sign issued by you for each transaction, and how " +
  "do I get that signature? Are there per-transaction or monthly charges for intent/link " +
  "payments on my account?\" Keep their written reply. PAYNEX cannot issue orgid/sign " +
  "and never invents them.";

export const MERCHANT_INTENT_SETUP_GUIDE = [
  {
    step: 1,
    title: "Get a free merchant/business UPI account",
    detail:
      "Install Paytm Business, PhonePe Business, Google Pay for Business or BharatPe " +
      "(free) and register your shop/business with your mobile number. Complete the " +
      "provider's KYC (PAN/Aadhaar/bank account as asked). A merchant VPA + MCC are " +
      "issued by the provider (PSP/acquiring bank) — PAYNEX cannot create them, is not " +
      "a PSP, and never asks for your provider password. Provider terms/fees, if any, " +
      "are between you and the provider; confirm them before collecting."
  },
  {
    step: 2,
    title: "Import your merchant QR (easiest)",
    detail:
      "In PAYNEX Merchant Intent Mode, tap Scan/Upload merchant QR and pick a photo/" +
      "screenshot of your business QR (decoded on-device with ML Kit barcode scanning), " +
      "or paste the QR text. PAYNEX reads pa (merchant VPA), pn (name), mc (4-digit MCC) " +
      "and orgid if present, verifies the field shapes and auto-fills setup. A QR without " +
      "mc is a personal QR and is rejected for this mode. Auto-fill is not verification: " +
      "check every field against your business app, then attest."
  },
  {
    step: 3,
    title: "Or type VPA, MCC, orgid (sign only if provider-issued)",
    detail:
      "Merchant VPA looks like yourshop@paytm / yourshop@ybl. orgid and sign are OPTIONAL " +
      "and must be copied exactly as your provider issued them — never invent them. A " +
      "signed intent (mode=05) signature is computed by the bank/gateway per transaction; " +
      "a sign copied from a static QR may not validate for a different amount/reference, " +
      "so leave sign blank unless the provider confirms reuse. Unsigned merchant intent " +
      "is mode=04; merchant QR is mode=01 (secure QR 02, secure intent 05)."
  },
  {
    step: 4,
    title: "Ask the provider the link-payment question",
    detail: PROVIDER_LINK_PAYMENT_QUESTION
  },
  {
    step: 5,
    title: "Run the Rs1 intent test matrix",
    detail:
      "Create the Rs1 test intent and try it in EACH installed UPI app (Google Pay, " +
      "PhonePe, Paytm, slice, BHIM, FamApp...) paying from a DIFFERENT account — " +
      "self-payment is blocked and proves nothing. Mark Success/Blocked/Failed per app. " +
      "PAYNEX learns a recommended app order from your results (successes first, blocked " +
      "apps last) for the checkout/Collect chooser."
  },
  {
    step: 6,
    title: "Collect",
    detail:
      "With Merchant Intent Mode ON, checkout and Collect use the merchant VPA: Open UPI " +
      "App sends mode=04 intent (05 only with a provider sign), the QR carries mode=01 " +
      "(02 secure). Turn OFF any time for personal QR-first. Even a merchant intent can " +
      "be declined by the payer app/bank (limits/risk/self-pay); QR + copy UPI ID stay " +
      "as fallback. Open-source code cannot bypass NPCI/PSP rules."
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
    sign_present: Boolean(m.sign),
    verified_attested: Boolean(m.verified_at),
    last_test_status: m.last_test_status || null,
    last_test_at: m.last_test_at || null
  };
}


// -------------------------------------------------- Intent test matrix
/** Known UPI apps in default chooser priority (learned order overrides). */
export const INTENT_TEST_KNOWN_APPS = [
  ["com.google.android.apps.nbu.paisa.user", "Google Pay"],
  ["com.phonepe.app", "PhonePe"],
  ["net.one97.paytm", "Paytm"],
  ["indwin.c3.shareapp", "slice"],
  ["in.org.npci.upiapp", "BHIM"],
  ["com.sbi.lotusintouch", "YONO SBI"],
  ["in.jfs.jiofinance", "JioFinance"],
  ["com.whatsapp", "WhatsApp"],
  ["com.dreamplug.androidapp", "CRED"],
  ["com.fampay.in", "FamApp"]
];

/**
 * Summarise owner-reported per-app intent tests into a matrix +
 * learned recommended order. Pure. Rows: {app_package, app_label,
 * status: success|blocked|failed, created_at}. Score = 3*success
 * - 2*blocked - failed; ties: most recent success, then known-app
 * priority, then label. Apps never tested keep known priority after
 * tested apps with a positive score and before blocked-only apps.
 * Owner-reported only — PAYNEX cannot see whether a test payment
 * actually succeeded.
 */
export function summarizeIntentTests(rows = []) {
  const byPackage = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const pkg = String(row?.app_package || "").trim();
    const status = String(row?.status || "").toLowerCase();
    if (!pkg || !["success", "blocked", "failed"].includes(status)) continue;
    const entry = byPackage.get(pkg) || {
      app_package: pkg,
      app_label: String(row?.app_label || "").trim() ||
        INTENT_TEST_KNOWN_APPS.find(([p]) => p === pkg)?.[1] || pkg,
      success: 0, blocked: 0, failed: 0, total: 0,
      last_status: null, last_test_at: null, last_success_at: null
    };
    entry[status] += 1;
    entry.total += 1;
    const at = row?.created_at || null;
    if (!entry.last_test_at || String(at) >= String(entry.last_test_at)) {
      entry.last_status = status;
      entry.last_test_at = at;
      if (String(row?.app_label || "").trim()) entry.app_label = String(row.app_label).trim();
    }
    if (status === "success" &&
        (!entry.last_success_at || String(at) >= String(entry.last_success_at))) {
      entry.last_success_at = at;
    }
    byPackage.set(pkg, entry);
  }
  const priority = new Map(INTENT_TEST_KNOWN_APPS.map(([pkg], i) => [pkg, i]));
  const matrix = [...byPackage.values()].map((e) => ({
    ...e, score: 3 * e.success - 2 * e.blocked - e.failed
  })).sort((a, b) =>
    b.score - a.score ||
    String(b.last_success_at || "").localeCompare(String(a.last_success_at || "")) ||
    (priority.get(a.app_package) ?? 999) - (priority.get(b.app_package) ?? 999) ||
    a.app_label.localeCompare(b.app_label));
  return {
    matrix,
    recommended_app_order: matrix.map((e) => e.app_package),
    recommended_apps: matrix.map((e) => ({
      app_package: e.app_package, app_label: e.app_label,
      last_status: e.last_status, score: e.score
    })),
    note: "Owner-reported test results only; PAYNEX did not verify test payments."
  };
}
