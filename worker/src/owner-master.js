/**
 * PAYNEX master backend (Stage 1.6) — owner-session APIs for the master
 * feature list: home summary, pause mode, settings sync, orders
 * search/archive/grace/mismatch/dispute/screenshot, unmatched inbox,
 * customers/VIP/block, money analytics, expenses, refund/adjustment
 * records, tags, CSV/PDF export, payment-link upgrade, multi-UPI,
 * Telegram, health ping, HMAC tester, webhook logs/retry, playground,
 * diagnostics, LocalProof evidence, parser rules, bank match, sweep
 * reminders, API-request logs and the idempotency inspector.
 *
 * Honesty invariants:
 *  - bank_verified is ALWAYS false. There is no bank/provider verification.
 *  - SMS / statement CSV never auto-confirm; they produce
 *    observed_paid (owner review) at most. LocalProof screenshot
 *    EVIDENCE ingest also only observes — screenshot/UTR auto-confirm
 *    happens only through the dedicated verification path below.
 *  - OWNER CORRECTION (auto-confirm): a LocalProof notification from an
 *    owner-enabled trusted UPI/bank package that matches a pending,
 *    unexpired, live order by exact amount + unique UTR — or, with no
 *    UTR (Slice/Paytm credit notifications carry none), exact amount
 *    against the newest pending order created before the notification
 *    was observed — auto-confirms immediately: ledger entry + gateway
 *    webhook fire, confirmation_label =
 *    "Auto-confirmed Notification matched", bank_verified stays false.
 *    Toggle is ON by default (owner decision; risk note is returned
 *    with settings). The same no-UTR credit reported by a second app
 *    within 3 minutes (Slice + Paytm both notify one credit) is
 *    deduped and never confirms a second order. Mismatch / duplicate
 *    UTR / ambiguous (UTR) matches go to observed review only.
 *  - Paise offset is optional, OFF by default, always server-calculated.
 *  - Refunds/adjustments/expenses are records only; PAYNEX never moves
 *    money. Telegram bot token is AES-GCM encrypted and never returned.
 *
 * Routes live under /api/v1/owner/master/* and, as aliases, directly
 * under /api/v1/owner/* for master-owned paths (see worker/MASTER-API.md).
 * Stage-1/gateway-owned paths return null so existing handlers keep them.
 */
import { verifyNativeOwnerAccess, sha256Hex } from "./native-owner-auth.js";
import {
  SCREENSHOT_UTR_LABEL, SCREENSHOT_UTR_RISK_NOTE, VERIFICATION_PRIORITY,
  VERIFICATION_PRIORITY_NOTE, VERIFICATION_WAITING_COPY, MERCHANT_INTENT_NOTICE,
  MERCHANT_INTENT_SETUP_GUIDE, normalizeUtr, isValidUtr12, extractOcrFields,
  payeeMatches, merchantConfigStatus, summarizeIntentTests,
  PROVIDER_LINK_PAYMENT_QUESTION
} from "./verify-intent.js";
import {
  buildMerchantUpiIntent, buildSimpleUpiIntent, parseMerchantQrPayload,
  MCC_RE, ORGID_RE, SIGN_RE
} from "./providers/upi-intent.js";

export { SCREENSHOT_UTR_LABEL, SCREENSHOT_UTR_RISK_NOTE, VERIFICATION_PRIORITY, VERIFICATION_PRIORITY_NOTE, VERIFICATION_WAITING_COPY };

export const AUTO_CONFIRM_LABEL = "Auto-confirmed Notification matched";
export const AUTO_CONFIRM_RISK_NOTE =
  "Auto-confirm trusts notifications from the packages you enable. A fake or " +
  "misread notification with an exact amount and unique UTR can confirm an " +
  "order before you check your bank/UPI app. bank_verified stays false; " +
  "turn auto_confirm_notification_enabled off to require manual confirmation.";
export const DEFAULT_TRUSTED_PACKAGES = [
  "com.google.android.apps.nbu.paisa.user",
  "com.phonepe.app",
  "net.one97.paytm",
  "indwin.c3.shareapp",
  "in.org.npci.upiapp",
  "com.fampay.in",
  "in.jfs.jiofinance"
];
/** Android client alias routes served by this handler (see MASTER-API.md). */
export const MASTER_ANDROID_ALIAS_ROUTES = [
  "/api/v1/owner/collection/pause",
  "/api/v1/owner/verify-utr",
  "/api/v1/owner/settings",
  "/api/v1/owner/screenshots",
  "/api/v1/owner/verify-payment",
  "/api/v1/owner/verifications",
  "/api/v1/owner/merchant-intent",
  "/api/v1/owner/merchant-intent/test",
  "/api/v1/owner/merchant-intent/test-result",
  "/api/v1/owner/merchant-intent/import-qr",
  "/api/v1/owner/intent-tests",
  "/api/v1/owner/unmatched",
  "/api/v1/owner/customers",
  "/api/v1/owner/ledger/entries",
  "/api/v1/owner/devices",
  "/api/v1/owner/gateway/webhook-logs",
  "/api/v1/owner/developer/idempotency",
  "/api/v1/owner/local-proof/evidence",
  "/api/v1/owner/local-proof/reconcile",
  "/api/v1/owner/local-proof/status",
  "/api/v1/owner/telegram/notify",
  "/api/v1/owner/sandbox"
];
const OWNER_MERCHANT_ID = "owner-singleton";
const UPI_RE = /^[A-Za-z0-9._-]{2,128}@[A-Za-z0-9.-]{2,128}$/;
const UTR_RE = /^[A-Za-z0-9]{8,30}$/;
const PACKAGE_RE = /^[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+){1,10}$/;
export const SCREENSHOT_MAX_BYTES = 512 * 1024;

const text = (v, max = 200) => String(v ?? "").trim().slice(0, max);
const isInt = (v) => Number.isSafeInteger(Number(v));
function maskUtr(utr) {
  const clean = text(utr, 30);
  if (clean.length <= 4) return "****";
  return "*".repeat(clean.length - 4) + clean.slice(-4);
}
/** Append-only audit for every verification/notification outcome.
 * Never stores a raw UTR (masked only) or raw notification/OCR text. */
async function auditVerification(env, merchantId, {
  actor = "system", action, orderId = null, metadata = {}
} = {}) {
  try {
    await env.DB.prepare(
      `INSERT INTO audit_logs
         (id,merchant_id,actor,action,resource_type,resource_id,metadata_json)
       VALUES (?,?,?,?,?,?,?)`
    ).bind(crypto.randomUUID(), merchantId, actor, action,
      "owner_order", orderId, JSON.stringify(metadata || {})).run();
  } catch { /* audit table absent on old schema: verification tables still record */ }
}
function parseDbTime(value) {
  if (!value) return NaN;
  const s = String(value).trim();
  // Stored formats in owner_orders are mixed: SQLite datetime('now')
  // UTC-naive "YYYY-MM-DD HH:MM:SS" (stage-1 orders), ISO-Z (gateway /
  // grace extension), and possibly offset ISO. A naive value is UTC —
  // never local time — so append Z whenever no timezone designator is
  // present, with or without the T separator. Date.parse on a T-naive
  // string would otherwise read it as local time and shift expiry by
  // the server offset, keeping expired orders eligible.
  const hasTz = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(s);
  const iso = s.includes("T") ? s : s.replace(" ", "T");
  return Date.parse(hasTz ? iso : iso + "Z");
}
function isSchemaMissing(err) {
  return /no such (table|column)|has no column/i.test(String(err?.message || err || ""));
}
async function readJsonBody(request, maxBytes = 65536) {
  const raw = await request.text().catch(() => "");
  if (!raw) return {};
  if (raw.length > maxBytes) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch { return null; }
}
function redactSecrets(value) {
  if (Array.isArray(value)) return value.map(redactSecrets);
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = /token|secret|password|authorization|api_key|bot_token/i.test(k)
        ? "[redacted]" : redactSecrets(v);
    }
    return out;
  }
  return value;
}

// ------------------------------------------------------------ encryption
async function encryptSecret(value, masterKey) {
  if (!masterKey) throw new Error("WEBHOOK_ENCRYPTION_KEY is not configured");
  const raw = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(masterKey));
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(value)));
  const packed = new Uint8Array(iv.length + encrypted.length);
  packed.set(iv); packed.set(encrypted, iv.length);
  let bin = "";
  for (const b of packed) bin += String.fromCharCode(b);
  return btoa(bin);
}
async function decryptSecret(value, masterKey) {
  if (!masterKey) throw new Error("WEBHOOK_ENCRYPTION_KEY is not configured");
  const raw = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(masterKey));
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
  const packed = Uint8Array.from(atob(value), (ch) => ch.charCodeAt(0));
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: packed.slice(0, 12) }, key, packed.slice(12));
  return new TextDecoder().decode(plain);
}
async function hmacHex(keyString, message) {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(keyString), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message)));
  return [...sig].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// --------------------------------------------------------------- settings
export function defaultSettings(merchantId = OWNER_MERCHANT_ID) {
  return {
    provisioned: false,
    merchant_id: merchantId,
    paused: false, pause_reason: null, paused_at: null,
    daily_cap_minor: 200000, monthly_cap_minor: 2000000,
    max_order_minor: 200000, max_open_orders: 20,
    daily_target_minor: 0, monthly_target_minor: 0,
    paise_offset_enabled: false, paise_offset_max: 9,
    auto_confirm_notification_enabled: true,
    trusted_notification_packages: [...DEFAULT_TRUSTED_PACKAGES],
    auto_confirm_risk_note: AUTO_CONFIRM_RISK_NOTE,
    // Owner decision: screenshot/UTR auto-confirm ON by default, with
    // the fake-screenshot risk note always attached.
    auto_confirm_screenshot_utr_enabled: true,
    screenshot_utr_risk_note: SCREENSHOT_UTR_RISK_NOTE,
    screenshot_utr_label: SCREENSHOT_UTR_LABEL,
    verification_priority: VERIFICATION_PRIORITY,
    verification_priority_note: VERIFICATION_PRIORITY_NOTE,
    verification_waiting_copy: VERIFICATION_WAITING_COPY,
    merchant_intent: {
      enabled: false, vpa: null, name: null, mcc: null, orgid: null, sign: null,
      provider: null, verified_at: null,
      last_test_at: null, last_test_status: null
    },
    merchant_intent_notice: MERCHANT_INTENT_NOTICE,
    merchant_intent_setup_guide: MERCHANT_INTENT_SETUP_GUIDE,
    theme: "cosmic_cyan_violet", layout: "standard",
    tts_enabled: false, tts_language: "en", tts_rate: 1.0,
    qr_card_style: "premium_glass",
    branding: { display_name: null, headline: null, accent_color: "#00D0FF", logo_text: null, support_text: null },
    receipt_template: null, receipt_footer: null,
    extra: {},
    bank_verified: false
  };
}
function settingsView(row) {
  if (!row) return defaultSettings();
  let trusted = [...DEFAULT_TRUSTED_PACKAGES];
  try {
    const parsed = JSON.parse(row.trusted_notification_packages_json || "[]");
    if (Array.isArray(parsed)) {
      trusted = parsed.filter((p) => typeof p === "string");
      // Migration: rows seeded by 0045 carry the old default list
      // WITHOUT Slice (indwin.c3.shareapp), and an empty stored list
      // trusts nothing — both silently broke Slice/Paytm auto-confirm
      // on device. Upgrade exactly those two shapes to the current
      // defaults; any owner-customised list is respected as-is.
      const OLD_DEFAULT_TRUSTED = [
        "com.google.android.apps.nbu.paisa.user", "com.phonepe.app",
        "net.one97.paytm", "in.org.npci.upiapp"
      ];
      const isOldDefault = trusted.length === OLD_DEFAULT_TRUSTED.length &&
        OLD_DEFAULT_TRUSTED.every((pkg) => trusted.includes(pkg));
      if (trusted.length === 0 || isOldDefault) trusted = [...DEFAULT_TRUSTED_PACKAGES];
      // Permanent self-heal (2027-01-02 13:48 IST: Slice+Paytm Rs1
      // notifications arrived, order stayed pending): the core bank/UPI
      // packages are ALWAYS trusted, unioned with any owner-customised
      // extras. A stored list that happens to omit Slice/Paytm must
      // never silently downgrade a real credit to observed-only. The
      // owner's off switch is auto_confirm_notification_enabled (and
      // the Android per-app toggles), not omitting a core package here.
      trusted = [...new Set([...DEFAULT_TRUSTED_PACKAGES, ...trusted])];
    }
  } catch { /* keep defaults */ }
  let extra = {};
  try { extra = JSON.parse(row.settings_json || "{}") || {}; } catch { extra = {}; }
  return {
    provisioned: true,
    merchant_id: row.merchant_id || OWNER_MERCHANT_ID,
    paused: Boolean(row.paused), pause_reason: row.pause_reason || null, paused_at: row.paused_at || null,
    daily_cap_minor: Number(row.daily_cap_minor), monthly_cap_minor: Number(row.monthly_cap_minor),
    max_order_minor: Number(row.max_order_minor), max_open_orders: Number(row.max_open_orders),
    daily_target_minor: Number(row.daily_target_minor || 0),
    monthly_target_minor: Number(row.monthly_target_minor || 0),
    paise_offset_enabled: Boolean(row.paise_offset_enabled),
    paise_offset_max: Number(row.paise_offset_max || 9),
    auto_confirm_notification_enabled: row.auto_confirm_notification_enabled === undefined
      ? true : Boolean(row.auto_confirm_notification_enabled),
    trusted_notification_packages: trusted,
    auto_confirm_risk_note: AUTO_CONFIRM_RISK_NOTE,
    // Pre-0047 rows have no column: default ON (owner decision).
    auto_confirm_screenshot_utr_enabled:
      row.auto_confirm_screenshot_utr_enabled === undefined
        ? true : Boolean(row.auto_confirm_screenshot_utr_enabled),
    screenshot_utr_risk_note: SCREENSHOT_UTR_RISK_NOTE,
    screenshot_utr_label: SCREENSHOT_UTR_LABEL,
    verification_priority: VERIFICATION_PRIORITY,
    verification_priority_note: VERIFICATION_PRIORITY_NOTE,
    verification_waiting_copy: VERIFICATION_WAITING_COPY,
    merchant_intent: {
      enabled: Boolean(row.merchant_intent_enabled),
      vpa: row.merchant_vpa || null,
      name: row.merchant_name || null,
      mcc: row.merchant_mcc || null,
      orgid: row.merchant_orgid || null,
      sign: row.merchant_sign || null,
      provider: row.merchant_provider || null,
      verified_at: row.merchant_verified_at || null,
      last_test_at: row.merchant_last_test_at || null,
      last_test_status: row.merchant_last_test_status || null
    },
    merchant_intent_notice: MERCHANT_INTENT_NOTICE,
    merchant_intent_setup_guide: MERCHANT_INTENT_SETUP_GUIDE,
    theme: row.theme || "cosmic_cyan_violet", layout: row.layout || "standard",
    tts_enabled: Boolean(row.tts_enabled), tts_language: row.tts_language || "en",
    tts_rate: Number(row.tts_rate || 1.0), qr_card_style: row.qr_card_style || "premium_glass",
    branding: {
      display_name: row.branding_display_name || null,
      headline: row.branding_headline || null,
      accent_color: row.branding_accent_color || "#00D0FF",
      logo_text: row.branding_logo_text || null,
      support_text: row.branding_support_text || null
    },
    receipt_template: row.receipt_template || null,
    receipt_footer: row.receipt_footer || null,
    extra: redactSecrets(extra),
    updated_at: row.updated_at || null,
    bank_verified: false
  };
}
/** Settings with safe defaults when migration 0045 is not applied yet. */
export async function getOwnerSettings(env, merchantId = OWNER_MERCHANT_ID) {
  try {
    const row = await env.DB.prepare("SELECT * FROM owner_settings WHERE id='owner' LIMIT 1").first();
    if (row) return settingsView(row);
    const profile = await env.DB.prepare("SELECT * FROM owner_profile WHERE id='owner' LIMIT 1")
      .first().catch(() => null);
    const base = defaultSettings(profile?.merchant_id || merchantId);
    if (profile) {
      base.daily_cap_minor = Number(profile.daily_cap_minor);
      base.monthly_cap_minor = Number(profile.monthly_cap_minor);
      base.max_order_minor = Number(profile.max_order_minor);
      base.max_open_orders = Number(profile.max_open_orders);
    }
    return base;
  } catch {
    return defaultSettings(merchantId);
  }
}
async function ensureSettingsRow(env, merchantId) {
  const profile = await env.DB.prepare("SELECT * FROM owner_profile WHERE id='owner' LIMIT 1")
    .first().catch(() => null);
  await env.DB.prepare(
    `INSERT OR IGNORE INTO owner_settings
       (id,merchant_id,daily_cap_minor,monthly_cap_minor,max_order_minor,max_open_orders)
     VALUES ('owner',?,?,?,?,?)`
  ).bind(merchantId,
    Number(profile?.daily_cap_minor || 200000), Number(profile?.monthly_cap_minor || 2000000),
    Number(profile?.max_order_minor || 200000), Number(profile?.max_open_orders || 20)).run();
}
export async function isCustomerBlocked(env, merchantId, customerRef) {
  if (!customerRef) return false;
  try {
    const row = await env.DB.prepare(
      "SELECT is_blocked FROM owner_customers WHERE merchant_id=? AND customer_ref=? LIMIT 1"
    ).bind(merchantId, customerRef).first();
    return Boolean(row?.is_blocked);
  } catch { return false; }
}
/**
 * Server-calculated paise offset. Returns {offset_paise, payable_amount_minor}
 * or {error}. Offset is 0 when disabled (default). When enabled, the
 * smallest offset 1..max whose payable amount is not already open
 * (pending/observed live) is chosen; exhaustion is an error, never a
 * silent collision.
 */
export async function allocatePaiseOffset(env, merchantId, baseAmountMinor, settings = null) {
  const cfg = settings || await getOwnerSettings(env, merchantId);
  if (!cfg.paise_offset_enabled) {
    return { offset_paise: 0, payable_amount_minor: baseAmountMinor };
  }
  let occupied = new Set();
  try {
    const rows = await env.DB.prepare(
      `SELECT payable_amount_minor FROM owner_orders
        WHERE merchant_id=? AND COALESCE(mode,'live')='live'
          AND status IN ('pending','observed_paid')
          AND payable_amount_minor BETWEEN ? AND ?`
    ).bind(merchantId, baseAmountMinor + 1, baseAmountMinor + cfg.paise_offset_max).all();
    occupied = new Set((rows.results || []).map((r) => Number(r.payable_amount_minor)));
  } catch (err) {
    if (isSchemaMissing(err)) return { offset_paise: 0, payable_amount_minor: baseAmountMinor };
    throw err;
  }
  for (let offset = 1; offset <= cfg.paise_offset_max; offset++) {
    if (!occupied.has(baseAmountMinor + offset)) {
      return { offset_paise: offset, payable_amount_minor: baseAmountMinor + offset };
    }
  }
  return { error: "paise_offset_exhausted" };
}

// --------------------------------------------------------------- telegram
export async function notifyTelegram(env, eventType, order) {
  try {
    const cfg = await env.DB.prepare("SELECT * FROM owner_telegram_config WHERE id='owner' LIMIT 1").first();
    if (!cfg || !cfg.enabled || !cfg.chat_id || !cfg.bot_token_encrypted) {
      return { sent: false, reason: "not_configured" };
    }
    if (eventType === "order.observed" && !cfg.notify_observed) return { sent: false, reason: "muted" };
    if (eventType === "order.confirmed" && !cfg.notify_confirmed) return { sent: false, reason: "muted" };
    const token = await decryptSecret(cfg.bot_token_encrypted, env.WEBHOOK_ENCRYPTION_KEY);
    const amount = (Number(order?.payable_amount_minor || 0) / 100).toFixed(2);
    const label = order?.confirmation_label ||
      (eventType === "order.confirmed" ? "Confirmed by owner" : "Observed — owner review needed");
    const message =
      `PAYNEX ${eventType === "order.confirmed" ? "confirmed" : "observed"}: Rs ${amount}\n` +
      `Reference: ${order?.reference || order?.id || "-"}\n${label}\nBank verified: No`;
    let status = "sent", detail = null;
    try {
      const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: cfg.chat_id, text: message }),
        signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout
          ? AbortSignal.timeout(8000) : undefined
      });
      if (!res.ok) { status = "failed"; detail = "telegram_http_" + res.status; }
      await res.text().catch(() => "");
    } catch {
      status = "failed"; detail = "telegram_network_error";
    }
    await env.DB.prepare(
      "INSERT INTO owner_telegram_logs (id,merchant_id,event_type,order_id,status,detail) VALUES (?,?,?,?,?,?)"
    ).bind(crypto.randomUUID(), cfg.merchant_id || OWNER_MERCHANT_ID, eventType,
      order?.id || null, status, detail).run().catch(() => {});
    await env.DB.prepare(
      `UPDATE owner_telegram_config
          SET last_sent_at=CASE WHEN ?='sent' THEN datetime('now') ELSE last_sent_at END,
              last_error=?, updated_at=datetime('now') WHERE id='owner'`
    ).bind(status, detail).run().catch(() => {});
    return { sent: status === "sent", reason: detail };
  } catch {
    return { sent: false, reason: "telegram_unavailable" };
  }
}

/** Send an owner-composed Telegram message via the configured bot. */
export async function sendTelegramMessage(env, message, eventType = "owner.notify", orderId = null) {
  try {
    const cfg = await env.DB.prepare("SELECT * FROM owner_telegram_config WHERE id='owner' LIMIT 1").first();
    if (!cfg || !cfg.enabled || !cfg.chat_id || !cfg.bot_token_encrypted) {
      return { sent: false, reason: "not_configured" };
    }
    const token = await decryptSecret(cfg.bot_token_encrypted, env.WEBHOOK_ENCRYPTION_KEY);
    let status = "sent", detail = null;
    try {
      const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: cfg.chat_id, text: text(message, 1000) }),
        signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout
          ? AbortSignal.timeout(8000) : undefined
      });
      if (!res.ok) { status = "failed"; detail = "telegram_http_" + res.status; }
      await res.text().catch(() => "");
    } catch { status = "failed"; detail = "telegram_network_error"; }
    await env.DB.prepare(
      "INSERT INTO owner_telegram_logs (id,merchant_id,event_type,order_id,status,detail) VALUES (?,?,?,?,?,?)"
    ).bind(crypto.randomUUID(), cfg.merchant_id || OWNER_MERCHANT_ID, eventType,
      orderId, status, detail).run().catch(() => {});
    return { sent: status === "sent", reason: detail };
  } catch {
    return { sent: false, reason: "telegram_unavailable" };
  }
}

/** Apply Android profile-extras (auto_confirm, branding, caps, paise_mode). */
export async function applyProfileExtras(env, merchantId, body = {}) {
  const keys = ["auto_confirm", "checkout_brand_name", "checkout_brand_color",
    "checkout_message", "daily_cap_minor", "monthly_cap_minor", "paise_mode"];
  if (!keys.some((k) => body[k] !== undefined)) return false;
  await ensureSettingsRow(env, merchantId);
  const current = await getOwnerSettings(env, merchantId);
  const dailyCap = Number.isSafeInteger(Number(body.daily_cap_minor)) && Number(body.daily_cap_minor) > 0
    ? Number(body.daily_cap_minor) : current.daily_cap_minor;
  const monthlyCap = Number.isSafeInteger(Number(body.monthly_cap_minor)) && Number(body.monthly_cap_minor) > 0
    ? Number(body.monthly_cap_minor) : current.monthly_cap_minor;
  await env.DB.prepare(
    `UPDATE owner_settings SET
       auto_confirm_notification_enabled=?, daily_cap_minor=?, monthly_cap_minor=?,
       paise_offset_enabled=?, branding_display_name=?, branding_accent_color=?,
       branding_headline=?, updated_at=datetime('now') WHERE id='owner'`
  ).bind(
    body.auto_confirm === undefined
      ? (current.auto_confirm_notification_enabled ? 1 : 0) : body.auto_confirm ? 1 : 0,
    dailyCap, Math.max(monthlyCap, dailyCap),
    body.paise_mode === undefined
      ? (current.paise_offset_enabled ? 1 : 0)
      : body.paise_mode === "unique_offset" ? 1 : 0,
    body.checkout_brand_name !== undefined
      ? text(body.checkout_brand_name, 100) || null : current.branding.display_name,
    /^#[0-9A-Fa-f]{6}$/.test(text(body.checkout_brand_color || "", 9))
      ? text(body.checkout_brand_color, 9) : current.branding.accent_color,
    body.checkout_message !== undefined
      ? text(body.checkout_message, 160) || null : current.branding.headline
  ).run();
  await env.DB.prepare(
    "UPDATE owner_profile SET daily_cap_minor=?, monthly_cap_minor=?, updated_at=datetime('now') WHERE id='owner'"
  ).bind(dailyCap, Math.max(monthlyCap, dailyCap)).run().catch(() => {});
  return true;
}

// ------------------------------------------------- confirm / observe core
async function fireConfirmedSideEffects(env, order) {
  let webhook = null;
  if (order?.app_id && (order.mode || "live") === "live") {
    try {
      const gateway = await import("./gateway.js");
      webhook = await gateway.enqueueConfirmedWebhook(env, order);
    } catch { webhook = null; }
  }
  const telegram = await notifyTelegram(env, "order.confirmed", order).catch(() => null);
  return { webhook, telegram };
}
/**
 * Transition an order to confirmed with ledger entry (live only).
 * Used ONLY for trusted-notification auto-confirm and unmatched auto-link
 * of a trusted notification. Owner manual confirm stays in owner-stage1.
 */
export async function autoConfirmOrder(env, order, {
  source = "localproof_notification", label = AUTO_CONFIRM_LABEL,
  utrHash = null, utrMasked = null, confirmedBy = "auto:localproof_notification",
  fromStatuses = ["pending"], eligibleAt = null
} = {}) {
  const placeholders = fromStatuses.map(() => "?").join(",");
  // Last-line guard, enforced in the UPDATE itself so no caller bug can
  // confirm an expired order (device 2027-01-02: a 10:39 IST credit
  // confirmed the expired 09:33 order instead of the live 10:38 one).
  // Eligibility is judged at eligibleAt — the notification observed_at
  // for ingest, so an offline-queued credit still confirms the order
  // that was live when the money landed; now for link/auto-link paths.
  const eligibleIso = Number.isFinite(parseDbTime(eligibleAt))
    ? new Date(parseDbTime(eligibleAt)).toISOString() : new Date().toISOString();
  const update = env.DB.prepare(
    `UPDATE owner_orders
        SET status='confirmed', confirmed_at=datetime('now'), confirmed_by=?,
            confirmation_source=?, confirmation_label=?,
            utr_hash=COALESCE(?, utr_hash), utr_masked=COALESCE(?, utr_masked),
            observed_at=COALESCE(observed_at, datetime('now')),
            updated_at=datetime('now')
      WHERE id=? AND merchant_id=? AND status IN (${placeholders})
        AND COALESCE(mode,'live')='live' AND archived_at IS NULL
        AND datetime(expires_at) > datetime(?)`
  ).bind(confirmedBy, source, label, utrHash, utrMasked, order.id, order.merchant_id, ...fromStatuses, eligibleIso);
  const isTest = (order.mode || "live") === "test";
  const statements = isTest ? [update] : [
    update,
    env.DB.prepare(
      `INSERT OR IGNORE INTO owner_ledger_entries
         (id,merchant_id,order_id,entry_type,direction,amount_minor,currency,utr_hash,attested_by,bank_verified,note)
       SELECT ?, merchant_id, id, 'owner_collection', 'credit', payable_amount_minor, 'INR', utr_hash, ?, 0, COALESCE(note, reference)
         FROM owner_orders WHERE id=? AND merchant_id=? AND status='confirmed'`
    ).bind(crypto.randomUUID(), confirmedBy, order.id, order.merchant_id)
  ];
  let results;
  try {
    results = await env.DB.batch(statements);
  } catch (err) {
    if (/UNIQUE/i.test(String(err?.message || err))) return { confirmed: false, reason: "duplicate_utr" };
    if (isSchemaMissing(err)) {
      // Pre-0046 schema has no confirmation columns; never fake it.
      return { confirmed: false, reason: "master_not_provisioned" };
    }
    throw err;
  }
  if (Number(results?.[0]?.meta?.changes || 0) !== 1) {
    return { confirmed: false, reason: "invalid_state" };
  }
  const fresh = await env.DB.prepare("SELECT * FROM owner_orders WHERE id=?").bind(order.id).first();
  const side = await fireConfirmedSideEffects(env, fresh || order);
  return { confirmed: true, order: fresh, label, bank_verified: false, ...side };
}
async function markObserved(env, order, { utrHash = null, utrMasked = null, observationId = null, observedAt = null, allowExpired = false } = {}) {
  // Never resurrect an order that was already expired when the credit
  // was observed: an expired pending order stays untouched so the
  // credit can only land on a live order (or the unmatched inbox).
  const observedIso = Number.isFinite(parseDbTime(observedAt))
    ? new Date(parseDbTime(observedAt)).toISOString() : new Date().toISOString();
  const res = await env.DB.prepare(
    `UPDATE owner_orders
        SET status='observed_paid', observed_at=COALESCE(observed_at, datetime('now')),
            observation_id=COALESCE(?, observation_id),
            utr_hash=COALESCE(utr_hash, ?), utr_masked=COALESCE(utr_masked, ?),
            updated_at=datetime('now')
      WHERE id=? AND merchant_id=? AND status='pending'
        AND (? = 1 OR datetime(expires_at) > datetime(?))`
  ).bind(observationId, utrHash, utrMasked, order.id, order.merchant_id,
    allowExpired ? 1 : 0, observedIso).run();
  const changed = Number(res.meta?.changes || 0) === 1;
  if (changed) {
    const fresh = await env.DB.prepare("SELECT * FROM owner_orders WHERE id=?").bind(order.id).first();
    await notifyTelegram(env, "order.observed", fresh || order).catch(() => {});
  }
  return changed;
}
async function recordBankMatch(env, merchantId, {
  orderId = null, source = "notification", amountMinor, utrHash = null,
  utrMasked = null, valueDate = null, narration = null, status = "unmatched", detail = {}
}) {
  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO owner_bank_matches
       (id,merchant_id,order_id,source,amount_minor,utr_hash,utr_masked,value_date,narration,status,matched_at,detail_json)
     VALUES (?,?,?,?,?,?,?,?,?,?,CASE WHEN ?='matched' THEN datetime('now') ELSE NULL END,?)`
  ).bind(id, merchantId, orderId, source, amountMinor, utrHash, utrMasked,
    valueDate, narration ? text(narration, 200) : null, status, status,
    JSON.stringify(detail || {})).run().catch(() => {});
  return id;
}
/**
 * GLOBAL duplicate-UTR block (owner priority/fraud hardening): a UTR
 * already consumed ANYWHERE — confirmed owner/gateway order (any
 * merchant row, owner is singleton), ledger, auto-confirmed evidence
 * or verification, matched bank tick, auto-confirmed screenshot, or
 * the legacy personal-collection lane — can never confirm again.
 * Same-order consumption is not a duplicate (cross-proof idempotency
 * is handled by callers). Open (pending/observed) claims are checked
 * separately by callers so a review claim does not permanently burn
 * a UTR before any confirmation exists.
 */
async function duplicateUtrOwner(env, merchantId, utrHash, { exceptOrderId = null, exceptEvidenceId = null } = {}) {
  if (!utrHash) return null;
  const confirmed = await env.DB.prepare(
    `SELECT id,merchant_id,payable_amount_minor,confirmation_label,confirmed_at
       FROM owner_orders WHERE utr_hash=? AND status='confirmed' LIMIT 1`
  ).bind(utrHash).first().catch(() => null);
  if (confirmed && confirmed.id !== exceptOrderId) {
    return { kind: "confirmed_order", id: confirmed.id, order_id: confirmed.id,
      amount_minor: Number(confirmed.payable_amount_minor),
      confirmation_label: confirmed.confirmation_label || null,
      confirmed_at: confirmed.confirmed_at || null };
  }
  const checks = [
    ["ledger", `SELECT id,order_id FROM owner_ledger_entries WHERE utr_hash=? LIMIT 1`],
    ["evidence", `SELECT id,order_id FROM owner_evidence
       WHERE utr_hash=? AND outcome IN ('auto_confirmed','linked') ORDER BY created_at ASC LIMIT 1`],
    ["verification", `SELECT id,order_id FROM owner_payment_verifications
       WHERE utr_hash=? AND outcome='auto_confirmed' ORDER BY created_at ASC LIMIT 1`],
    ["bank_match", `SELECT id,order_id FROM owner_bank_matches
       WHERE utr_hash=? AND status='matched' ORDER BY created_at ASC LIMIT 1`],
    ["screenshot", `SELECT id,order_id FROM owner_screenshot_proofs
       WHERE utr_hash=? AND verification_status='auto_confirmed' ORDER BY created_at ASC LIMIT 1`],
    ["personal_order", `SELECT id,NULL AS order_id FROM personal_collection_orders
       WHERE utr_hash=? AND status='confirmed' LIMIT 1`]
  ];
  for (const [kind, sql] of checks) {
    const row = await env.DB.prepare(sql).bind(utrHash).first().catch(() => null);
    if (!row) continue;
    if (kind === "evidence" && row.id === exceptEvidenceId) continue;
    if (exceptOrderId && row.order_id && row.order_id === exceptOrderId) continue;
    // A consumed UTR with no order link still blocks globally.
    return { kind, id: row.id, order_id: row.order_id || null };
  }
  void merchantId;
  return null;
}

// ------------------------------------------- Screenshot/UTR verification
/**
 * UTR (priority 2) / Screenshot (priority 3) verification. Priority 1
 * is the trusted notification in ingestEvidence — instant, no UTR
 * wait. UTR is used only when notification fails; screenshot OCR only
 * when UTR has a problem. Any one proof confirms exactly once; a
 * later proof for an already-confirmed order is idempotent
 * (already_confirmed) or suspicious review (different UTR/amount),
 * never a second ledger/webhook. Auto-confirms ONLY when ALL hold:
 *  - toggle auto_confirm_screenshot_utr_enabled ON (default ON, risk
 *    note in settings/checkout/app; OFF sends everything to review)
 *  - order is live, pending/observed_paid, unexpired, unarchived
 *  - UTR is exactly 12 digits and unique (never used on another order,
 *    never already auto-confirmed; same order+UTR replay is idempotent)
 *  - claimed/extracted amount == payable amount exactly
 *  - payee VPA/name, when supplied/extracted, matches the order;
 *    screenshot sources must carry payee evidence (OCR), manual UTR
 *    paste is bound to the checkout/order context
 *  - extracted paid-at, when readable, is within the order window
 *  - OCR text, when supplied, does not say failed/declined
 * Confirmation goes through autoConfirmOrder, so ledger entry
 * (order_id UNIQUE), gateway webhook event (order+type UNIQUE),
 * telegram and the receipt label happen exactly once on the single
 * status transition. bank_verified stays false; label is
 * SCREENSHOT_UTR_LABEL. Every attempt is recorded in
 * owner_payment_verifications (when migration 0047 is applied) and
 * mismatch/duplicate attempts also land in owner_utr_reviews +
 * observed review. A screenshot with no readable UTR is stored for
 * owner-app OCR review and never confirms by itself.
 */
export async function submitPaymentVerification(env, merchantId, input = {}) {
  const source = ["checkout_utr", "checkout_screenshot", "owner_utr", "owner_screenshot"]
    .includes(input.source) ? input.source : "owner_utr";
  const isScreenshot = source.endsWith("_screenshot");
  const settings = input.settings || await getOwnerSettings(env, merchantId);
  const ocr = input.ocr_text ? extractOcrFields(input.ocr_text) : null;
  const utr = normalizeUtr(input.utr || ocr?.utr || "");
  const utrHash = utr ? await sha256Hex(utr) : null;
  const extractedAmount = Number.isSafeInteger(Number(input.extracted_amount_minor))
    && Number(input.extracted_amount_minor) > 0
    ? Number(input.extracted_amount_minor) : (ocr?.amount_minor ?? null);
  const claimedAmount = Number.isSafeInteger(Number(input.amount_minor))
    && Number(input.amount_minor) > 0 ? Number(input.amount_minor) : null;
  const payeeVpa = text(input.payee_vpa || input.extracted_payee_vpa || ocr?.payee_vpa || "", 128) || null;
  const payeeName = text(input.payee_name || input.extracted_payee_name || ocr?.payee_name || "", 100) || null;
  const paidAt = text(input.paid_at || input.extracted_paid_at || ocr?.paid_at || "", 40) || null;
  const screenshotId = text(input.screenshot_id || "", 64) || null;
  const ocrEngine = text(input.ocr_engine || (ocr ? "client_text" : ""), 40) || null;
  const ocrFailed = Boolean(input.ocr_failed || ocr?.failed);
  const ocrSuccess = input.ocr_success === true || ocr?.success === true;
  const hasOcrEvidence = Boolean(ocr || ocrEngine ||
    input.extracted_amount_minor !== undefined ||
    input.extracted_payee_vpa || input.extracted_payee_name ||
    input.extracted_paid_at);
  // A screenshot file with a typed UTR but no OCR fields is UTR proof
  // (priority 2) with an attachment — never pretend OCR read it.
  // Screenshot proof (priority 3) requires real OCR evidence.
  const proofKind = isScreenshot && (hasOcrEvidence || !utr) ? "screenshot" : "utr";
  const priorityRank = proofKind === "screenshot" ? 3 : 2;

  let order = input.order || null;
  if (!order && input.order_id) {
    order = await env.DB.prepare(
      "SELECT * FROM owner_orders WHERE id=? AND merchant_id=? LIMIT 1")
      .bind(text(input.order_id, 64), merchantId).first().catch(() => null);
    if (!order) {
      return { http_status: 404, outcome: "invalid", code: "not_found",
        error: "Order not found", bank_verified: false };
    }
  }
  // No order bound (owner paste): resolve by exact amount among open
  // live orders. Zero or several candidates never auto-confirm.
  let ambiguousCandidates = null;
  if (!order) {
    const amount = claimedAmount ?? extractedAmount;
    if (!amount) {
      return { http_status: 400, outcome: "invalid", code: "amount_required",
        error: "amount_minor (exact paid amount) is required when no order is selected",
        bank_verified: false };
    }
    const rows = await env.DB.prepare(
      `SELECT * FROM owner_orders WHERE merchant_id=?
         AND COALESCE(mode,'live')='live' AND status IN ('pending','observed_paid')
         AND archived_at IS NULL AND payable_amount_minor=?
         AND datetime(expires_at) > datetime('now')
       ORDER BY datetime(created_at) DESC LIMIT 5`
    ).bind(merchantId, amount).all().catch(() => ({ results: [] }));
    const candidates = rows.results || [];
    if (candidates.length === 1) order = candidates[0];
    else ambiguousCandidates = candidates.map((c) => c.id);
  }

  const payeeMatch = order ? payeeMatches(order, { payeeVpa, payeeName }) : null;
  // No fallback to the order amount: the payer/OCR must state the
  // exact paid amount. Guessing it from the order would let anyone
  // with the checkout link confirm with an invented UTR alone.
  const effectiveAmount = proofKind === "screenshot"
    ? extractedAmount : (claimedAmount ?? extractedAmount);

  const record = async (outcome, reason) => {
    const id = crypto.randomUUID();
    await env.DB.prepare(
      `INSERT INTO owner_payment_verifications
         (id,merchant_id,order_id,source,utr_hash,utr_masked,claimed_amount_minor,
          extracted_amount_minor,extracted_payee_vpa,extracted_payee_name,
          extracted_paid_at,payee_match,ocr_engine,screenshot_id,outcome,reason)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).bind(id, merchantId, order?.id || null, source, utrHash,
      utr ? maskUtr(utr) : null, claimedAmount, extractedAmount,
      payeeVpa, payeeName, paidAt,
      payeeMatch === null ? null : payeeMatch ? 1 : 0,
      ocrEngine, screenshotId, outcome, reason || null).run().catch(() => {});
    if (screenshotId) {
      await env.DB.prepare(
        `UPDATE owner_screenshot_proofs SET verification_status=?,
           utr_hash=COALESCE(utr_hash,?), utr_masked=COALESCE(utr_masked,?),
           extracted_amount_minor=COALESCE(extracted_amount_minor,?),
           extracted_payee_vpa=COALESCE(extracted_payee_vpa,?),
           extracted_payee_name=COALESCE(extracted_payee_name,?),
           extracted_paid_at=COALESCE(extracted_paid_at,?),
           ocr_engine=COALESCE(ocr_engine,?)
         WHERE id=? AND merchant_id=?`
      ).bind(outcome, utrHash, utr ? maskUtr(utr) : null, extractedAmount,
        payeeVpa, payeeName, paidAt, ocrEngine, screenshotId, merchantId)
        .run().catch(() => {});
    }
    await auditVerification(env, merchantId, {
      actor: source.startsWith("checkout") ? "checkout" : "owner",
      action: "payment.verification." + outcome,
      orderId: order?.id || null,
      metadata: { source, proof_kind: proofKind, priority_rank: priorityRank,
        verification_id: id, reason: reason || null,
        utr_masked: utr ? maskUtr(utr) : null,
        amount_minor: effectiveAmount, payee_match: payeeMatch,
        screenshot_id: screenshotId, bank_verified: false }
    });
    return id;
  };
  const review = async (outcome, reason, httpStatus, extra = {}) => {
    const verificationId = await record(outcome, reason);
    if (order && order.status === "pending") {
      await markObserved(env, order, { utrHash: null, utrMasked: null, allowExpired: true })
        .catch(() => {});
    }
    if (outcome !== "screenshot_stored_review" && (utrHash || screenshotId)) {
      // Suspicious-review queue: every non-confirming proof attempt
      // (duplicate, mismatch, fake-screenshot signals, replay with a
      // different UTR) is owner-visible with the audit trail.
      await env.DB.prepare(
        "INSERT INTO owner_utr_reviews (id,merchant_id,order_id,utr_hash,reason,detail_json) VALUES (?,?,?,?,?,?)"
      ).bind(crypto.randomUUID(), merchantId, order?.id || null,
        utrHash || await sha256Hex("screenshot:" + screenshotId),
        outcome === "duplicate_utr" ? "duplicate_utr"
          : outcome === "amount_mismatch" ? "amount_mismatch"
          : "suspicious_" + outcome,
        JSON.stringify({ suspicious: true, source, proof_kind: proofKind,
          priority_rank: priorityRank, reason,
          utr_masked: utr ? maskUtr(utr) : null, screenshot_id: screenshotId,
          expected_minor: order ? Number(order.payable_amount_minor) : null,
          claimed_minor: effectiveAmount, payee_match: payeeMatch,
          bank_verified: false }))
        .run().catch(() => {});
    }
    const fresh = order
      ? await env.DB.prepare("SELECT status,confirmation_label FROM owner_orders WHERE id=?")
          .bind(order.id).first().catch(() => null) : null;
    return {
      http_status: httpStatus, outcome, reason, verification_id: verificationId,
      recorded: true, auto_confirmed: false,
      order_id: order?.id || null, order_reference: order?.reference || null,
      status: fresh?.status || order?.status || null,
      order_status: fresh?.status || order?.status || null,
      confirmation_label: fresh?.confirmation_label || null,
      utr_masked: utr ? maskUtr(utr) : null,
      amount_minor: effectiveAmount, payee_match: payeeMatch,
      screenshot_id: screenshotId, proof_kind: proofKind,
      priority_rank: priorityRank, verification_priority: VERIFICATION_PRIORITY,
      candidate_order_ids: ambiguousCandidates || undefined,
      bank_verified: false, ...extra
    };
  };

  const alreadyConfirmed = async (reason) => {
    const verificationId = await record("already_confirmed", reason);
    return {
      http_status: 200, outcome: "already_confirmed", recorded: true,
      auto_confirmed: /auto-confirmed/i.test(order.confirmation_label || ""),
      already_confirmed: true, duplicate_proof: true,
      verification_id: verificationId, proof_kind: proofKind,
      priority_rank: priorityRank, verification_priority: VERIFICATION_PRIORITY,
      order_id: order.id, order_reference: order.reference, status: "confirmed",
      order_status: "confirmed", confirmation_label: order.confirmation_label || null,
      confirmation_source: order.confirmation_source || null,
      utr_masked: utr ? maskUtr(utr) : (order.utr_masked || null),
      amount_minor: Number(order.payable_amount_minor),
      bank_verified: false,
      note: "Already confirmed by an earlier proof (notification first, then UTR, " +
        "then screenshot). Ledger/webhook/receipt were issued exactly once — " +
        "this duplicate proof changed nothing. Bank verified: No."
    };
  };

  // Cross-proof exactly-once: order already confirmed by ANY proof.
  if (order && order.status === "confirmed") {
    if (effectiveAmount !== null &&
        effectiveAmount !== Number(order.payable_amount_minor)) {
      return review("amount_mismatch", "already_confirmed_amount_mismatch", 409, {
        code: "amount_mismatch", already_confirmed: true, suspicious: true,
        error: "Order already confirmed; this proof amount does not match — suspicious review"
      });
    }
    if (utrHash && order.utr_hash && order.utr_hash !== utrHash) {
      return review("duplicate_utr", "already_confirmed_different_utr", 409, {
        code: "already_confirmed_different_utr", already_confirmed: true,
        suspicious: true,
        error: "Order already confirmed with a different UTR; this proof is blocked " +
          "and sent to suspicious review. No second ledger/webhook."
      });
    }
    if (utrHash && !order.utr_hash) {
      const consumedElsewhere = await duplicateUtrOwner(
        env, merchantId, utrHash, { exceptOrderId: order.id });
      if (consumedElsewhere) {
        return review("duplicate_utr", "duplicate_utr", 409, {
          code: "duplicate_utr", duplicate_utr: true, already_confirmed: true,
          suspicious: true,
          error: "This UTR was already consumed on another order; blocked and " +
            "sent to suspicious review"
        });
      }
    }
    // Notification (no UTR) confirmed first, or same UTR replay, or a
    // screenshot arriving after confirmation: same payment, idempotent.
    // An OWNER-authenticated late UTR is bound to the order+ledger so
    // it is globally blocked afterwards and a different UTR becomes
    // suspicious; an unauthenticated checkout caller never binds one
    // (must not burn a UTR by attaching it post-hoc).
    if (source.startsWith("owner_") && utrHash && !order.utr_hash) {
      await env.DB.prepare(
        `UPDATE owner_orders SET utr_hash=?, utr_masked=?, updated_at=datetime('now')
          WHERE id=? AND status='confirmed' AND utr_hash IS NULL`
      ).bind(utrHash, maskUtr(utr), order.id).run().catch(() => {});
      await env.DB.prepare(
        `UPDATE owner_ledger_entries SET utr_hash=?
          WHERE order_id=? AND utr_hash IS NULL`
      ).bind(utrHash, order.id).run().catch(() => {});
      order = { ...order, utr_hash: utrHash, utr_masked: maskUtr(utr) };
    }
    return alreadyConfirmed(order.utr_hash && utrHash
      ? "already_confirmed_same_utr" : "already_confirmed_earlier_proof");
  }

  // Screenshot stored but no UTR readable yet: owner-app OCR review.
  if (!utr) {
    if (isScreenshot && screenshotId) {
      return review("screenshot_stored_review", "screenshot_stored_for_owner_ocr_review", 202, {
        note: "Screenshot stored (priority 3). The owner app will OCR it and verify " +
          "UTR/amount/payee/success; nothing is confirmed until that match succeeds. " +
          "If the notification or UTR confirms first, this screenshot is only a duplicate. " +
          "Bank verified: No."
      });
    }
    return { http_status: 400, outcome: "invalid", code: "invalid_utr",
      error: "Enter the 12-digit UTR from the payment success screen",
      proof_kind: proofKind, priority_rank: priorityRank, bank_verified: false };
  }
  if (ocrFailed) {
    return review("review", "ocr_says_payment_failed", 422, {
      code: "payment_failed_evidence", suspicious: true,
      error: "The screenshot says the payment failed/declined; sent to suspicious review"
    });
  }
  if (!order) {
    return review("review",
      ambiguousCandidates?.length ? "ambiguous_exact_amount" : "no_matching_order", 202, {
        note: ambiguousCandidates?.length
          ? "Several open orders match this exact amount; select the exact order. Bank verified: No."
          : "No open live order matches this exact amount; owner review needed. Bank verified: No."
      });
  }
  if ((order.mode || "live") === "test") {
    return { http_status: 400, outcome: "invalid", code: "test_mode",
      error: "UTR/screenshot verification is not accepted for test orders; no real payment exists",
      bank_verified: false };
  }
  // Unbound paste ambiguity vs cross-proof: a same-amount order was
  // notification-confirmed minutes ago and another same-amount order
  // is open — this UTR may be that same payment. Require the exact
  // order to be selected instead of guessing a second confirmation.
  if (!input.order && !input.order_id) {
    const recent = await env.DB.prepare(
      `SELECT id FROM owner_orders WHERE merchant_id=? AND id<>?
         AND status='confirmed' AND payable_amount_minor=?
         AND confirmation_source='localproof_notification'
         AND datetime(confirmed_at) >= datetime('now','-15 minutes') LIMIT 1`
    ).bind(merchantId, order.id, Number(order.payable_amount_minor))
      .first().catch(() => null);
    if (recent) {
      return review("review", "ambiguous_cross_proof_select_order", 202, {
        code: "select_exact_order", suspicious: true,
        note: "A same-amount payment was just notification-confirmed (priority 1). " +
          "Select the exact order before using UTR/screenshot so the same payment " +
          "cannot confirm twice. Bank verified: No."
      });
    }
  }
  // Rate limit verify attempts per order: guessing UTRs / fake
  // screenshots is capped. Idempotent already-confirmed replays above
  // are exempt. Window counts recorded non-confirming attempts.
  const attempts = await env.DB.prepare(
    `SELECT COUNT(*) AS c FROM owner_payment_verifications
      WHERE merchant_id=? AND order_id=?
        AND outcome IN ('review','duplicate_utr','amount_mismatch',
                        'payee_mismatch','time_mismatch','invalid')
        AND datetime(created_at) >= datetime('now','-15 minutes')`
  ).bind(merchantId, order.id).first().catch(() => null);
  if (attempts && Number(attempts.c) >= 8) {
    await auditVerification(env, merchantId, {
      actor: source.startsWith("checkout") ? "checkout" : "owner",
      action: "payment.verification.rate_limited", orderId: order.id,
      metadata: { source, proof_kind: proofKind, priority_rank: priorityRank,
        attempts_15m: Number(attempts.c), bank_verified: false }
    });
    return { http_status: 429, outcome: "rate_limited", code: "rate_limited",
      error: "Too many verification attempts for this order. Wait 15 minutes; " +
        "the notification (priority 1) can still confirm instantly.",
      retry_after_seconds: 900, proof_kind: proofKind,
      priority_rank: priorityRank, order_id: order.id,
      order_status: order.status, bank_verified: false };
  }
  if (!["pending", "observed_paid"].includes(order.status)) {
    return review("review", "order_" + order.status, 409, {
      code: "invalid_state",
      error: "Order cannot accept UTR/screenshot verification in status " + order.status
    });
  }
  if (parseDbTime(order.expires_at) <= Date.now()) {
    return review("review", "order_expired", 410, {
      code: "order_expired",
      error: "Order has expired; UTR/screenshot verification refused and sent to owner review"
    });
  }
  if (effectiveAmount === null) {
    return review("review",
      proofKind === "screenshot" ? "screenshot_amount_not_readable" : "amount_required",
      422, {
        code: "amount_required",
        error: proofKind === "screenshot"
          ? "Screenshot OCR could not read the exact amount; sent to review. " +
            "Paste the UTR + exact amount (priority 2) instead."
          : "Exact paid amount is required with the UTR (priority 2)"
      });
  }
  if (claimedAmount !== null && extractedAmount !== null &&
      claimedAmount !== extractedAmount) {
    return review("amount_mismatch", "claimed_vs_extracted_amount_mismatch", 422, {
      code: "amount_mismatch", amount_mismatch: true, suspicious: true,
      error: "Typed amount and screenshot amount differ; sent to suspicious review"
    });
  }
  if (effectiveAmount !== Number(order.payable_amount_minor)) {
    return review("amount_mismatch", "amount_mismatch", 422, {
      code: "amount_mismatch", amount_mismatch: true,
      error: "Paid amount does not match the order exact amount; sent to owner review"
    });
  }
  if (!isValidUtr12(utr)) {
    return review("invalid", "utr_not_12_digits", 400, {
      code: "invalid_utr",
      error: "UTR must be exactly 12 digits (priority 2, only if notification failed)"
    });
  }
  if (payeeMatch === false) {
    return review("payee_mismatch", "payee_mismatch", 422, {
      code: "payee_mismatch", suspicious: true,
      error: "Payee UPI ID/name does not match this order; sent to suspicious review"
    });
  }
  if (proofKind === "screenshot" && payeeMatch === null) {
    return review("review", "payee_not_readable", 202, {
      note: "Screenshot stored but payee could not be read by OCR; owner review " +
        "needed, or paste the UTR (priority 2). Bank verified: No."
    });
  }
  if (proofKind === "screenshot" && !ocrSuccess) {
    return review("review", "screenshot_success_not_readable", 202, {
      code: "success_not_readable", suspicious: true,
      note: "Screenshot OCR did not read a payment-success marker; fake/edited " +
        "screenshot risk — sent to review. Paste the UTR (priority 2) or wait " +
        "for the notification (priority 1). Bank verified: No."
    });
  }
  if (paidAt) {
    const paidMs = parseDbTime(paidAt);
    const createdMs = parseDbTime(order.created_at);
    const expiresMs = parseDbTime(order.expires_at);
    if (!Number.isFinite(paidMs) ||
        (Number.isFinite(createdMs) && paidMs < createdMs - 5 * 60000) ||
        paidMs > Date.now() + 5 * 60000 ||
        (Number.isFinite(expiresMs) && paidMs > expiresMs + 5 * 60000)) {
      return review("time_mismatch", "paid_at_outside_order_window", 422, {
        code: "time_mismatch", suspicious: true,
        error: "Payment time is outside this order's window; sent to suspicious review"
      });
    }
  }
  // Duplicate screenshot image (same SHA-256) already used to confirm
  // or attached to a different order: replay/fake-screenshot block.
  if (screenshotId) {
    const shot = await env.DB.prepare(
      "SELECT sha256_hex FROM owner_screenshot_proofs WHERE id=? AND merchant_id=? LIMIT 1"
    ).bind(screenshotId, merchantId).first().catch(() => null);
    if (shot?.sha256_hex) {
      const dupShot = await env.DB.prepare(
        `SELECT id,order_id,verification_status FROM owner_screenshot_proofs
          WHERE merchant_id=? AND sha256_hex=? AND id<>?
            AND (verification_status='auto_confirmed'
                 OR (order_id IS NOT NULL AND order_id<>?))
          ORDER BY created_at ASC LIMIT 1`
      ).bind(merchantId, shot.sha256_hex, screenshotId, order.id)
        .first().catch(() => null);
      if (dupShot) {
        return review("duplicate_screenshot", "duplicate_screenshot_image", 409, {
          code: "duplicate_screenshot", duplicate_screenshot: true, suspicious: true,
          error: "This exact screenshot image was already used; duplicate blocked " +
            "and sent to suspicious review"
        });
      }
    }
  }
  // Global duplicate UTR anywhere else blocks auto-confirm.
  const dup = await duplicateUtrOwner(env, merchantId, utrHash, { exceptOrderId: order.id });
  const dupOpenClaim = await env.DB.prepare(
    `SELECT id FROM owner_orders WHERE utr_hash=? AND id<>?
       AND status IN ('pending','observed_paid') LIMIT 1`
  ).bind(utrHash, order.id).first().catch(() => null);
  if (dup || dupOpenClaim) {
    return review("duplicate_utr", "duplicate_utr", 409, {
      code: "duplicate_utr", duplicate_utr: true, suspicious: true,
      error: "This UTR has already been used; duplicate blocked globally and " +
        "sent to suspicious review"
    });
  }
  if (!settings.auto_confirm_screenshot_utr_enabled) {
    return review("review", "auto_confirm_screenshot_utr_off", 202, {
      note: "UTR/screenshot recorded for owner review (auto-confirm toggle is OFF). " +
        "Notification priority 1 is unaffected. Bank verified: No."
    });
  }

  const result = await autoConfirmOrder(env, order, {
    source: "screenshot_utr", label: SCREENSHOT_UTR_LABEL,
    utrHash, utrMasked: maskUtr(utr),
    confirmedBy: "auto:screenshot_utr",
    fromStatuses: ["pending", "observed_paid"]
  });
  if (!result.confirmed) {
    return review("review", result.reason || "confirm_failed",
      result.reason === "duplicate_utr" ? 409 : 202, {
        code: result.reason || "review",
        error: "Verification recorded for owner review (" + (result.reason || "not confirmed") + ")"
      });
  }
  const verificationId = await record("auto_confirmed", "exact_amount_unique_utr_payee_matched");
  await env.DB.prepare(
    `INSERT INTO owner_evidence
       (id,merchant_id,source,amount_minor,direction,utr_hash,utr_masked,observed_at,order_id,outcome,detail_json)
     VALUES (?,?,?,?,?,'credit',?,?,?,?,'auto_confirmed',?)`
  ).bind(crypto.randomUUID(), merchantId, proofKind === "screenshot" ? "screenshot" : "utr_claim",
    Number(order.payable_amount_minor), utrHash, maskUtr(utr),
    paidAt || new Date().toISOString(), order.id,
    JSON.stringify({ verification_id: verificationId, label: SCREENSHOT_UTR_LABEL,
      payee_match: payeeMatch, ocr_engine: ocrEngine })).run().catch(() => {});
  await recordBankMatch(env, merchantId, {
    orderId: order.id, source: "screenshot_utr",
    amountMinor: Number(order.payable_amount_minor),
    utrHash, utrMasked: maskUtr(utr), status: "matched",
    detail: { verification_id: verificationId, label: SCREENSHOT_UTR_LABEL }
  }).catch(() => {});
  return {
    http_status: 200, outcome: "auto_confirmed", recorded: true,
    auto_confirmed: true, verification_id: verificationId,
    order_id: order.id, order_reference: order.reference,
    status: "confirmed", order_status: "confirmed",
    confirmation_label: SCREENSHOT_UTR_LABEL,
    utr_masked: maskUtr(utr), amount_minor: Number(order.payable_amount_minor),
    payee_match: payeeMatch, screenshot_id: screenshotId,
    proof_kind: proofKind, priority_rank: priorityRank,
    verification_priority: VERIFICATION_PRIORITY,
    webhook: result.webhook || null,
    bank_verified: false,
    note: SCREENSHOT_UTR_LABEL + ". Bank verified: No."
  };
}

/** Validate + normalise merchant-intent settings input. */
export function validateMerchantIntentInput(body, current) {
  const m = body?.merchant_intent && typeof body.merchant_intent === "object"
    ? body.merchant_intent : {};
  const pick = (flat, nested, fallback) =>
    body?.[flat] !== undefined ? body[flat]
      : m[nested] !== undefined ? m[nested] : fallback;
  const cur = current?.merchant_intent || {};
  const enabled = Boolean(pick("merchant_intent_enabled", "enabled", cur.enabled));
  const vpa = text(pick("merchant_vpa", "vpa", cur.vpa || ""), 128).toLowerCase() || null;
  const name = text(pick("merchant_name", "name", cur.name || ""), 100) || null;
  const mcc = text(pick("merchant_mcc", "mcc", cur.mcc || ""), 8) || null;
  const orgid = text(pick("merchant_orgid", "orgid", cur.orgid || ""), 40) || null;
  // Provider-issued only, owner-entered; never generated by PAYNEX.
  const sign = text(pick("merchant_sign", "sign", cur.sign || ""), 1100) || null;
  const providerRaw = text(pick("merchant_provider", "provider", cur.provider || ""), 30).toLowerCase();
  const provider = ["paytm", "phonepe", "gpay", "bharatpe", "other"].includes(providerRaw)
    ? providerRaw : providerRaw ? null : cur.provider || null;
  if (providerRaw && !provider) return { error: "merchant_provider must be paytm, phonepe, gpay, bharatpe or other" };
  if (vpa && !UPI_RE.test(vpa)) return { error: "merchant_vpa must be a valid UPI ID" };
  if (mcc && !MCC_RE.test(mcc)) return { error: "merchant_mcc must be the 4-digit merchant category code" };
  if (orgid && !ORGID_RE.test(orgid)) return { error: "merchant_orgid is invalid" };
  if (sign && !SIGN_RE.test(sign)) return { error: "merchant_sign is invalid (paste it exactly as your provider issued it, or leave it blank)" };
  if (enabled && (!vpa || !name || !mcc)) {
    return { error: "Merchant Intent Mode needs merchant VPA, merchant name and 4-digit MCC before it can be enabled (orgid recommended)" };
  }
  const identityChanged = vpa !== (cur.vpa || null) || name !== (cur.name || null) ||
    mcc !== (cur.mcc || null) || orgid !== (cur.orgid || null) ||
    sign !== (cur.sign || null);
  const attested = pick("merchant_verified_attested", "verified_attested", undefined);
  return {
    enabled, vpa, name, mcc, orgid, sign, provider,
    identity_changed: identityChanged,
    // Owner attestation only; changing identity clears it unless the
    // owner re-attests in the same save.
    verified_at: attested === true ? new Date().toISOString()
      : attested === false || identityChanged ? null : cur.verified_at || null,
    last_test_at: identityChanged ? null : cur.last_test_at || null,
    last_test_status: identityChanged ? null : cur.last_test_status || null
  };
}

/** Owner-reported per-app intent test matrix (personal first). */
export async function getIntentTestMatrix(env, merchantId, collectionMode = null) {
  const rows = await env.DB.prepare(
    `SELECT app_package,app_label,status,amount_minor,reference,collection_mode,created_at
       FROM owner_intent_tests WHERE merchant_id=?
       ${collectionMode ? "AND collection_mode=?" : ""}
      ORDER BY created_at DESC LIMIT 500`
  ).bind(...(collectionMode ? [merchantId, collectionMode] : [merchantId]))
    .all().catch(() => ({ results: [] }));
  return { ...summarizeIntentTests(rows.results || []), tests: rows.results || [] };
}

async function isTrustedPackage(env, merchantId, settings, sourcePackage) {
  if (!sourcePackage) return false;
  if ((settings.trusted_notification_packages || []).includes(sourcePackage)) return true;
  try {
    const rule = await env.DB.prepare(
      `SELECT id FROM owner_parser_rules
        WHERE merchant_id=? AND source_package=? AND enabled=1 AND trusted=1 LIMIT 1`
    ).bind(merchantId, sourcePackage).first();
    return Boolean(rule);
  } catch { return false; }
}

/**
 * Core evidence ingest. Sources: localproof_notification / notification
 * (trusted-package auto-confirm eligible), sms, screenshot, manual,
 * bank_statement. Everything except a qualifying trusted notification
 * is observed-review at most.
 */
export async function ingestEvidence(env, merchantId, input = {}) {
  const rawSource = text(input.source || "manual", 40) || "manual";
  const source = rawSource === "notification_listener" ? "localproof_notification" : rawSource;
  const sourcePackage = text(input.source_package || input.app_package || "", 180) || null;
  const appLabel = text(input.app_label || "", 80) || null;
  const amountMinor = Number(input.amount_minor);
  const direction = ["credit", "debit", "unknown"].includes(input.direction)
    ? input.direction : "credit";
  const rawUtr = text(input.utr || "", 30).toUpperCase();
  const utrHash = input.utr_hash || (rawUtr ? await sha256Hex(rawUtr) : null);
  const utrMasked = input.utr_masked || (rawUtr ? maskUtr(rawUtr) : null);
  const observedAt = input.observed_at || new Date().toISOString();
  const observedMs = parseDbTime(observedAt);
  const hintOrderId = text(input.order_id || "", 64) || null;
  const evidenceId = crypto.randomUUID();
  const settings = await getOwnerSettings(env, merchantId);
  const notificationSource = ["localproof_notification", "notification"].includes(source);
  const trusted = notificationSource && settings.auto_confirm_notification_enabled &&
    input.auto_confirm !== false &&
    await isTrustedPackage(env, merchantId, settings, sourcePackage);

  const finish = async (outcome, extra = {}) => {
    await env.DB.prepare(
      `INSERT INTO owner_evidence
         (id,merchant_id,source,source_package,app_label,device_id,amount_minor,direction,
          utr_hash,utr_masked,observed_at,order_id,unmatched_credit_id,outcome,duplicate_utr,detail_json)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).bind(evidenceId, merchantId, source, sourcePackage, appLabel,
      text(input.device_id || "", 64) || null,
      Number.isSafeInteger(amountMinor) ? amountMinor : null, direction,
      utrHash, utrMasked, observedAt, extra.order_id || hintOrderId,
      extra.unmatched_credit_id || null, outcome, extra.duplicate_utr ? 1 : 0,
      JSON.stringify({ trusted_package: trusted, ...(extra.detail || {}) })).run().catch(() => {});
    const { status: httpStatus, ...rest } = extra;
    // Always tell the client WHICH order and WHY, so device diagnostics
    // can show "auto_confirmed PNX... (exact_amount_newest_pending_no_utr)"
    // instead of an anonymous outcome the owner cannot tie to the order
    // on screen (device failure 2027-01-02).
    let orderReference = rest.order_reference || null;
    const outcomeOrderId = rest.order_id || hintOrderId;
    if (!orderReference && outcomeOrderId) {
      const row = await env.DB.prepare(
        "SELECT reference FROM owner_orders WHERE id=? AND merchant_id=? LIMIT 1"
      ).bind(outcomeOrderId, merchantId).first().catch(() => null);
      orderReference = row?.reference || null;
    }
    const reason = rest.reason || rest.auto_confirm_reason ||
      extra.detail?.reason || rest.code ||
      (outcome === "unmatched" ? "no_matching_order" : outcome);
    await auditVerification(env, merchantId, {
      actor: notificationSource ? "notification" : "system",
      action: "payment.evidence." + outcome,
      orderId: outcomeOrderId || null,
      metadata: { source, source_package: sourcePackage, trusted_package: trusted,
        priority_rank: notificationSource ? 1 : null, reason,
        amount_minor: Number.isSafeInteger(amountMinor) ? amountMinor : null,
        utr_masked: utrMasked, evidence_id: evidenceId, bank_verified: false }
    });
    return {
      evidence_id: evidenceId, outcome, reason, source, trusted_package: trusted,
      order_reference: orderReference,
      auto_confirm_enabled: settings.auto_confirm_notification_enabled,
      status: rest.order_status || outcome,
      http_status: httpStatus || 202,
      matched: ["auto_confirmed", "already_confirmed", "observed", "mismatch_review", "duplicate_notification"].includes(outcome),
      auto_confirmed: outcome === "auto_confirmed",
      already_confirmed: outcome === "already_confirmed",
      proof_kind: notificationSource ? "notification" : source,
      priority_rank: notificationSource ? 1 : null,
      verification_priority: VERIFICATION_PRIORITY,
      verification_waiting_copy: VERIFICATION_WAITING_COPY,
      bank_verified: false, ...rest
    };
  };

  if (!Number.isSafeInteger(amountMinor) || amountMinor < 1) {
    return finish("invalid_amount", { status: 400, error: "amount_minor must be positive integer paise", code: "invalid_amount" });
  }
  if (direction !== "credit") {
    return finish("ignored_non_credit", { status: 202, recorded: true });
  }
  if (input.test === true || input.sandbox === true) {
    return finish("sandbox_recorded", { status: 202, recorded: true, order_status: null });
  }
  // Time-window guard: a future-dated notification can never confirm.
  if (Number.isFinite(observedMs) && observedMs > Date.now() + 5 * 60000) {
    return finish("suspicious_review", {
      status: 422, recorded: true, suspicious: true,
      error: "Notification observed_at is in the future; suspicious review",
      code: "time_mismatch", detail: { reason: "observed_at_in_future" }
    });
  }
  // Payee guard when the parser supplied one (credit notifications
  // normally carry none — payee is the owner's own account).
  const notifPayeeVpa = text(input.payee_vpa || input.extracted_payee_vpa || "", 128) || null;
  const notifPayeeName = text(input.payee_name || input.extracted_payee_name || "", 100) || null;
  if (hintOrderId && (notifPayeeVpa || notifPayeeName)) {
    const hintedForPayee = await env.DB.prepare(
      "SELECT * FROM owner_orders WHERE id=? AND merchant_id=? LIMIT 1"
    ).bind(hintOrderId, merchantId).first().catch(() => null);
    if (hintedForPayee &&
        payeeMatches(hintedForPayee, { payeeVpa: notifPayeeVpa, payeeName: notifPayeeName }) === false) {
      return finish("suspicious_review", {
        status: 422, recorded: true, suspicious: true,
        order_id: hintedForPayee.id, order_status: hintedForPayee.status,
        error: "Notification payee does not match this order; suspicious review",
        code: "payee_mismatch", detail: { reason: "payee_mismatch" }
      });
    }
  }

  // Cross-proof exactly-once (priority 1 arriving late): the same
  // payment may already have confirmed by UTR (2) or screenshot (3)
  // while this notification was queued. It must NEVER create an
  // unmatched credit (which could auto-link a later order) or confirm
  // a second same-amount order, and never double-ledger/webhook.
  if (hintOrderId) {
    const hinted = await env.DB.prepare(
      "SELECT * FROM owner_orders WHERE id=? AND merchant_id=? LIMIT 1"
    ).bind(hintOrderId, merchantId).first().catch(() => null);
    if (hinted && hinted.status === "confirmed") {
      const samePayment = Number(hinted.payable_amount_minor) === amountMinor &&
        (!utrHash || !hinted.utr_hash || hinted.utr_hash === utrHash);
      if (samePayment) {
        return finish("already_confirmed", {
          status: 200, recorded: true, duplicate_proof: true,
          order_id: hinted.id, order_status: "confirmed",
          confirmation_label: hinted.confirmation_label || null,
          detail: { reason: "already_confirmed_earlier_proof" }
        });
      }
      await env.DB.prepare(
        "INSERT INTO owner_utr_reviews (id,merchant_id,order_id,utr_hash,reason,detail_json) VALUES (?,?,?,?,?,?)"
      ).bind(crypto.randomUUID(), merchantId, hinted.id,
        utrHash || await sha256Hex(evidenceId), "suspicious_already_confirmed",
        JSON.stringify({ suspicious: true, source, source_package: sourcePackage,
          utr_masked: utrMasked, expected_minor: Number(hinted.payable_amount_minor),
          claimed_minor: amountMinor, bank_verified: false })).run().catch(() => {});
      return finish("suspicious_review", {
        status: 409, recorded: true, suspicious: true, already_confirmed: true,
        order_id: hinted.id, order_status: "confirmed",
        confirmation_label: hinted.confirmation_label || null,
        error: "Order already confirmed; this notification does not match it — suspicious review",
        code: "already_confirmed_mismatch",
        detail: { reason: "already_confirmed_mismatch" }
      });
    }
  }
  if (utrHash && !hintOrderId) {
    const confirmedByUtr = await env.DB.prepare(
      `SELECT * FROM owner_orders WHERE utr_hash=? AND status='confirmed' LIMIT 1`
    ).bind(utrHash).first().catch(() => null);
    if (confirmedByUtr &&
        Number(confirmedByUtr.payable_amount_minor) === amountMinor) {
      return finish("already_confirmed", {
        status: 200, recorded: true, duplicate_proof: true,
        order_id: confirmedByUtr.id, order_status: "confirmed",
        confirmation_label: confirmedByUtr.confirmation_label || null,
        detail: { reason: "already_confirmed_same_utr" }
      });
    }
  }
  if (!utrHash && notificationSource && !hintOrderId && Number.isFinite(observedMs)) {
    // No-UTR notification for a payment already confirmed by UTR /
    // screenshot minutes ago (observed before that confirmation, or
    // within 2 minutes after it): same money, duplicate proof. A
    // genuinely later credit (observed well after) still matches its
    // own pending order normally.
    const recentRows = await env.DB.prepare(
      `SELECT * FROM owner_orders WHERE merchant_id=? AND status='confirmed'
         AND payable_amount_minor=? AND confirmation_source='screenshot_utr'
         AND datetime(confirmed_at) >= datetime('now','-30 minutes')
       ORDER BY datetime(confirmed_at) DESC LIMIT 5`
    ).bind(merchantId, amountMinor).all().catch(() => ({ results: [] }));
    const recent = (recentRows.results || []).find((row) => {
      const confirmedMs = parseDbTime(row.confirmed_at);
      const createdMs = parseDbTime(row.created_at);
      const expiresMs = parseDbTime(row.expires_at);
      return Number.isFinite(confirmedMs) &&
        observedMs >= confirmedMs - 15 * 60000 &&
        observedMs <= confirmedMs + 2 * 60000 &&
        (!Number.isFinite(createdMs) || createdMs <= observedMs) &&
        (!Number.isFinite(expiresMs) || observedMs < expiresMs);
    });
    if (recent) {
      return finish("already_confirmed", {
        status: 200, recorded: true, duplicate_proof: true,
        order_id: recent.id, order_status: "confirmed",
        confirmation_label: recent.confirmation_label || null,
        detail: { reason: "already_confirmed_cross_proof_no_utr_notification" }
      });
    }
  }

  // Duplicate UTR: flag + review, never auto-confirm.
  const dup = await duplicateUtrOwner(env, merchantId, utrHash, { exceptOrderId: hintOrderId });
  if (dup) {
    await env.DB.prepare(
      "INSERT INTO owner_utr_reviews (id,merchant_id,order_id,utr_hash,reason,detail_json) VALUES (?,?,?,?,'duplicate_utr',?)"
    ).bind(crypto.randomUUID(), merchantId, hintOrderId, utrHash,
      JSON.stringify({ source, source_package: sourcePackage, utr_masked: utrMasked, conflict: dup })).run().catch(() => {});
    let observedOrder = null;
    if (hintOrderId) {
      const hinted = await env.DB.prepare(
        "SELECT * FROM owner_orders WHERE id=? AND merchant_id=? LIMIT 1").bind(hintOrderId, merchantId).first().catch(() => null);
      if (hinted && hinted.status === "pending") {
        await markObserved(env, hinted, { observedAt });
        observedOrder = hinted.id;
      }
    }
    await recordBankMatch(env, merchantId, {
      orderId: hintOrderId, source: notificationSource ? "notification" : source,
      amountMinor, utrHash, utrMasked, status: "review",
      detail: { reason: "duplicate_utr" }
    });
    return finish("duplicate_utr", {
      status: 409, duplicate_utr: true, order_id: observedOrder || hintOrderId,
      error: "This UTR has already been used", code: "duplicate_utr"
    });
  }


  // Exact-notification idempotency (same package): the SAME posted
  // notification re-sent after a listener rescan / queue retry / process
  // death (local dedupe ledger lost) must never confirm a SECOND
  // same-amount order. Identity = package + amount + observed_at
  // (phone sends the original postTime with ms) + UTR hash. A genuinely
  // new credit has a new postTime, so same-app repeat credits still work.
  if (notificationSource && sourcePackage && input.observed_at) {
    const exactPrior = await env.DB.prepare(
      `SELECT id,order_id,outcome FROM owner_evidence
        WHERE merchant_id=? AND source_package=? AND amount_minor=?
          AND observed_at=? AND COALESCE(utr_hash,'')=COALESCE(?,'')
          AND source IN ('localproof_notification','notification')
          AND outcome IN ('auto_confirmed','observed','linked','unmatched','ambiguous_review')
        ORDER BY created_at ASC, rowid ASC LIMIT 1`
    ).bind(merchantId, sourcePackage, amountMinor, String(observedAt), utrHash)
      .first().catch(() => null);
    if (exactPrior) {
      return finish("duplicate_notification", {
        status: 202, recorded: true, duplicate: true, duplicate_notification: true,
        order_id: exactPrior.order_id || null, order_status: null,
        detail: {
          reason: "exact_notification_resend",
          duplicate_of_evidence_id: exactPrior.id,
          duplicate_of_outcome: exactPrior.outcome
        }
      });
    }
  }

  // Cross-app duplicate of the SAME credit (device evidence 2027-01-02:
  // Slice "UPI payment received! You've got \u20B91 ..." and Paytm
  // "Received \u20B91 ... Deposited in Slice ..." both notify one \u20B91
  // credit, neither carries a UTR). A no-UTR notification from a
  // DIFFERENT package, same exact amount, observed within 10 minutes of
  // an already-consumed (auto-confirmed / observed / linked) no-UTR
  // notification is the same money: record it as a duplicate and never
  // let it confirm or observe a second order. Same-package repeats are
  // NOT deduped here, so two real same-amount credits reported by the
  // same app can still each match an order.
  if (notificationSource && sourcePackage && Number.isFinite(observedMs)) {
    // Also covers one app reporting no UTR and another reporting the
    // UTR for the SAME credit (either direction): prior/current UTR
    // may be absent, but two different UTRs are distinct credits.
    const priorRows = await env.DB.prepare(
      `SELECT id,order_id,source_package,observed_at,outcome FROM owner_evidence
        WHERE merchant_id=? AND amount_minor=?
          AND (utr_hash IS NULL OR ? IS NULL)
          AND source IN ('localproof_notification','notification')
          AND outcome IN ('auto_confirmed','observed','linked','already_confirmed')
          AND source_package IS NOT NULL AND source_package<>?
        ORDER BY created_at DESC LIMIT 20`
    ).bind(merchantId, amountMinor, utrHash, sourcePackage).all().catch(() => ({ results: [] }));
    let prior = (priorRows.results || []).find((row) => {
      const priorMs = parseDbTime(row.observed_at);
      return Number.isFinite(priorMs) && Math.abs(observedMs - priorMs) <= 10 * 60 * 1000;
    }) || null;
    if (!prior) {
      // First report arrived before any order existed, then auto-linked
      // to a later order: its evidence outcome stayed 'unmatched', but
      // the credit is consumed, so the second app's report is still a
      // duplicate of the same money.
      const linkedRows = await env.DB.prepare(
        `SELECT e.id,e.order_id,e.source_package,e.observed_at,e.outcome,
                u.linked_order_id AS linked_order_id
           FROM owner_evidence e
           JOIN owner_unmatched_credits u ON u.evidence_id=e.id AND u.status='linked'
          WHERE e.merchant_id=? AND e.amount_minor=?
            AND (e.utr_hash IS NULL OR ? IS NULL)
            AND e.source IN ('localproof_notification','notification')
            AND e.source_package IS NOT NULL AND e.source_package<>?
          ORDER BY e.created_at DESC LIMIT 20`
      ).bind(merchantId, amountMinor, utrHash, sourcePackage).all().catch(() => ({ results: [] }));
      prior = (linkedRows.results || []).find((row) => {
        const priorMs = parseDbTime(row.observed_at);
        return Number.isFinite(priorMs) && Math.abs(observedMs - priorMs) <= 10 * 60 * 1000;
      }) || null;
      if (prior) prior = { ...prior, order_id: prior.linked_order_id || prior.order_id };
    }
    if (prior) {
      return finish("duplicate_notification", {
        status: 202, recorded: true, duplicate: true, duplicate_notification: true,
        order_id: prior.order_id || null, order_status: null,
        detail: {
          reason: "cross_app_duplicate_no_utr",
          duplicate_of_evidence_id: prior.id,
          duplicate_of_package: prior.source_package
        }
      });
    }
  }

  // Candidates: ONLY pending, live, unarchived orders still unexpired AT
  // observed_at (not at sync time, and never an expired order — device
  // 2027-01-02 10:43 IST: the expired 09:33 \u20B91 order was confirmed by
  // the 10:39 credit meant for the live 10:38 order). Ordering is by
  // parsed instant, newest first: created_at text ordering is unsafe
  // because the table mixes UTC-naive "YYYY-MM-DD HH:MM:SS" (stage-1)
  // with ISO-Z (gateway/grace), and "…T…" sorts above "… …" as text
  // whatever the actual time. datetime() normalises both in SQL, and
  // the JS re-filter/re-sort below is the authoritative check.
  const observedIso = Number.isFinite(observedMs)
    ? new Date(observedMs).toISOString() : new Date().toISOString();
  const candidatesRows = await env.DB.prepare(
    `SELECT rowid AS _rowid, * FROM owner_orders
      WHERE merchant_id=? AND COALESCE(mode,'live')='live' AND status='pending'
        AND archived_at IS NULL AND payable_amount_minor=?
        AND datetime(expires_at) > datetime(?)
      ORDER BY datetime(created_at) DESC, rowid DESC LIMIT 20`
  ).bind(merchantId, amountMinor, observedIso
  ).all().catch(() => ({ results: [] }));
  const liveAtObserved = (c) => {
    const expiresMs = parseDbTime(c.expires_at);
    const atMs = Number.isFinite(observedMs) ? observedMs : Date.now();
    return c.status === "pending" && (c.mode || "live") === "live" &&
      !c.archived_at && Number.isFinite(expiresMs) && expiresMs > atMs;
  };
  const byNewest = (a, b) =>
    (parseDbTime(b.created_at) - parseDbTime(a.created_at)) ||
    (Number(b._rowid || 0) - Number(a._rowid || 0));
  let candidates = (candidatesRows.results || []).filter(liveAtObserved).sort(byNewest);
  let hintUsable = false;

  // Hinted order with a different amount: mismatch -> observed review only.
  if (hintOrderId) {
    const hinted = await env.DB.prepare(
      "SELECT * FROM owner_orders WHERE id=? AND merchant_id=? LIMIT 1"
    ).bind(hintOrderId, merchantId).first().catch(() => null);
    if (!hinted) {
      return finish("order_not_found", { status: 404, error: "Order not found", code: "not_found" });
    }
    if (Number(hinted.payable_amount_minor) !== amountMinor) {
      await env.DB.prepare(
        "INSERT INTO owner_utr_reviews (id,merchant_id,order_id,utr_hash,reason,detail_json) VALUES (?,?,?,?,'amount_mismatch',?)"
      ).bind(crypto.randomUUID(), merchantId, hintOrderId, utrHash || await sha256Hex(evidenceId),
        JSON.stringify({ source, expected_minor: Number(hinted.payable_amount_minor), claimed_minor: amountMinor, utr_masked: utrMasked })).run().catch(() => {});
      if (hinted.status === "pending") await markObserved(env, hinted, { utrHash, utrMasked, observedAt });
      await recordBankMatch(env, merchantId, {
        orderId: hintOrderId, source: notificationSource ? "notification" : source,
        amountMinor, utrHash, utrMasked, status: "review", detail: { reason: "amount_mismatch" }
      });
      return finish("mismatch_review", {
        status: 202, order_id: hinted.id, order_status: "observed_paid",
        amount_mismatch: true, recorded: true
      });
    }
    // A hint is only honoured while that order is live at observed_at.
    // A stale hint (expired / confirmed / archived / test order, e.g.
    // the previously viewed order after a fresh one was created) must
    // never take the credit: fall back to newest-live candidate
    // selection so the current order confirms instead.
    if (liveAtObserved(hinted)) {
      hintUsable = true;
      candidates = [hinted];
    }
  }

  // No-UTR notification with several pending orders of the same exact
  // amount (e.g. repeated \u20B91 test orders): the credit belongs to the
  // NEWEST pending order created before the notification was observed.
  // Older same-amount orders stay pending for their own credits; an
  // order created after observed_at can never take this credit. With a
  // UTR the old rule stands: multiple candidates stay ambiguous review.
  let selectedByNewest = false;
  if (candidates.length >= 1 && !utrHash && !hintUsable && notificationSource) {
    const eligible = candidates
      .filter((c) => {
        const createdMs = parseDbTime(c.created_at);
        return Number.isFinite(observedMs) && Number.isFinite(createdMs) && createdMs <= observedMs;
      })
      .sort(byNewest);
    if (eligible.length > 0) {
      selectedByNewest = candidates.length > 1;
      candidates = [eligible[0]];
    } else {
      // Every same-amount order was created after this credit was
      // observed: it cannot belong to any of them -> unmatched inbox.
      candidates = [];
    }
  }


  if (candidates.length === 0) {
    const unmatchedId = crypto.randomUUID();
    await env.DB.prepare(
      `INSERT INTO owner_unmatched_credits
         (id,merchant_id,source,source_package,app_label,amount_minor,direction,utr_hash,utr_masked,observed_at,evidence_id,reason)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
    ).bind(unmatchedId, merchantId, source, sourcePackage, appLabel, amountMinor,
      direction, utrHash, utrMasked, observedAt, evidenceId, "no_matching_order").run().catch(() => {});
    await recordBankMatch(env, merchantId, {
      source: notificationSource ? "notification" : source, amountMinor, utrHash, utrMasked,
      status: "unmatched", detail: { unmatched_credit_id: unmatchedId }
    });
    return finish("unmatched", {
      status: 202, recorded: true, unmatched_credit_id: unmatchedId, order_status: null,
      detail: { reason: "no_matching_order", observed_at: observedAt,
        trusted_package: trusted,
        hint: "Reconcile runs on app open and periodically; a live exact-amount order will auto-link." }
    });
  }

  if (candidates.length > 1) {
    const unmatchedId = crypto.randomUUID();
    await env.DB.prepare(
      `INSERT INTO owner_unmatched_credits
         (id,merchant_id,source,source_package,app_label,amount_minor,direction,utr_hash,utr_masked,observed_at,evidence_id,candidate_order_ids_json,reason)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).bind(unmatchedId, merchantId, source, sourcePackage, appLabel, amountMinor,
      direction, utrHash, utrMasked, observedAt, evidenceId,
      JSON.stringify(candidates.map((c) => c.id)), "ambiguous_exact_amount").run().catch(() => {});
    await recordBankMatch(env, merchantId, {
      source: notificationSource ? "notification" : source, amountMinor, utrHash, utrMasked,
      status: "review", detail: { reason: "ambiguous", candidate_order_ids: candidates.map((c) => c.id) }
    });
    return finish("ambiguous_review", {
      status: 202, recorded: true, unmatched_credit_id: unmatchedId,
      candidate_order_ids: candidates.map((c) => c.id), order_status: null
    });
  }

  const order = candidates[0];
  // UTR already claimed on a different open order -> duplicate review.
  if (utrHash && order.utr_hash && order.utr_hash !== utrHash) {
    await env.DB.prepare(
      "INSERT INTO owner_utr_reviews (id,merchant_id,order_id,utr_hash,reason,detail_json) VALUES (?,?,?,?,'duplicate_utr',?)"
    ).bind(crypto.randomUUID(), merchantId, order.id, utrHash,
      JSON.stringify({ source, reason: "order_has_different_utr", utr_masked: utrMasked })).run().catch(() => {});
    await markObserved(env, order, { observedAt });
    return finish("duplicate_utr", {
      status: 409, duplicate_utr: true, order_id: order.id, order_status: "observed_paid",
      error: "Order already carries a different UTR", code: "duplicate_utr"
    });
  }
  if (utrHash) {
    const otherClaim = await env.DB.prepare(
      `SELECT id FROM owner_orders WHERE merchant_id=? AND utr_hash=? AND id<>?
         AND status IN ('pending','observed_paid') LIMIT 1`
    ).bind(merchantId, utrHash, order.id).first().catch(() => null);
    if (otherClaim) {
      await markObserved(env, order, { observedAt });
      return finish("duplicate_utr", {
        status: 409, duplicate_utr: true, order_id: order.id, order_status: "observed_paid",
        error: "This UTR is already claimed on another open order", code: "duplicate_utr"
      });
    }
  }

  // Auto-confirm eligibility (owner correction). Expiry is judged at
  // observed_at, not sync time: a notification queued offline still
  // confirms the order that was live when the credit landed.
  let autoEligible = false, autoReason = null;
  const expiresMs = parseDbTime(order.expires_at);
  const effectiveMs = Number.isFinite(observedMs) ? observedMs : Date.now();
  if (trusted && order.status === "pending" && (order.mode || "live") === "live" &&
      !order.archived_at && Number.isFinite(expiresMs) && effectiveMs < expiresMs) {
    if (utrHash) {
      autoEligible = true; autoReason = "exact_amount_unique_utr";
    } else {
      const createdMs = parseDbTime(order.created_at);
      const inWindow = Number.isFinite(observedMs) && Number.isFinite(createdMs) &&
        createdMs <= observedMs && observedMs < expiresMs;
      if (inWindow) {
        autoEligible = true;
        autoReason = Number(order.offset_paise || 0) > 0
          ? "exact_amount_unique_paise_time_window"
          : selectedByNewest
            ? "exact_amount_newest_pending_no_utr"
            : "exact_amount_no_utr_notification";
      }
    }
  }

  if (autoEligible) {
    const result = await autoConfirmOrder(env, order, { utrHash, utrMasked, eligibleAt: observedAt });
    if (result.confirmed) {
      await recordBankMatch(env, merchantId, {
        orderId: order.id, source: "notification", amountMinor, utrHash, utrMasked,
        status: "matched", detail: { auto_confirmed: true, reason: autoReason, label: AUTO_CONFIRM_LABEL }
      });
      return finish("auto_confirmed", {
        status: 201, recorded: true, order_id: order.id, order_status: "confirmed",
        confirmation_label: AUTO_CONFIRM_LABEL, confirmation_source: "localproof_notification",
        auto_confirm_reason: autoReason, webhook: result.webhook || null
      });
    }
    // Fall through to observed review if the confirm race was lost.
  }

  await markObserved(env, order, { utrHash, utrMasked, observedAt });
  await recordBankMatch(env, merchantId, {
    orderId: order.id, source: notificationSource ? "notification" : source,
    amountMinor, utrHash, utrMasked, status: "review",
    detail: { observed_only: true, trusted_package: trusted,
      note: "Not a bank tick until a proof confirms exactly once" }
  });
  return finish("observed", {
    status: 202, recorded: true, order_id: order.id, order_status: "observed_paid",
    detail: {
      reason: !notificationSource ? "observed_non_notification_source"
        : !settings.auto_confirm_notification_enabled ? "auto_confirm_off"
        : input.auto_confirm === false ? "auto_confirm_off_on_device"
        : !trusted ? "untrusted_package"
        : "observed_review"
    }
  });
}

/**
 * Unmatched auto-link: when a new live order is created, an earlier open
 * unmatched credit with the exact amount links to it. A trusted
 * notification credit (unique UTR, or no-UTR observed recently)
 * auto-confirms the new order; anything else becomes observed. A
 * Slice+Paytm cross-app pair for the same no-UTR credit counts as
 * ONE credit here, not two competing ones.
 */
export async function attemptAutoLinkUnmatched(env, order) {
  try {
    if (!order || (order.mode || "live") !== "live" || order.status !== "pending") return null;
    const rows = await env.DB.prepare(
      `SELECT * FROM owner_unmatched_credits
        WHERE merchant_id=? AND status='open' AND direction='credit' AND amount_minor=?
          AND datetime(created_at) >= datetime('now','-7 days')
        ORDER BY datetime(created_at) ASC, rowid ASC LIMIT 5`
    ).bind(order.merchant_id, Number(order.payable_amount_minor)).all();
    const open = rows.results || [];
    if (open.length === 0) return null;
    let credit = open[0];
    let duplicateCredits = [];
    if (open.length > 1) {
      // Only collapse when every extra is a cross-app duplicate of the
      // earliest credit: no UTR, notification source, different
      // package, observed within 10 minutes (Slice + Paytm pattern; one app may notify late on lock screen).
      const firstMs = parseDbTime(credit.observed_at || credit.created_at);
      const isDupPair = !credit.utr_hash &&
        ["localproof_notification", "notification"].includes(credit.source) &&
        open.slice(1).every((extra) => {
          const extraMs = parseDbTime(extra.observed_at || extra.created_at);
          return !extra.utr_hash &&
            ["localproof_notification", "notification"].includes(extra.source) &&
            extra.source_package && credit.source_package &&
            extra.source_package !== credit.source_package &&
            Number.isFinite(firstMs) && Number.isFinite(extraMs) &&
            Math.abs(extraMs - firstMs) <= 10 * 60 * 1000;
        });
      if (!isDupPair) return null;
      duplicateCredits = open.slice(1);
    }
    const settings = await getOwnerSettings(env, order.merchant_id);
    const notificationSource = ["localproof_notification", "notification"].includes(credit.source);
    const trusted = notificationSource && settings.auto_confirm_notification_enabled &&
      await isTrustedPackage(env, order.merchant_id, settings, credit.source_package);
    const dup = credit.utr_hash
      ? await duplicateUtrOwner(env, order.merchant_id, credit.utr_hash, { exceptOrderId: order.id })
      : null;
    let autoEligible = false;
    if (trusted && !dup) {
      if (credit.utr_hash) autoEligible = true;
      else {
        const observedMs = parseDbTime(credit.observed_at || credit.created_at);
        const recent = Number.isFinite(observedMs) && Date.now() - observedMs <= 60 * 60 * 1000 && observedMs - Date.now() <= 5 * 60 * 1000;
        if (recent) autoEligible = true;
      }
    }
    await env.DB.prepare(
      "UPDATE owner_unmatched_credits SET status='linked', linked_order_id=?, updated_at=datetime('now') WHERE id=? AND status='open'"
    ).bind(order.id, credit.id).run();
    for (const extra of duplicateCredits) {
      await env.DB.prepare(
        "UPDATE owner_unmatched_credits SET status='linked', linked_order_id=?, updated_at=datetime('now') WHERE id=? AND status='open'"
      ).bind(order.id, extra.id).run().catch(() => {});
    }
    if (autoEligible) {
      const result = await autoConfirmOrder(env, order, {
        utrHash: credit.utr_hash || null, utrMasked: credit.utr_masked || null
      });
      if (result.confirmed) {
        await recordBankMatch(env, order.merchant_id, {
          orderId: order.id, source: "notification", amountMinor: Number(order.payable_amount_minor),
          utrHash: credit.utr_hash || null, utrMasked: credit.utr_masked || null,
          status: "matched", detail: { auto_linked_unmatched_id: credit.id, label: AUTO_CONFIRM_LABEL }
        });
        return { linked: true, auto_confirmed: true, unmatched_credit_id: credit.id, order_status: "confirmed" };
      }
    }
    await markObserved(env, order, { utrHash: credit.utr_hash || null, utrMasked: credit.utr_masked || null });
    return { linked: true, auto_confirmed: false, unmatched_credit_id: credit.id, order_status: "observed_paid" };
  } catch {
    return null;
  }
}

/**
 * Permanent self-healing reconcile (2027-01-02 13:48 IST failure:
 * other person paid Rs1, Slice + Paytm notifications arrived, order
 * expiring 14:47 stayed pending). Called on app open/foreground, by
 * the periodic Android worker, and before the unmatched list is read.
 *
 * For every OPEN unmatched credit and every observed_paid order backed
 * by trusted notification evidence, re-run matching against the orders
 * that exist NOW:
 *  - candidate = pending/observed_paid, live, unarchived, exact amount,
 *    created before the credit was observed (+5 min clock skew) and
 *    unexpired at observed_at; newest such order wins. Fallback (same
 *    rule as attemptAutoLinkUnmatched): a credit observed in the last
 *    60 minutes may link the newest live order created just after it
 *    (payer paid, owner created the order moments later).
 *  - trusted notification + auto-confirm ON -> auto-confirm (label
 *    "Auto-confirmed Notification matched", bank_verified=false).
 *  - Slice+Paytm cross-app duplicates of one no-UTR credit (different
 *    package, <=10 min apart) link together to the same order and
 *    never confirm a second order.
 *  - anything that still cannot link stays open WITH a reason, so
 *    diagnostics can say exactly why instead of silent pending.
 * Idempotent: linked credits leave 'open', confirmed orders leave
 * pending/observed_paid, so repeat runs are no-ops.
 */
export async function reconcileUnmatched(env, merchantId) {
  const result = {
    checked: 0, confirmed: [], linked_observed: [], still_open: [],
    bank_verified: false
  };
  const settings = await getOwnerSettings(env, merchantId);
  const byNewest = (a, b) =>
    (parseDbTime(b.created_at) - parseDbTime(a.created_at)) ||
    (Number(b._rowid || 0) - Number(a._rowid || 0));

  // 1) observed_paid orders with trusted notification evidence that
  //    only observed at ingest time (package was untrusted then, or
  //    auto-confirm was off then): upgrade to confirmed now.
  if (settings.auto_confirm_notification_enabled) {
    const observedRows = await env.DB.prepare(
      `SELECT e.id AS evidence_id, e.source_package, e.observed_at AS ev_observed_at,
              e.utr_hash AS ev_utr_hash, e.utr_masked AS ev_utr_masked, o.*
         FROM owner_evidence e
         JOIN owner_orders o ON o.id = e.order_id AND o.merchant_id = e.merchant_id
        WHERE e.merchant_id=? AND e.outcome='observed'
          AND e.source IN ('localproof_notification','notification')
          AND o.status='observed_paid' AND COALESCE(o.mode,'live')='live'
          AND o.archived_at IS NULL
        ORDER BY e.created_at DESC LIMIT 50`
    ).bind(merchantId).all().catch(() => ({ results: [] }));
    for (const row of observedRows.results || []) {
      if (!await isTrustedPackage(env, merchantId, settings, row.source_package)) continue;
      const dup = row.ev_utr_hash
        ? await duplicateUtrOwner(env, merchantId, row.ev_utr_hash, { exceptOrderId: row.id })
        : null;
      if (dup) continue;
      const conf = await autoConfirmOrder(env, row, {
        utrHash: row.ev_utr_hash || null, utrMasked: row.ev_utr_masked || null,
        eligibleAt: row.ev_observed_at, fromStatuses: ["observed_paid"]
      });
      if (conf.confirmed) {
        result.confirmed.push({
          order_id: row.id, order_reference: row.reference || null,
          amount_minor: Number(row.payable_amount_minor),
          reason: "reconcile_observed_trusted_notification"
        });
      }
    }
  }

  // 2) Open unmatched credits.
  const creditRows = await env.DB.prepare(
    `SELECT rowid AS _rowid, * FROM owner_unmatched_credits
      WHERE merchant_id=? AND status='open' AND direction='credit'
        AND datetime(created_at) >= datetime('now','-7 days')
      ORDER BY datetime(created_at) ASC, rowid ASC LIMIT 50`
  ).bind(merchantId).all().catch(() => ({ results: [] }));
  const credits = creditRows.results || [];
  const consumed = new Set();
  for (const credit of credits) {
    if (consumed.has(credit.id)) continue;
    result.checked++;
    // Ambiguous (UTR + several exact-amount candidates) stays owner
    // review by the owner's own rule; reconcile reports it, never
    // silently picks one. No-UTR credits use the newest-live rule.
    if (credit.reason === "ambiguous_exact_amount") {
      result.still_open.push({
        unmatched_id: credit.id, amount_minor: Number(credit.amount_minor),
        reason: "ambiguous_exact_amount_manual_review"
      });
      continue;
    }
    const observedMs = parseDbTime(credit.observed_at || credit.created_at);
    const notificationSource =
      ["localproof_notification", "notification"].includes(credit.source);
    const trusted = notificationSource &&
      settings.auto_confirm_notification_enabled &&
      await isTrustedPackage(env, merchantId, settings, credit.source_package);
    const dup = credit.utr_hash
      ? await duplicateUtrOwner(env, merchantId, credit.utr_hash)
      : null;

    const orderRows = await env.DB.prepare(
      `SELECT rowid AS _rowid, * FROM owner_orders
        WHERE merchant_id=? AND COALESCE(mode,'live')='live'
          AND status IN ('pending','observed_paid') AND archived_at IS NULL
          AND payable_amount_minor=?
        ORDER BY datetime(created_at) DESC, rowid DESC LIMIT 20`
    ).bind(merchantId, Number(credit.amount_minor)).all().catch(() => ({ results: [] }));
    const orders = (orderRows.results || []).sort(byNewest);
    const liveAtObserved = orders.filter((o) => {
      const createdMs = parseDbTime(o.created_at);
      const expiresMs = parseDbTime(o.expires_at);
      return Number.isFinite(observedMs) && Number.isFinite(createdMs) &&
        Number.isFinite(expiresMs) &&
        createdMs <= observedMs + 5 * 60 * 1000 && expiresMs > observedMs;
    });
    let order = liveAtObserved[0] || null;
    let reason = "reconcile_newest_live_at_observed";
    if (!order && Number.isFinite(observedMs) &&
        Date.now() - observedMs <= 60 * 60 * 1000 && observedMs - Date.now() <= 5 * 60 * 1000) {
      // Credit landed moments before the order was created.
      order = orders.find((o) => parseDbTime(o.expires_at) > Date.now()) || null;
      if (order) reason = "reconcile_recent_credit_newest_live_order";
    }
    if (!order) {
      result.still_open.push({
        unmatched_id: credit.id, amount_minor: Number(credit.amount_minor),
        source_package: credit.source_package || null,
        observed_at: credit.observed_at || null,
        reason: orders.length === 0 ? "no_live_exact_amount_order"
          : "no_order_live_at_observed_at"
      });
      continue;
    }
    if (dup) {
      result.still_open.push({
        unmatched_id: credit.id, amount_minor: Number(credit.amount_minor),
        reason: "duplicate_utr"
      });
      continue;
    }
    // Claim the credit (and its cross-app duplicate) before confirming,
    // so a concurrent reconcile cannot double-link it.
    const claim = await env.DB.prepare(
      "UPDATE owner_unmatched_credits SET status='linked', linked_order_id=?, updated_at=datetime('now') WHERE id=? AND status='open'"
    ).bind(order.id, credit.id).run().catch(() => ({ meta: { changes: 0 } }));
    if (Number(claim.meta?.changes || 0) !== 1) continue;
    consumed.add(credit.id);
    if (!credit.utr_hash && notificationSource) {
      for (const extra of credits) {
        if (extra.id === credit.id || consumed.has(extra.id)) continue;
        const extraMs = parseDbTime(extra.observed_at || extra.created_at);
        if (!extra.utr_hash &&
            Number(extra.amount_minor) === Number(credit.amount_minor) &&
            ["localproof_notification", "notification"].includes(extra.source) &&
            extra.source_package && credit.source_package &&
            extra.source_package !== credit.source_package &&
            Number.isFinite(observedMs) && Number.isFinite(extraMs) &&
            Math.abs(extraMs - observedMs) <= 10 * 60 * 1000) {
          await env.DB.prepare(
            "UPDATE owner_unmatched_credits SET status='linked', linked_order_id=?, updated_at=datetime('now') WHERE id=? AND status='open'"
          ).bind(order.id, extra.id).run().catch(() => {});
          consumed.add(extra.id);
        }
      }
    }
    if (trusted) {
      const conf = await autoConfirmOrder(env, order, {
        utrHash: credit.utr_hash || null, utrMasked: credit.utr_masked || null,
        eligibleAt: credit.observed_at || credit.created_at,
        fromStatuses: ["pending", "observed_paid"]
      });
      if (conf.confirmed) {
        await recordBankMatch(env, merchantId, {
          orderId: order.id, source: "notification",
          amountMinor: Number(credit.amount_minor),
          utrHash: credit.utr_hash || null, utrMasked: credit.utr_masked || null,
          status: "matched",
          detail: { auto_linked_unmatched_id: credit.id, reason, label: AUTO_CONFIRM_LABEL }
        });
        result.confirmed.push({
          unmatched_id: credit.id, order_id: order.id,
          order_reference: order.reference || null,
          amount_minor: Number(credit.amount_minor), reason
        });
        continue;
      }
    }
    if (order.status === "pending") {
      await markObserved(env, order, {
        utrHash: credit.utr_hash || null, utrMasked: credit.utr_masked || null,
        observedAt: credit.observed_at || credit.created_at
      });
    }
    result.linked_observed.push({
      unmatched_id: credit.id, order_id: order.id,
      order_reference: order.reference || null,
      amount_minor: Number(credit.amount_minor),
      reason: !notificationSource ? "observed_non_notification_source"
        : !settings.auto_confirm_notification_enabled ? "auto_confirm_off"
        : "untrusted_package"
    });
  }
  return result;
}

// ------------------------------------------------------------- CSV / PDF
function parseCsv(textValue) {
  const rows = [];
  let row = [], field = "", quoted = false;
  const s = String(textValue || "");
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(field); field = ""; }
    else if (ch === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
    else if (ch !== "\r") field += ch;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((c) => String(c).trim() !== ""));
}
function csvEscape(value) {
  const s = String(value ?? "");
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function buildPdf(lines, title = "PAYNEX export") {
  const escPdf = (s) => String(s ?? "").replace(/[^\x20-\x7E]/g, "?")
    .replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  const perPage = 45;
  const pages = [];
  for (let i = 0; i < Math.max(1, lines.length); i += perPage) {
    pages.push(lines.slice(i, i + perPage));
  }
  const objects = [];
  const addObject = (body) => { objects.push(body); return objects.length; };
  const fontId = addObject("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const pageIds = [];
  for (const pageLines of pages) {
    const content = ["BT /F1 16 Tf 40 800 Td (" + escPdf(title) + ") Tj ET",
      "BT /F1 10 Tf 40 770 Td 14 TL " +
      pageLines.map((l) => "(" + escPdf(l) + ") Tj T*").join(" ") + " ET"].join("\n");
    const contentId = addObject(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    const pageId = addObject(
      `<< /Type /Page /Parent PAGES_ID 0 R /MediaBox [0 0 595 842] ` +
      `/Contents ${contentId} 0 R /Resources << /Font << /F1 ${fontId} 0 R >> >> >>`);
    pageIds.push(pageId);
  }
  const pagesId = addObject(
    `<< /Type /Pages /Kids [${pageIds.map((id) => id + " 0 R").join(" ")}] /Count ${pageIds.length} >>`);
  const catalogId = addObject(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((body, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${body.replaceAll("PAGES_ID", String(pagesId))}\nendobj\n`;
  });
  const xrefAt = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += String(offsets[i]).padStart(10, "0") + " 00000 n \n";
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return pdf;
}

// ------------------------------------------------------------ HTTP handler
async function requireOwnerSession(request, env, json, origin) {
  const authz = String(request.headers.get("authorization") || "");
  if (request.headers.get("x-api-key") || /^Bearer (pk|sk|pn)_/i.test(authz)) {
    return { ok: false, response: json(
      { error: "Owner session required; API keys cannot access owner endpoints", code: "owner_only" }, 403, origin) };
  }
  const session = await verifyNativeOwnerAccess(request, env);
  if (!session) {
    return { ok: false, response: json(
      { error: "Owner authentication required", code: "unauthenticated" }, 401, origin) };
  }
  return { ok: true, session };
}
function orderView(row) {
  if (!row) return null;
  const { checkout_token_hash, utr_hash, ...rest } = row;
  void checkout_token_hash; void utr_hash;
  return {
    ...rest,
    base_amount_minor: Number(row.base_amount_minor),
    offset_paise: Number(row.offset_paise || 0),
    payable_amount_minor: Number(row.payable_amount_minor),
    amount_minor: Number(row.payable_amount_minor),
    archived: Boolean(row.archived_at),
    bank_verified: false
  };
}
async function getProfileRow(env) {
  return env.DB.prepare("SELECT * FROM owner_profile WHERE id='owner' LIMIT 1").first().catch(() => null);
}
function dateRange(url) {
  const from = text(url.searchParams.get("from") || "", 40) || null;
  const to = text(url.searchParams.get("to") || "", 40) || null;
  return { from, to };
}
function rangeClause(column, from, to, args) {
  let clause = "";
  if (from) { clause += ` AND datetime(${column}) >= datetime(?)`; args.push(from); }
  if (to) { clause += ` AND datetime(${column}) <= datetime(?)`; args.push(to); }
  return clause;
}

/**
 * Store a payment screenshot (owner app or checkout upload) with magic
 * -byte + size validation. Extracted OCR fields are stored when the
 * client supplies them (owner-app ML Kit); the server does no OCR.
 * Returns { ok:true, screenshot:{...} } or { ok:false, status, code, error }.
 */
export async function storeScreenshotProof(env, merchantId, orderId, body = {}, source = "owner") {
  const contentType = text(body.content_type || "", 60).toLowerCase();
  if (!["image/png", "image/jpeg", "image/webp"].includes(contentType)) {
    return { ok: false, status: 415, code: "unsupported_media_type",
      error: "content_type must be image/png, image/jpeg or image/webp" };
  }
  const b64 = String(body.data_base64 || "").replace(/\s/g, "")
    .replace(/^data:[^;]+;base64,/, "");
  if (!b64 || b64.length > Math.ceil(SCREENSHOT_MAX_BYTES * 4 / 3) + 8 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) {
    return { ok: false, status: 413, code: "screenshot_too_large",
      error: `data_base64 must decode to at most ${SCREENSHOT_MAX_BYTES} bytes` };
  }
  let bytes;
  try { bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)); }
  catch { return { ok: false, status: 400, code: "invalid_base64", error: "data_base64 is not valid base64" }; }
  if (bytes.length < 8 || bytes.length > SCREENSHOT_MAX_BYTES) {
    return { ok: false, status: 413, code: "screenshot_too_large",
      error: `Screenshot must be 8..${SCREENSHOT_MAX_BYTES} bytes` };
  }
  const magicOk =
    (contentType === "image/png" && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) ||
    (contentType === "image/jpeg" && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) ||
    (contentType === "image/webp" && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50);
  if (!magicOk) {
    return { ok: false, status: 415, code: "unsupported_media_type",
      error: "File content does not match the declared image type" };
  }
  const digest = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))]
    .map((b) => b.toString(16).padStart(2, "0")).join("");
  // Replay idempotency: identical image for the same order returns
  // the existing proof row instead of storing duplicates.
  if (orderId) {
    const existing = await env.DB.prepare(
      `SELECT id,order_id,content_type,size_bytes,sha256_hex,source
         FROM owner_screenshot_proofs
        WHERE merchant_id=? AND order_id=? AND sha256_hex=?
        ORDER BY created_at ASC LIMIT 1`
    ).bind(merchantId, orderId, digest).first().catch(() => null);
    if (existing) {
      return { ok: true, duplicate: true,
        screenshot: { ...existing, source: existing.source || source } };
    }
    // Upload rate limit per order (fake-screenshot / storage abuse).
    const uploads = await env.DB.prepare(
      `SELECT COUNT(*) AS c FROM owner_screenshot_proofs
        WHERE merchant_id=? AND order_id=?
          AND datetime(created_at) >= datetime('now','-60 minutes')`
    ).bind(merchantId, orderId).first().catch(() => null);
    if (uploads && Number(uploads.c) >= 10) {
      return { ok: false, status: 429, code: "rate_limited",
        error: "Too many screenshot uploads for this order. Wait an hour; " +
          "notification (priority 1) or UTR (priority 2) can still confirm." };
    }
  }
  const ocr = body.ocr_text ? extractOcrFields(body.ocr_text) : null;
  const utr = normalizeUtr(body.utr || ocr?.utr || "");
  const claimed = body.claimed_amount_minor ?? body.amount_minor ?? ocr?.amount_minor;
  const claimedMinor = Number.isSafeInteger(Number(claimed)) && Number(claimed) > 0
    ? Number(claimed) : null;
  const id = crypto.randomUUID();
  const filename = text(body.filename || "screenshot", 120).replace(/[^A-Za-z0-9._-]/g, "_");
  try {
    await env.DB.prepare(
      `INSERT INTO owner_screenshot_proofs
         (id,merchant_id,order_id,filename,content_type,size_bytes,sha256_hex,data_base64,note,
          claimed_amount_minor,utr_masked,source,utr_hash,extracted_amount_minor,
          extracted_payee_vpa,extracted_payee_name,extracted_paid_at,ocr_engine,verification_status)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).bind(id, merchantId, orderId, filename, contentType, bytes.length, digest, b64,
      text(body.note || "", 500) || null, claimedMinor,
      utr ? maskUtr(utr) : null, source,
      utr ? await sha256Hex(utr) : null,
      ocr?.amount_minor ?? claimedMinor,
      text(body.payee_vpa || body.extracted_payee_vpa || ocr?.payee_vpa || "", 128) || null,
      text(body.payee_name || body.extracted_payee_name || ocr?.payee_name || "", 100) || null,
      text(body.paid_at || body.extracted_paid_at || ocr?.paid_at || "", 40) || null,
      text(body.ocr_engine || (ocr ? "client_text" : ""), 40) || null,
      "stored").run();
  } catch (err) {
    if (!isSchemaMissing(err)) throw err;
    // Pre-0047 schema: store with the original columns only.
    await env.DB.prepare(
      `INSERT INTO owner_screenshot_proofs
         (id,merchant_id,order_id,filename,content_type,size_bytes,sha256_hex,data_base64,note,claimed_amount_minor,utr_masked)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`
    ).bind(id, merchantId, orderId, filename, contentType, bytes.length, digest, b64,
      text(body.note || "", 500) || null, claimedMinor,
      utr ? maskUtr(utr) : null).run();
  }
  return { ok: true, screenshot: { id, order_id: orderId, content_type: contentType,
    size_bytes: bytes.length, sha256_hex: digest, source } };
}

export async function handleOwnerMasterRequest(request, env, origin, json, opts = {}) {
  const url = new URL(request.url);
  let path = url.pathname;
  if (path.startsWith("/api/v1/owner/master/")) {
    path = "/api/v1/owner/" + path.slice("/api/v1/owner/master/".length);
  }
  if (!path.startsWith("/api/v1/owner/")) return null;
  if (path.startsWith("/api/v1/owner/gateway/") &&
      !path.startsWith("/api/v1/owner/gateway/webhook-logs")) return null;
  let sub = path.slice("/api/v1/owner/".length);
  // Android client aliases -> canonical master routes.
  const aliasMap = {
    "collection/pause": "pause",
    "developer/idempotency": "idempotency",
    "local-proof/evidence": "localproof/evidence",
    "local-proof/reconcile": "localproof/reconcile",
    "local-proof/status": "localproof/status",
    "gateway/webhook-logs": "webhook-logs",
    "devices": "localproof/devices"
  };
  if (aliasMap[sub]) sub = aliasMap[sub];
  sub = sub
    .replace(/^gateway\/webhook-logs\//, "webhook-logs/")
    .replace(/^unmatched\/([A-Za-z0-9-]{8,64})\/match$/, "unmatched/$1/link")
    .replace(/^orders\/([A-Za-z0-9-]{8,64})\/extend$/, "orders/$1/grace-extend")
    .replace(/^orders\/([A-Za-z0-9-]{8,64})\/dispute$/, "orders/$1/dispute-notes")
    .replace(/^orders\/([A-Za-z0-9-]{8,64})\/accept-flag$/, "orders/$1/mismatch/accept");
  const method = request.method;
  const startedAt = Date.now();

  // Master-owned route test (stage-1 owned paths fall through untouched).
  const orderAction = sub.match(/^orders\/([A-Za-z0-9-]{8,64})\/(archive|unarchive|grace-extend|mismatch\/accept|dispute-notes|screenshot|screenshots|tags|verify-payment|verify-screenshot)(?:\/(.+))?$/);
  const owned =
    ["home", "home/summary", "settings", "pause", "unmatched", "customers",
     "money/analytics", "analytics", "expenses", "refunds", "adjustments",
     "tags", "export.csv", "export.pdf", "export", "upi-accounts",
     "telegram", "telegram/test", "health/ping", "hmac/test", "webhook-logs",
     "api-logs", "idempotency", "playground", "diagnostics",
     "localproof/evidence", "localproof/reconcile", "localproof/devices", "localproof/evidence/list",
     "parser-rules", "parser-rules/test", "bank-match", "bank-match/import-csv",
     "sweep/reminders", "sweep/run", "utr-reviews", "verify-utr", "verify-payment",
     "verifications", "merchant-intent", "merchant-intent/test",
     "merchant-intent/test-result", "merchant-intent/import-qr",
     "intent-tests", "sandbox",
     "telegram/notify", "localproof/status", "ledger/entries"].includes(sub) ||
    (sub === "orders" && method === "GET") ||
    Boolean(orderAction) ||
    /^unmatched\/[A-Za-z0-9-]{8,64}\/(link|dismiss)$/.test(sub) ||
    /^customers\/[^/]+(\/(vip|block|unblock|flags))?$/.test(sub) ||
    /^devices\/[A-Za-z0-9-]{8,64}$/.test(sub) && method === "DELETE" ||
    /^ledger\/entries\/[A-Za-z0-9-]{8,64}$/.test(sub) && method === "PATCH" ||
    /^expenses\/[A-Za-z0-9-]{8,64}$/.test(sub) ||
    /^refunds\/[A-Za-z0-9-]{8,64}$/.test(sub) ||
    /^tags\/[A-Za-z0-9-]{8,64}$/.test(sub) ||
    /^payment-links\/[A-Za-z0-9-]{8,64}$/.test(sub) && ["DELETE", "PATCH"].includes(method) ||
    /^upi-accounts\/([A-Za-z0-9-]{8,64}\/(activate)|confirm-collection)$/.test(sub) ||
    /^upi-accounts\/[A-Za-z0-9-]{8,64}$/.test(sub) && ["DELETE", "PATCH"].includes(method) ||
    /^webhook-logs\/([A-Za-z0-9-]{8,64}\/retry|retry-due)$/.test(sub) ||
    /^screenshots\/[A-Za-z0-9-]{8,64}(\/content)?$/.test(sub) ||
    /^receipt\/[A-Za-z0-9-]{8,64}$/.test(sub) ||
    /^localproof\/devices\/[A-Za-z0-9-]{8,64}\/revoke$/.test(sub) ||
    /^parser-rules\/[A-Za-z0-9-]{8,64}$/.test(sub) && ["PATCH", "DELETE"].includes(method) ||
    /^bank-match\/[A-Za-z0-9-]{8,64}\/(accept|dismiss)$/.test(sub) ||
    /^sweep\/reminders\/[A-Za-z0-9-]{8,64}\/acknowledge$/.test(sub);
  if (!owned && !MASTER_ANDROID_ALIAS_ROUTES.includes(url.pathname)) return null;

  const auth = await requireOwnerSession(request, env, json, origin);
  if (!auth.ok) return auth.response;
  const session = auth.session;
  const profile = await getProfileRow(env);
  const merchantId = profile?.merchant_id || OWNER_MERCHANT_ID;

  const respond = async (data, status = 200) => {
    // API request log (no bodies, no secrets). Best-effort.
    env.DB.prepare(
      "INSERT INTO owner_api_request_logs (id,merchant_id,method,path,status,duration_ms,actor) VALUES (?,?,?,?,?,?,?)"
    ).bind(crypto.randomUUID(), merchantId, method, url.pathname, status,
      Date.now() - startedAt, session.email || null).run().catch(() => {});
    return json(data, status, origin);
  };
  const fail = (error, status, code) => respond({ error, code, bank_verified: false }, status);

  try {
    // ---------------------------------------------------------- health
    if (sub === "health/ping" && method === "GET") {
      const t0 = Date.now();
      let dbOk = true;
      try { await env.DB.prepare("SELECT 1 AS ok").first(); } catch { dbOk = false; }
      return respond({
        ok: dbOk, db_ok: dbOk, latency_ms: Date.now() - t0,
        server_time: new Date().toISOString(), bank_verified: false
      }, dbOk ? 200 : 503);
    }

    // -------------------------------------------------------- settings
    if (sub === "settings" && method === "GET") {
      return respond({ settings: await getOwnerSettings(env, merchantId), bank_verified: false });
    }
    if (sub === "settings" && ["PUT", "PATCH", "POST"].includes(method)) {
      const body = await readJsonBody(request);
      if (!body) return fail("Invalid JSON body", 400, "invalid_body");
      await ensureSettingsRow(env, merchantId);
      const current = await getOwnerSettings(env, merchantId);
      const intField = (name, fallback, min, max) => {
        if (body[name] === undefined) return fallback;
        const v = Number(body[name]);
        if (!Number.isSafeInteger(v) || v < min || v > max) return null;
        return v;
      };
      const dailyCap = intField("daily_cap_minor", current.daily_cap_minor, 100, 100000000);
      const monthlyCap = intField("monthly_cap_minor", current.monthly_cap_minor, 100, 1000000000);
      const maxOrder = intField("max_order_minor", current.max_order_minor, 100, 100000000);
      const maxOpen = intField("max_open_orders", current.max_open_orders, 1, 100);
      const dailyTarget = intField("daily_target_minor", current.daily_target_minor, 0, 1000000000);
      const monthlyTarget = intField("monthly_target_minor", current.monthly_target_minor, 0, 1000000000);
      const offsetMax = intField("paise_offset_max", current.paise_offset_max, 1, 9);
      if ([dailyCap, monthlyCap, maxOrder, maxOpen, dailyTarget, monthlyTarget, offsetMax].includes(null)) {
        return fail("Invalid numeric setting", 400, "invalid_setting");
      }
      if (maxOrder > dailyCap || dailyCap > monthlyCap) {
        return fail("Caps must satisfy max_order <= daily_cap <= monthly_cap", 400, "invalid_caps");
      }
      let trusted = current.trusted_notification_packages;
      if (body.trusted_notification_packages !== undefined) {
        if (!Array.isArray(body.trusted_notification_packages) ||
            body.trusted_notification_packages.length > 30 ||
            body.trusted_notification_packages.some((p) => !PACKAGE_RE.test(String(p)))) {
          return fail("trusted_notification_packages must be Android package names", 400, "invalid_packages");
        }
        trusted = [...new Set(body.trusted_notification_packages.map(String))];
      }
      const branding = body.branding && typeof body.branding === "object" ? body.branding : {};
      const accent = text(branding.accent_color ?? current.branding.accent_color, 9);
      if (!/^#[0-9A-Fa-f]{6}$/.test(accent)) return fail("branding.accent_color must be #RRGGBB", 400, "invalid_branding");
      const bool = (name, fallback) => body[name] === undefined ? fallback : Boolean(body[name]);
      const paused = bool("paused", current.paused);
      // Screenshot/UTR toggle + Merchant Intent Mode (migration 0047).
      const merchantInput = validateMerchantIntentInput(body, current);
      if (merchantInput.error) return fail(merchantInput.error, 400, "invalid_merchant_intent");
      const screenshotUtrEnabled = bool(
        "auto_confirm_screenshot_utr_enabled", current.auto_confirm_screenshot_utr_enabled);
      const wantsVerifyIntent = body.auto_confirm_screenshot_utr_enabled !== undefined ||
        body.merchant_intent !== undefined || body.merchant_intent_enabled !== undefined ||
        body.merchant_vpa !== undefined || body.merchant_name !== undefined ||
        body.merchant_mcc !== undefined || body.merchant_orgid !== undefined ||
        body.merchant_sign !== undefined;
      const has0047 = await env.DB.prepare(
        "SELECT name FROM pragma_table_info('owner_settings') WHERE name='merchant_intent_enabled' LIMIT 1"
      ).first().catch(() => null);
      if (wantsVerifyIntent && !has0047) {
        return fail("Screenshot/UTR + Merchant Intent settings need migration 0047 first",
          503, "verify_intent_not_provisioned");
      }
      await env.DB.prepare(
        `UPDATE owner_settings SET
           paused=?, pause_reason=?, paused_at=CASE WHEN ?=1 AND paused=0 THEN datetime('now') WHEN ?=0 THEN NULL ELSE paused_at END,
           daily_cap_minor=?, monthly_cap_minor=?, max_order_minor=?, max_open_orders=?,
           daily_target_minor=?, monthly_target_minor=?,
           paise_offset_enabled=?, paise_offset_max=?,
           auto_confirm_notification_enabled=?, trusted_notification_packages_json=?,
           theme=?, layout=?, tts_enabled=?, tts_language=?, tts_rate=?, qr_card_style=?,
           branding_display_name=?, branding_headline=?, branding_accent_color=?,
           branding_logo_text=?, branding_support_text=?,
           receipt_template=?, receipt_footer=?, settings_json=?, updated_at=datetime('now')
         WHERE id='owner'`
      ).bind(
        paused ? 1 : 0,
        body.pause_reason !== undefined ? text(body.pause_reason, 200) || null : current.pause_reason,
        paused ? 1 : 0, paused ? 1 : 0,
        dailyCap, monthlyCap, maxOrder, maxOpen, dailyTarget, monthlyTarget,
        bool("paise_offset_enabled", current.paise_offset_enabled) ? 1 : 0, offsetMax,
        bool("auto_confirm_notification_enabled", current.auto_confirm_notification_enabled) ? 1 : 0,
        JSON.stringify(trusted),
        text(body.theme ?? current.theme, 60), text(body.layout ?? current.layout, 60),
        bool("tts_enabled", current.tts_enabled) ? 1 : 0,
        text(body.tts_language ?? current.tts_language, 20),
        Math.max(0.5, Math.min(2, Number(body.tts_rate ?? current.tts_rate) || 1)),
        text(body.qr_card_style ?? current.qr_card_style, 60),
        text(branding.display_name ?? current.branding.display_name ?? "", 100) || null,
        text(branding.headline ?? current.branding.headline ?? "", 160) || null,
        accent,
        text(branding.logo_text ?? current.branding.logo_text ?? "", 40) || null,
        text(branding.support_text ?? current.branding.support_text ?? "", 200) || null,
        body.receipt_template !== undefined ? text(body.receipt_template, 2000) || null : current.receipt_template,
        body.receipt_footer !== undefined ? text(body.receipt_footer, 500) || null : current.receipt_footer,
        JSON.stringify(redactSecrets(
          body.extra && typeof body.extra === "object" ? body.extra : current.extra)).slice(0, 8192)
      ).run();
      if (has0047) {
        await env.DB.prepare(
          `UPDATE owner_settings SET
             auto_confirm_screenshot_utr_enabled=?,
             merchant_intent_enabled=?, merchant_vpa=?, merchant_name=?,
             merchant_mcc=?, merchant_orgid=?, merchant_provider=?,
             merchant_verified_at=?, merchant_last_test_at=?,
             merchant_last_test_status=?, updated_at=datetime('now')
           WHERE id='owner'`
        ).bind(
          screenshotUtrEnabled ? 1 : 0,
          merchantInput.enabled ? 1 : 0, merchantInput.vpa, merchantInput.name,
          merchantInput.mcc, merchantInput.orgid, merchantInput.provider,
          merchantInput.verified_at, merchantInput.last_test_at,
          merchantInput.last_test_status
        ).run();
        // 0048: provider-issued sign, guarded so pre-0048 DBs still save.
        await env.DB.prepare(
          "UPDATE owner_settings SET merchant_sign=?, updated_at=datetime('now') WHERE id='owner'"
        ).bind(merchantInput.sign).run().catch(() => {});
      }
      // Caps sync into owner_profile so existing enforcement uses them.
      await env.DB.prepare(
        `UPDATE owner_profile SET daily_cap_minor=?, monthly_cap_minor=?,
           max_order_minor=?, max_open_orders=?, updated_at=datetime('now') WHERE id='owner'`
      ).bind(dailyCap, monthlyCap, maxOrder, maxOpen).run().catch(() => {});
      return respond({ settings: await getOwnerSettings(env, merchantId), bank_verified: false });
    }
    if (sub === "pause" && method === "GET") {
      const s = await getOwnerSettings(env, merchantId);
      return respond({ paused: s.paused, pause_reason: s.pause_reason, paused_at: s.paused_at, bank_verified: false });
    }
    if (sub === "pause" && method === "POST") {
      const body = await readJsonBody(request);
      if (!body || typeof body.paused !== "boolean") {
        return fail("Body must be {paused: boolean, reason?}", 400, "invalid_body");
      }
      await ensureSettingsRow(env, merchantId);
      await env.DB.prepare(
        `UPDATE owner_settings SET paused=?, pause_reason=?,
           paused_at=CASE WHEN ?=1 THEN datetime('now') ELSE NULL END,
           updated_at=datetime('now') WHERE id='owner'`
      ).bind(body.paused ? 1 : 0, text(body.reason || "", 200) || null, body.paused ? 1 : 0).run();
      const s = await getOwnerSettings(env, merchantId);
      return respond({ paused: s.paused, pause_reason: s.pause_reason, paused_at: s.paused_at, bank_verified: false });
    }

    // ---------------------------------------------------- home summary
    if ((sub === "home" || sub === "home/summary") && method === "GET") {
      const settings = await getOwnerSettings(env, merchantId);
      await env.DB.prepare(
        "UPDATE owner_orders SET status='expired', updated_at=datetime('now') WHERE merchant_id=? AND status='pending' AND datetime(expires_at)<=datetime('now')"
      ).bind(merchantId).run().catch(() => {});
      const live = "COALESCE(mode,'live')='live'";
      const one = async (sql, ...args) =>
        env.DB.prepare(sql).bind(merchantId, ...args).first().catch(() => null);
      const today = await one(
        `SELECT COALESCE(SUM(payable_amount_minor),0) AS minor, COUNT(*) AS cnt FROM owner_orders
          WHERE merchant_id=? AND ${live} AND status='confirmed'
            AND date(datetime(confirmed_at,'+330 minutes'))=date(datetime('now','+330 minutes'))`);
      const month = await one(
        `SELECT COALESCE(SUM(payable_amount_minor),0) AS minor, COUNT(*) AS cnt FROM owner_orders
          WHERE merchant_id=? AND ${live} AND status='confirmed'
            AND strftime('%Y-%m',datetime(confirmed_at,'+330 minutes'))=strftime('%Y-%m',datetime('now','+330 minutes'))`);
      const capUsedToday = await one(
        `SELECT COALESCE(SUM(payable_amount_minor),0) AS minor FROM owner_orders
          WHERE merchant_id=? AND ${live} AND status IN ('pending','observed_paid','confirmed')
            AND date(datetime(created_at,'+330 minutes'))=date(datetime('now','+330 minutes'))`);
      const capUsedMonth = await one(
        `SELECT COALESCE(SUM(payable_amount_minor),0) AS minor FROM owner_orders
          WHERE merchant_id=? AND ${live} AND status IN ('pending','observed_paid','confirmed')
            AND strftime('%Y-%m',datetime(created_at,'+330 minutes'))=strftime('%Y-%m',datetime('now','+330 minutes'))`);
      const counts = await one(
        `SELECT
           SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END) AS pending,
           SUM(CASE WHEN status='observed_paid' THEN 1 ELSE 0 END) AS observed,
           SUM(CASE WHEN status='confirmed' AND datetime(created_at)>=datetime('now','-30 days') THEN 1 ELSE 0 END) AS confirmed_30d,
           SUM(CASE WHEN status IN ('expired','rejected','cancelled') AND datetime(created_at)>=datetime('now','-30 days') THEN 1 ELSE 0 END) AS failed_30d
         FROM owner_orders WHERE merchant_id=? AND ${live}`);
      const unmatched = await one(
        "SELECT COUNT(*) AS cnt FROM owner_unmatched_credits WHERE merchant_id=? AND status='open'");
      const devices = await env.DB.prepare(
        `SELECT id,label,status,last_seen_at FROM localproof_devices
          WHERE merchant_id=? ORDER BY created_at DESC LIMIT 20`
      ).bind(merchantId).all().catch(() => ({ results: [] }));
      const deviceRows = devices.results || [];
      const activeDevices = deviceRows.filter((d) => d.status === "active");
      const lastSeenMs = Math.max(0, ...activeDevices.map((d) => parseDbTime(d.last_seen_at) || 0));
      const observerOnline = lastSeenMs > 0 && Date.now() - lastSeenMs <= 15 * 60 * 1000;
      const tickerRows = await env.DB.prepare(
        `SELECT id,reference,payable_amount_minor,status,confirmation_label,created_at,confirmed_at,observed_at
           FROM owner_orders WHERE merchant_id=? AND ${live}
             AND status IN ('confirmed','observed_paid')
           ORDER BY COALESCE(confirmed_at,observed_at,created_at) DESC LIMIT 10`
      ).bind(merchantId).all().catch(() => ({ results: [] }));
      const confirmed30 = Number(counts?.confirmed_30d || 0);
      const failed30 = Number(counts?.failed_30d || 0);
      const pct = (used, cap) => cap > 0 ? Math.min(100, Math.round((used / cap) * 1000) / 10) : 0;
      return respond({
        paused: settings.paused,
        collection_enabled: Boolean(profile?.collection_enabled),
        observer: {
          status: activeDevices.length === 0 ? "no_device" : observerOnline ? "online" : "stale",
          active_devices: activeDevices.length,
          last_seen_at: lastSeenMs ? new Date(lastSeenMs).toISOString() : null,
          devices: deviceRows
        },
        auto_confirm: {
          enabled: settings.auto_confirm_notification_enabled,
          trusted_notification_packages: settings.trusted_notification_packages,
          label: AUTO_CONFIRM_LABEL, risk_note: AUTO_CONFIRM_RISK_NOTE
        },
        paise_offset_enabled: settings.paise_offset_enabled,
        today: { confirmed_minor: Number(today?.minor || 0), confirmed_count: Number(today?.cnt || 0) },
        month: { confirmed_minor: Number(month?.minor || 0), confirmed_count: Number(month?.cnt || 0) },
        cap_meter: {
          daily: { used_minor: Number(capUsedToday?.minor || 0), cap_minor: settings.daily_cap_minor, percent: pct(Number(capUsedToday?.minor || 0), settings.daily_cap_minor) },
          monthly: { used_minor: Number(capUsedMonth?.minor || 0), cap_minor: settings.monthly_cap_minor, percent: pct(Number(capUsedMonth?.minor || 0), settings.monthly_cap_minor) }
        },
        target: {
          daily: { target_minor: settings.daily_target_minor, achieved_minor: Number(today?.minor || 0), percent: pct(Number(today?.minor || 0), settings.daily_target_minor) },
          monthly: { target_minor: settings.monthly_target_minor, achieved_minor: Number(month?.minor || 0), percent: pct(Number(month?.minor || 0), settings.monthly_target_minor) }
        },
        success_rate_30d: confirmed30 + failed30 > 0
          ? Math.round((confirmed30 / (confirmed30 + failed30)) * 1000) / 10 : null,
        pending_count: Number(counts?.pending || 0),
        observed_count: Number(counts?.observed || 0),
        unmatched_count: Number(unmatched?.cnt || 0),
        ticker: (tickerRows.results || []).map((r) => ({
          order_id: r.id, reference: r.reference,
          amount_minor: Number(r.payable_amount_minor), status: r.status,
          confirmation_label: r.confirmation_label || null,
          at: r.confirmed_at || r.observed_at || r.created_at, bank_verified: false
        })),
        computed_at: new Date().toISOString(),
        bank_verified: false
      });
    }

    // ---------------------------------------------------------- orders
    if (sub === "orders" && method === "GET") {
      await env.DB.prepare(
        "UPDATE owner_orders SET status='expired', updated_at=datetime('now') WHERE merchant_id=? AND status='pending' AND datetime(expires_at)<=datetime('now')"
      ).bind(merchantId).run().catch(() => {});
      const search = text(url.searchParams.get("search") || url.searchParams.get("q") || "", 120);
      const statusFilter = text(url.searchParams.get("status") || "", 30);
      const modeFilter = text(url.searchParams.get("mode") || "", 10);
      const customerRef = text(url.searchParams.get("customer_ref") || "", 120);
      const tagName = text(url.searchParams.get("tag") || "", 60);
      const archivedParam = url.searchParams.get("archived");
      const { from, to } = dateRange(url);
      const limit = Math.max(1, Math.min(100, Number(url.searchParams.get("limit") || 50) || 50));
      const offset = Math.max(0, Number(url.searchParams.get("offset") || 0) || 0);
      const args = [merchantId];
      let where = "o.merchant_id=?";
      if (archivedParam === "true" || archivedParam === "1") where += " AND o.archived_at IS NOT NULL";
      else if (archivedParam !== "all") where += " AND o.archived_at IS NULL";
      if (statusFilter) { where += " AND o.status=?"; args.push(statusFilter); }
      if (modeFilter) { where += " AND COALESCE(o.mode,'live')=?"; args.push(modeFilter); }
      if (customerRef) { where += " AND o.customer_ref=?"; args.push(customerRef); }
      if (search) {
        where += " AND (o.reference LIKE ? OR o.note LIKE ? OR o.customer_ref LIKE ? OR o.utr_masked LIKE ? OR o.id=?)";
        const like = "%" + search.replace(/[%_]/g, "") + "%";
        args.push(like, like, like, like, search);
      }
      where += rangeClause("o.created_at", from, to, args);
      let join = "";
      if (tagName) {
        join = " JOIN owner_order_tags ot ON ot.order_id=o.id JOIN owner_tags t ON t.id=ot.tag_id AND t.name=?";
        args.unshift(tagName); // JOIN placeholder precedes WHERE placeholders
      }
      const rows = await env.DB.prepare(
        `SELECT o.* FROM owner_orders o${join} WHERE ${where}
          ORDER BY o.created_at DESC LIMIT ? OFFSET ?`
      ).bind(...args, limit, offset).all();
      const orders = [];
      for (const row of rows.results || []) {
        const tagRows = await env.DB.prepare(
          `SELECT t.id,t.name,t.color FROM owner_order_tags ot JOIN owner_tags t ON t.id=ot.tag_id
            WHERE ot.order_id=? ORDER BY t.name`
        ).bind(row.id).all().catch(() => ({ results: [] }));
        orders.push({ ...orderView(row), tags: tagRows.results || [] });
      }
      return respond({ orders, limit, offset, bank_verified: false });
    }

    if (orderAction) {
      const orderId = orderAction[1];
      const action = orderAction[2];
      const tail = orderAction[3] || "";
      const order = await env.DB.prepare(
        "SELECT * FROM owner_orders WHERE id=? AND merchant_id=? LIMIT 1"
      ).bind(orderId, merchantId).first();
      if (!order) return fail("Order not found", 404, "not_found");

      if (action === "archive" && method === "POST") {
        const archiveBody = await readJsonBody(request).catch(() => ({})) || {};
        if (archiveBody.archived === false) {
          await env.DB.prepare(
            "UPDATE owner_orders SET archived_at=NULL, updated_at=datetime('now') WHERE id=? AND merchant_id=?"
          ).bind(orderId, merchantId).run();
          return respond({ ok: true, order_id: orderId, archived: false, bank_verified: false });
        }
        if (["pending", "observed_paid"].includes(order.status)) {
          return fail("Open orders cannot be archived; confirm, reject or cancel first", 409, "invalid_state");
        }
        await env.DB.prepare(
          "UPDATE owner_orders SET archived_at=COALESCE(archived_at,datetime('now')), updated_at=datetime('now') WHERE id=? AND merchant_id=?"
        ).bind(orderId, merchantId).run();
        return respond({ ok: true, order_id: orderId, archived: true, bank_verified: false });
      }
      if (action === "unarchive" && method === "POST") {
        await env.DB.prepare(
          "UPDATE owner_orders SET archived_at=NULL, updated_at=datetime('now') WHERE id=? AND merchant_id=?"
        ).bind(orderId, merchantId).run();
        return respond({ ok: true, order_id: orderId, archived: false, bank_verified: false });
      }
      if (action === "grace-extend" && method === "POST") {
        const body = await readJsonBody(request);
        const minutes = Number(body?.minutes ?? 30);
        if (!Number.isSafeInteger(minutes) || minutes < 5 || minutes > 1440) {
          return fail("minutes must be an integer 5..1440", 400, "invalid_minutes");
        }
        if (!["pending", "expired"].includes(order.status)) {
          return fail("Only pending or expired orders can be grace-extended", 409, "invalid_state");
        }
        if (Number(order.grace_extensions || 0) >= 5) {
          return fail("Grace extension limit (5) reached for this order", 409, "grace_limit");
        }
        const base = Math.max(Date.now(), parseDbTime(order.expires_at) || 0);
        const newExpiry = new Date(base + minutes * 60000).toISOString();
        const res = await env.DB.prepare(
          `UPDATE owner_orders SET status='pending', expires_at=?,
             grace_extensions=grace_extensions+1, updated_at=datetime('now')
           WHERE id=? AND merchant_id=? AND status IN ('pending','expired')`
        ).bind(newExpiry, orderId, merchantId).run();
        if (Number(res.meta?.changes || 0) !== 1) return fail("Order state changed", 409, "invalid_state");
        return respond({ ok: true, order_id: orderId, status: "pending", expires_at: newExpiry, bank_verified: false });
      }
      if (action === "mismatch/accept" && method === "POST") {
        const body = await readJsonBody(request);
        if (body?.accept !== true && !body?.flag) return fail("Body must include {accept:true}", 400, "accept_required");
        if (!["pending", "observed_paid"].includes(order.status)) {
          return fail("Order cannot accept a mismatch in status " + order.status, 409, "invalid_state");
        }
        // Accepting a mismatch moves to observed review only; the owner
        // still confirms explicitly. Never auto-confirms.
        if (order.status === "pending") await markObserved(env, order, { allowExpired: true });
        await env.DB.prepare(
          "UPDATE owner_utr_reviews SET status='resolved' WHERE merchant_id=? AND order_id=? AND reason='amount_mismatch' AND status='open'"
        ).bind(merchantId, orderId).run().catch(() => {});
        if (text(body.note || "", 500)) {
          await env.DB.prepare(
            "INSERT INTO owner_dispute_notes (id,merchant_id,order_id,note,created_by) VALUES (?,?,?,?,?)"
          ).bind(crypto.randomUUID(), merchantId, orderId,
            "Mismatch accepted: " + text(body.note, 500), session.email).run().catch(() => {});
        }
        return respond({ ok: true, order_id: orderId, status: "observed_paid", bank_verified: false,
          note: "Mismatch accepted for review. Confirm explicitly after checking your UPI account." });
      }
      if (action === "dispute-notes" && method === "GET") {
        const rows = await env.DB.prepare(
          "SELECT * FROM owner_dispute_notes WHERE merchant_id=? AND order_id=? ORDER BY created_at DESC LIMIT 100"
        ).bind(merchantId, orderId).all();
        return respond({ dispute_notes: rows.results || [], bank_verified: false });
      }
      if (action === "dispute-notes" && method === "POST") {
        const body = await readJsonBody(request);
        const note = text(body?.note || "", 1000);
        if (!note) return fail("note is required", 400, "invalid_note");
        const id = crypto.randomUUID();
        await env.DB.prepare(
          "INSERT INTO owner_dispute_notes (id,merchant_id,order_id,note,status,created_by) VALUES (?,?,?,?,?,?)"
        ).bind(id, merchantId, orderId, note,
          body.status === "resolved" ? "resolved" : "open", session.email).run();
        const row = await env.DB.prepare("SELECT * FROM owner_dispute_notes WHERE id=?").bind(id).first();
        return respond({ dispute_note: row, bank_verified: false }, 201);
      }
      if ((action === "screenshot" || action === "verify-screenshot") && method === "POST") {
        const body = await readJsonBody(request, 1024 * 1024);
        if (!body) return fail("Invalid or oversized JSON body", 413, "invalid_body");
        const stored = await storeScreenshotProof(env, merchantId, orderId, body, "owner");
        if (!stored.ok) return fail(stored.error, stored.status, stored.code);
        // With OCR fields / UTR (owner-app ML Kit), run verification:
        // exact amount + unique 12-digit UTR + payee auto-confirms.
        // Without them the screenshot is stored for OCR review only.
        const hasEvidence = Boolean(body.utr || body.ocr_text ||
          body.extracted_amount_minor || body.amount_minor);
        if (!hasEvidence) {
          return respond({
            screenshot: stored.screenshot,
            order_status: order.status, bank_verified: false,
            verification: { outcome: "screenshot_stored_review" },
            note: "Screenshot stored for owner OCR review. Nothing is confirmed until UTR/amount/payee match."
          }, 201);
        }
        const verification = await submitPaymentVerification(env, merchantId, {
          order, source: "owner_screenshot", screenshot_id: stored.screenshot.id,
          utr: body.utr, amount_minor: body.amount_minor ?? body.claimed_amount_minor,
          extracted_amount_minor: body.extracted_amount_minor,
          payee_vpa: body.payee_vpa || body.extracted_payee_vpa,
          payee_name: body.payee_name || body.extracted_payee_name,
          paid_at: body.paid_at || body.extracted_paid_at,
          ocr_text: body.ocr_text, ocr_failed: body.ocr_failed, ocr_success: body.ocr_success,
          ocr_engine: body.ocr_engine || "mlkit_on_device"
        });
        const { http_status, ...verificationView } = verification;
        return respond({
          screenshot: stored.screenshot, verification: verificationView,
          order_status: verification.order_status || order.status,
          auto_confirmed: Boolean(verification.auto_confirmed),
          confirmation_label: verification.confirmation_label || null,
          bank_verified: false,
          note: verification.note || verification.error || null
        }, verification.auto_confirmed ? 200 : 201);
      }
      if (action === "verify-payment" && method === "POST") {
        const body = await readJsonBody(request, 262144);
        if (!body) return fail("Invalid JSON body", 400, "invalid_body");
        const verification = await submitPaymentVerification(env, merchantId, {
          order, source: body.screenshot_id ? "owner_screenshot" : "owner_utr",
          screenshot_id: body.screenshot_id, utr: body.utr,
          amount_minor: body.amount_minor,
          extracted_amount_minor: body.extracted_amount_minor,
          payee_vpa: body.payee_vpa || body.extracted_payee_vpa,
          payee_name: body.payee_name || body.extracted_payee_name,
          paid_at: body.paid_at || body.extracted_paid_at,
          ocr_text: body.ocr_text, ocr_failed: body.ocr_failed, ocr_success: body.ocr_success,
          ocr_engine: body.ocr_engine
        });
        const { http_status, ...verificationView } = verification;
        return respond({ ...verificationView, bank_verified: false }, http_status || 200);
      }
      if (action === "screenshots" && method === "GET") {
        const rows = await env.DB.prepare(
          `SELECT * FROM owner_screenshot_proofs WHERE merchant_id=? AND order_id=? ORDER BY created_at DESC LIMIT 50`
        ).bind(merchantId, orderId).all();
        return respond({ screenshots: (rows.results || []).map(({ data_base64, ...meta }) => meta),
          bank_verified: false });
      }
      if (action === "tags" && method === "POST") {
        const body = await readJsonBody(request);
        const name = text(body?.tag || body?.name || "", 60).toLowerCase();
        if (!/^[a-z0-9][a-z0-9_-]{0,59}$/.test(name)) return fail("Invalid tag name", 400, "invalid_tag");
        let tag = await env.DB.prepare(
          "SELECT * FROM owner_tags WHERE merchant_id=? AND name=? LIMIT 1").bind(merchantId, name).first();
        if (!tag) {
          const id = crypto.randomUUID();
          await env.DB.prepare("INSERT INTO owner_tags (id,merchant_id,name,color) VALUES (?,?,?,?)")
            .bind(id, merchantId, name, text(body.color || "", 20) || null).run();
          tag = await env.DB.prepare("SELECT * FROM owner_tags WHERE id=?").bind(id).first();
        }
        await env.DB.prepare(
          "INSERT OR IGNORE INTO owner_order_tags (merchant_id,order_id,tag_id) VALUES (?,?,?)"
        ).bind(merchantId, orderId, tag.id).run();
        return respond({ ok: true, order_id: orderId, tag, bank_verified: false }, 201);
      }
      if (action === "tags" && method === "DELETE" && tail) {
        const name = decodeURIComponent(tail).toLowerCase();
        const res = await env.DB.prepare(
          `DELETE FROM owner_order_tags WHERE order_id=? AND tag_id IN
             (SELECT id FROM owner_tags WHERE merchant_id=? AND name=?)`
        ).bind(orderId, merchantId, name).run();
        return respond({ ok: Number(res.meta?.changes || 0) > 0, order_id: orderId, tag: name, bank_verified: false },
          Number(res.meta?.changes || 0) > 0 ? 200 : 404);
      }
      return fail("Order action not found", 404, "not_found");
    }

    const screenshotMatch = sub.match(/^screenshots\/([A-Za-z0-9-]{8,64})(\/content)?$/);
    if (screenshotMatch && method === "GET") {
      const row = await env.DB.prepare(
        "SELECT * FROM owner_screenshot_proofs WHERE id=? AND merchant_id=? LIMIT 1"
      ).bind(screenshotMatch[1], merchantId).first();
      if (!row) return fail("Screenshot not found", 404, "not_found");
      if (!screenshotMatch[2]) {
        const { data_base64, ...meta } = row; void data_base64;
        return respond({ screenshot: meta, bank_verified: false });
      }
      const bytes = Uint8Array.from(atob(row.data_base64), (ch) => ch.charCodeAt(0));
      return new Response(bytes, {
        status: 200,
        headers: {
          "content-type": row.content_type, "cache-control": "no-store",
          "content-disposition": `inline; filename="${row.filename || "screenshot"}"`,
          "access-control-allow-origin": origin
        }
      });
    }
    if (screenshotMatch && method === "DELETE") {
      const res = await env.DB.prepare(
        "DELETE FROM owner_screenshot_proofs WHERE id=? AND merchant_id=?"
      ).bind(screenshotMatch[1], merchantId).run();
      return respond({ ok: Number(res.meta?.changes || 0) > 0, bank_verified: false },
        Number(res.meta?.changes || 0) > 0 ? 200 : 404);
    }

    const receiptMatch = sub.match(/^receipt\/([A-Za-z0-9-]{8,64})$/);
    if (receiptMatch && method === "GET") {
      const order = await env.DB.prepare(
        "SELECT * FROM owner_orders WHERE id=? AND merchant_id=? LIMIT 1"
      ).bind(receiptMatch[1], merchantId).first();
      if (!order) return fail("Order not found", 404, "not_found");
      const settings = await getOwnerSettings(env, merchantId);
      const amount = (Number(order.payable_amount_minor) / 100).toFixed(2);
      const template = settings.receipt_template ||
        "PAYNEX receipt\nPayee: {payee_name}\nUPI: {upi_id}\nAmount: Rs {amount}\nReference: {reference}\nStatus: {status}\n{label}\nBank verified: No";
      const receiptText = template
        .replaceAll("{payee_name}", order.payee_name || "")
        .replaceAll("{upi_id}", order.upi_id || "")
        .replaceAll("{amount}", amount)
        .replaceAll("{reference}", order.reference)
        .replaceAll("{status}", order.status)
        .replaceAll("{label}", order.confirmation_label || "")
        .replaceAll("{customer_ref}", order.customer_ref || "") +
        (settings.receipt_footer ? "\n" + settings.receipt_footer : "");
      return respond({ receipt_text: receiptText, order: orderView(order), bank_verified: false });
    }

    // ------------------------------------------------------- unmatched
    if (sub === "unmatched" && method === "GET") {
      // Self-heal on read: app open loads this list, so an open credit
      // that now has a live exact-amount order links/auto-confirms
      // before the owner ever sees it as unmatched.
      const reconciled = await reconcileUnmatched(env, merchantId).catch(() => null);
      const statusFilter = text(url.searchParams.get("status") || "open", 20);
      const rows = await env.DB.prepare(
        `SELECT * FROM owner_unmatched_credits WHERE merchant_id=? AND status=?
          ORDER BY created_at DESC LIMIT 100`
      ).bind(merchantId, statusFilter).all();
      return respond({
        unmatched: (rows.results || []).map((r) => ({
          ...r, amount_minor: Number(r.amount_minor), duplicate_utr: Boolean(r.duplicate_utr),
          candidate_order_ids: JSON.parse(r.candidate_order_ids_json || "[]"),
          bank_verified: false
        })), reconciled, bank_verified: false
      });
    }
    if (sub === "unmatched" && method === "POST") {
      const body = await readJsonBody(request);
      if (!body) return fail("Invalid JSON body", 400, "invalid_body");
      const result = await ingestEvidence(env, merchantId, { ...body, source: body.source || "manual" });
      return respond(result, result.http_status || 202);
    }
    const unmatchedAction = sub.match(/^unmatched\/([A-Za-z0-9-]{8,64})\/(link|dismiss)$/);
    if (unmatchedAction && method === "POST") {
      const credit = await env.DB.prepare(
        "SELECT * FROM owner_unmatched_credits WHERE id=? AND merchant_id=? LIMIT 1"
      ).bind(unmatchedAction[1], merchantId).first();
      if (!credit) return fail("Unmatched credit not found", 404, "not_found");
      if (credit.status !== "open") return fail("Unmatched credit is " + credit.status, 409, "invalid_state");
      if (unmatchedAction[2] === "dismiss") {
        await env.DB.prepare(
          "UPDATE owner_unmatched_credits SET status='dismissed', updated_at=datetime('now') WHERE id=?"
        ).bind(credit.id).run();
        return respond({ ok: true, unmatched_credit_id: credit.id, status: "dismissed", bank_verified: false });
      }
      const body = await readJsonBody(request);
      const orderId = text(body?.order_id || "", 64);
      const order = await env.DB.prepare(
        "SELECT * FROM owner_orders WHERE id=? AND merchant_id=? LIMIT 1"
      ).bind(orderId, merchantId).first();
      if (!order) return fail("Order not found", 404, "not_found");
      if (Number(order.payable_amount_minor) !== Number(credit.amount_minor)) {
        return fail("Credit amount does not match order payable amount", 422, "amount_mismatch");
      }
      if (!["pending", "observed_paid"].includes(order.status)) {
        return fail("Order cannot be linked in status " + order.status, 409, "invalid_state");
      }
      const settings = await getOwnerSettings(env, merchantId);
      const trusted = ["localproof_notification", "notification"].includes(credit.source) &&
        settings.auto_confirm_notification_enabled &&
        await isTrustedPackage(env, merchantId, settings, credit.source_package);
      const dup = credit.utr_hash
        ? await duplicateUtrOwner(env, merchantId, credit.utr_hash, { exceptOrderId: order.id }) : null;
      await env.DB.prepare(
        "UPDATE owner_unmatched_credits SET status='linked', linked_order_id=?, duplicate_utr=?, updated_at=datetime('now') WHERE id=? AND status='open'"
      ).bind(order.id, dup ? 1 : 0, credit.id).run();
      if (trusted && !dup && order.status === "pending" &&
          parseDbTime(order.expires_at) > Date.now()) {
        const result = await autoConfirmOrder(env, order, {
          utrHash: credit.utr_hash || null, utrMasked: credit.utr_masked || null });
        if (result.confirmed) {
          await recordBankMatch(env, merchantId, {
            orderId: order.id, source: "notification", amountMinor: Number(credit.amount_minor),
            utrHash: credit.utr_hash, utrMasked: credit.utr_masked, status: "matched",
            detail: { linked_unmatched_id: credit.id, label: AUTO_CONFIRM_LABEL } });
          return respond({ ok: true, unmatched_credit_id: credit.id, order_id: order.id,
            order_status: "confirmed", confirmation_label: AUTO_CONFIRM_LABEL, bank_verified: false });
        }
      }
      if (order.status === "pending") {
        await markObserved(env, order, { utrHash: credit.utr_hash, utrMasked: credit.utr_masked, allowExpired: true });
      }
      return respond({ ok: true, unmatched_credit_id: credit.id, order_id: order.id,
        order_status: "observed_paid", duplicate_utr: Boolean(dup), bank_verified: false });
    }

    // ------------------------------------------------------- customers
    if (sub === "customers" && method === "GET") {
      const search = text(url.searchParams.get("search") || "", 120);
      const stored = await env.DB.prepare(
        "SELECT * FROM owner_customers WHERE merchant_id=? ORDER BY is_vip DESC, created_at DESC LIMIT 200"
      ).bind(merchantId).all().catch(() => ({ results: [] }));
      const derived = await env.DB.prepare(
        `SELECT customer_ref, COUNT(*) AS order_count,
                COALESCE(SUM(CASE WHEN status='confirmed' THEN payable_amount_minor ELSE 0 END),0) AS confirmed_minor,
                MAX(created_at) AS last_order_at
           FROM owner_orders WHERE merchant_id=? AND customer_ref IS NOT NULL AND customer_ref<>''
          GROUP BY customer_ref ORDER BY last_order_at DESC LIMIT 200`
      ).bind(merchantId).all().catch(() => ({ results: [] }));
      const byRef = new Map();
      for (const r of derived.results || []) {
        byRef.set(r.customer_ref, {
          customer_ref: r.customer_ref, display_name: null, is_vip: false, is_blocked: false,
          order_count: Number(r.order_count), confirmed_minor: Number(r.confirmed_minor),
          last_order_at: r.last_order_at
        });
      }
      for (const r of stored.results || []) {
        const base = byRef.get(r.customer_ref) || { customer_ref: r.customer_ref, order_count: 0, confirmed_minor: 0, last_order_at: null };
        byRef.set(r.customer_ref, {
          ...base, id: r.id, display_name: r.display_name, phone: r.phone, email: r.email,
          notes: r.notes, is_vip: Boolean(r.is_vip), is_blocked: Boolean(r.is_blocked),
          blocked_reason: r.blocked_reason
        });
      }
      let customers = [...byRef.values()];
      if (search) customers = customers.filter((c) =>
        (c.customer_ref + " " + (c.display_name || "")).toLowerCase().includes(search.toLowerCase()));
      if (url.searchParams.get("vip") === "true") customers = customers.filter((c) => c.is_vip);
      if (url.searchParams.get("blocked") === "true") customers = customers.filter((c) => c.is_blocked);
      return respond({ customers, bank_verified: false });
    }
    if (sub === "customers" && method === "POST") {
      const body = await readJsonBody(request);
      const customerRef = text(body?.customer_ref || "", 120);
      if (!customerRef) return fail("customer_ref is required", 400, "invalid_customer");
      const id = crypto.randomUUID();
      await env.DB.prepare(
        `INSERT INTO owner_customers (id,merchant_id,customer_ref,display_name,phone,email,notes,is_vip,is_blocked,blocked_reason)
         VALUES (?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(merchant_id,customer_ref) DO UPDATE SET
           display_name=excluded.display_name, phone=excluded.phone, email=excluded.email,
           notes=excluded.notes, is_vip=excluded.is_vip, is_blocked=excluded.is_blocked,
           blocked_reason=excluded.blocked_reason, updated_at=datetime('now')`
      ).bind(id, merchantId, customerRef, text(body.display_name || "", 100) || null,
        text(body.phone || "", 30) || null, text(body.email || "", 120) || null,
        text(body.notes || "", 500) || null, body.is_vip ? 1 : 0, body.is_blocked ? 1 : 0,
        text(body.blocked_reason || "", 200) || null).run();
      const row = await env.DB.prepare(
        "SELECT * FROM owner_customers WHERE merchant_id=? AND customer_ref=? LIMIT 1"
      ).bind(merchantId, customerRef).first();
      return respond({ customer: { ...row, is_vip: Boolean(row.is_vip), is_blocked: Boolean(row.is_blocked) }, bank_verified: false }, 201);
    }
    const customerAction = sub.match(/^customers\/([^/]+)(\/(vip|block|unblock|flags))?$/);
    if (customerAction && ["PATCH", "POST"].includes(method)) {
      const customerRef = decodeURIComponent(customerAction[1]);
      const body = await readJsonBody(request) || {};
      const existing = await env.DB.prepare(
        "SELECT * FROM owner_customers WHERE merchant_id=? AND customer_ref=? LIMIT 1"
      ).bind(merchantId, customerRef).first();
      const action = customerAction[3] || "";
      const vipInput = body.is_vip !== undefined ? body.is_vip : body.vip;
      const blockedInput = body.is_blocked !== undefined ? body.is_blocked : body.blocked;
      const isVip = action === "vip" ? (vipInput === undefined ? true : Boolean(vipInput))
        : vipInput === undefined ? Boolean(existing?.is_vip) : Boolean(vipInput);
      const isBlocked = action === "block" ? true : action === "unblock" ? false
        : blockedInput === undefined ? Boolean(existing?.is_blocked) : Boolean(blockedInput);
      const id = existing?.id || crypto.randomUUID();
      await env.DB.prepare(
        `INSERT INTO owner_customers (id,merchant_id,customer_ref,display_name,phone,email,notes,is_vip,is_blocked,blocked_reason)
         VALUES (?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(merchant_id,customer_ref) DO UPDATE SET
           display_name=excluded.display_name, phone=excluded.phone, email=excluded.email,
           notes=excluded.notes, is_vip=excluded.is_vip, is_blocked=excluded.is_blocked,
           blocked_reason=excluded.blocked_reason, updated_at=datetime('now')`
      ).bind(id, merchantId, customerRef,
        body.display_name !== undefined ? text(body.display_name, 100) || null : existing?.display_name || null,
        body.phone !== undefined ? text(body.phone, 30) || null : existing?.phone || null,
        body.email !== undefined ? text(body.email, 120) || null : existing?.email || null,
        body.notes !== undefined ? text(body.notes, 500) || null : existing?.notes || null,
        isVip ? 1 : 0, isBlocked ? 1 : 0,
        isBlocked ? text(body.blocked_reason || existing?.blocked_reason || "", 200) || null : null).run();
      const row = await env.DB.prepare(
        "SELECT * FROM owner_customers WHERE merchant_id=? AND customer_ref=? LIMIT 1"
      ).bind(merchantId, customerRef).first();
      return respond({ customer: { ...row, is_vip: Boolean(row.is_vip), is_blocked: Boolean(row.is_blocked) }, bank_verified: false });
    }

    // --------------------------------------------------- money analytics
    if ((sub === "money/analytics" || sub === "analytics") && method === "GET") {
      const { from, to } = dateRange(url);
      const statusFilter = text(url.searchParams.get("status") || "", 30);
      const appId = text(url.searchParams.get("app_id") || "", 64);
      const args = [merchantId];
      let where = "merchant_id=? AND COALESCE(mode,'live')='live' AND archived_at IS NULL";
      if (statusFilter) { where += " AND status=?"; args.push(statusFilter); }
      if (appId) { where += " AND app_id=?"; args.push(appId); }
      where += rangeClause("created_at", from, to, args);
      const totals = await env.DB.prepare(
        `SELECT status, COUNT(*) AS cnt, COALESCE(SUM(payable_amount_minor),0) AS minor
           FROM owner_orders WHERE ${where} GROUP BY status`
      ).bind(...args).all();
      const byApp = await env.DB.prepare(
        `SELECT COALESCE(app_id, collection_source, 'direct') AS source,
                COUNT(*) AS cnt,
                COALESCE(SUM(CASE WHEN status='confirmed' THEN payable_amount_minor ELSE 0 END),0) AS confirmed_minor
           FROM owner_orders WHERE ${where} GROUP BY source ORDER BY confirmed_minor DESC`
      ).bind(...args).all();
      const peak = await env.DB.prepare(
        `SELECT CAST(strftime('%H',datetime(COALESCE(confirmed_at,created_at),'+330 minutes')) AS INTEGER) AS hour_ist,
                COUNT(*) AS cnt, COALESCE(SUM(payable_amount_minor),0) AS minor
           FROM owner_orders WHERE ${where} AND status='confirmed'
          GROUP BY hour_ist ORDER BY cnt DESC, minor DESC LIMIT 1`
      ).bind(...args).first();
      const confirmed = (totals.results || []).find((r) => r.status === "confirmed");
      const daily = await env.DB.prepare(
        `SELECT date(datetime(confirmed_at,'+330 minutes')) AS day,
                COUNT(*) AS cnt, COALESCE(SUM(payable_amount_minor),0) AS minor
           FROM owner_orders WHERE ${where} AND status='confirmed' AND confirmed_at IS NOT NULL
          GROUP BY day ORDER BY day ASC LIMIT 366`
      ).bind(...args).all();
      const expenseArgs = [merchantId];
      let expenseWhere = "merchant_id=?";
      expenseWhere += rangeClause("spent_at", from, to, expenseArgs);
      const expenses = await env.DB.prepare(
        `SELECT COALESCE(SUM(amount_minor),0) AS minor, COUNT(*) AS cnt FROM owner_expenses WHERE ${expenseWhere}`
      ).bind(...expenseArgs).first().catch(() => null);
      const refundArgs = [merchantId];
      let refundWhere = "merchant_id=? AND status='recorded'";
      refundWhere += rangeClause("created_at", from, to, refundArgs);
      const refunds = await env.DB.prepare(
        `SELECT kind, COALESCE(SUM(amount_minor),0) AS minor, COUNT(*) AS cnt
           FROM owner_refunds_adjustments WHERE ${refundWhere} GROUP BY kind`
      ).bind(...refundArgs).all().catch(() => ({ results: [] }));
      const confirmedMinor = Number(confirmed?.minor || 0);
      const confirmedCount = Number(confirmed?.cnt || 0);
      const expenseMinor = Number(expenses?.minor || 0);
      const refundMinor = (refunds.results || []).reduce((s, r) => s + Number(r.minor || 0), 0);
      return respond({
        from, to,
        totals_by_status: (totals.results || []).map((r) => ({
          status: r.status, count: Number(r.cnt), amount_minor: Number(r.minor) })),
        confirmed_minor: confirmedMinor, confirmed_count: confirmedCount,
        avg_ticket_minor: confirmedCount ? Math.round(confirmedMinor / confirmedCount) : 0,
        app_breakdown: (byApp.results || []).map((r) => ({
          source: r.source, count: Number(r.cnt), confirmed_minor: Number(r.confirmed_minor) })),
        peak_hour_ist: peak ? { hour: Number(peak.hour_ist), count: Number(peak.cnt), amount_minor: Number(peak.minor) } : null,
        daily_series: (daily.results || []).map((r) => ({
          day: r.day, count: Number(r.cnt), amount_minor: Number(r.minor) })),
        expenses_minor: expenseMinor, refunds_adjustments_minor: refundMinor,
        net_minor: confirmedMinor - expenseMinor - refundMinor,
        bank_verified: false
      });
    }

    // -------------------------------------------------------- expenses
    if (sub === "expenses" && method === "GET") {
      const { from, to } = dateRange(url);
      const args = [merchantId];
      let where = "merchant_id=?";
      where += rangeClause("spent_at", from, to, args);
      const category = text(url.searchParams.get("category") || "", 60);
      if (category) { where += " AND category=?"; args.push(category); }
      const rows = await env.DB.prepare(
        `SELECT * FROM owner_expenses WHERE ${where} ORDER BY spent_at DESC LIMIT 200`
      ).bind(...args).all();
      const total = (rows.results || []).reduce((s, r) => s + Number(r.amount_minor), 0);
      return respond({ expenses: rows.results || [], total_minor: total, bank_verified: false });
    }
    if (sub === "expenses" && method === "POST") {
      const body = await readJsonBody(request);
      const title = text(body?.title || "", 160);
      const amount = Number(body?.amount_minor);
      if (!title || !Number.isSafeInteger(amount) || amount < 1) {
        return fail("title and positive integer amount_minor are required", 400, "invalid_expense");
      }
      const id = crypto.randomUUID();
      await env.DB.prepare(
        "INSERT INTO owner_expenses (id,merchant_id,title,category,amount_minor,spent_at,note) VALUES (?,?,?,?,?,?,?)"
      ).bind(id, merchantId, title, text(body.category || "general", 60) || "general", amount,
        text(body.spent_at || "", 40) || new Date().toISOString(),
        text(body.note || "", 500) || null).run();
      const row = await env.DB.prepare("SELECT * FROM owner_expenses WHERE id=?").bind(id).first();
      return respond({ expense: row, bank_verified: false }, 201);
    }
    const expenseMatch = sub.match(/^expenses\/([A-Za-z0-9-]{8,64})$/);
    if (expenseMatch && ["PATCH", "DELETE", "GET"].includes(method)) {
      const row = await env.DB.prepare(
        "SELECT * FROM owner_expenses WHERE id=? AND merchant_id=? LIMIT 1"
      ).bind(expenseMatch[1], merchantId).first();
      if (!row) return fail("Expense not found", 404, "not_found");
      if (method === "GET") return respond({ expense: row, bank_verified: false });
      if (method === "DELETE") {
        await env.DB.prepare("DELETE FROM owner_expenses WHERE id=? AND merchant_id=?")
          .bind(row.id, merchantId).run();
        return respond({ ok: true, deleted: true, bank_verified: false });
      }
      const body = await readJsonBody(request) || {};
      const amount = body.amount_minor === undefined ? Number(row.amount_minor) : Number(body.amount_minor);
      if (!Number.isSafeInteger(amount) || amount < 1) return fail("Invalid amount_minor", 400, "invalid_expense");
      await env.DB.prepare(
        `UPDATE owner_expenses SET title=?, category=?, amount_minor=?, spent_at=?, note=?,
           updated_at=datetime('now') WHERE id=? AND merchant_id=?`
      ).bind(text(body.title ?? row.title, 160), text(body.category ?? row.category, 60),
        amount, text(body.spent_at ?? row.spent_at, 40),
        body.note !== undefined ? text(body.note, 500) || null : row.note,
        row.id, merchantId).run();
      const updated = await env.DB.prepare("SELECT * FROM owner_expenses WHERE id=?").bind(row.id).first();
      return respond({ expense: updated, bank_verified: false });
    }

    // ------------------------------------------- refunds / adjustments
    if ((sub === "refunds" || sub === "adjustments") && method === "GET") {
      const rows = await env.DB.prepare(
        "SELECT * FROM owner_refunds_adjustments WHERE merchant_id=? ORDER BY created_at DESC LIMIT 200"
      ).bind(merchantId).all();
      return respond({ refunds_adjustments: rows.results || [], bank_verified: false,
        note: "Records only. PAYNEX never moves money." });
    }
    if ((sub === "refunds" || sub === "adjustments") && method === "POST") {
      const body = await readJsonBody(request);
      const kind = body?.kind === "adjustment" || sub === "adjustments" && body?.kind !== "refund"
        ? "adjustment" : "refund";
      const amount = Number(body?.amount_minor);
      if (!Number.isSafeInteger(amount) || amount < 1) {
        return fail("positive integer amount_minor is required", 400, "invalid_amount");
      }
      let orderId = text(body.order_id || "", 64) || null;
      if (orderId) {
        const order = await env.DB.prepare(
          "SELECT id,status,payable_amount_minor FROM owner_orders WHERE id=? AND merchant_id=? LIMIT 1"
        ).bind(orderId, merchantId).first();
        if (!order) return fail("Order not found", 404, "not_found");
        if (kind === "refund" && amount > Number(order.payable_amount_minor)) {
          return fail("Refund record exceeds order amount", 422, "refund_exceeds_order");
        }
      }
      const id = crypto.randomUUID();
      await env.DB.prepare(
        `INSERT INTO owner_refunds_adjustments
           (id,merchant_id,order_id,kind,amount_minor,reason,method,created_by)
         VALUES (?,?,?,?,?,?,?,?)`
      ).bind(id, merchantId, orderId, kind, amount, text(body.reason || "", 500) || null,
        text(body.method || "", 60) || null, session.email).run();
      const row = await env.DB.prepare("SELECT * FROM owner_refunds_adjustments WHERE id=?").bind(id).first();
      return respond({ refund_adjustment: row, bank_verified: false,
        note: "Record only. Pay the refund from your own UPI app; PAYNEX never moves money." }, 201);
    }
    const refundMatch = sub.match(/^refunds\/([A-Za-z0-9-]{8,64})$/);
    if (refundMatch && ["PATCH", "DELETE"].includes(method)) {
      const row = await env.DB.prepare(
        "SELECT * FROM owner_refunds_adjustments WHERE id=? AND merchant_id=? LIMIT 1"
      ).bind(refundMatch[1], merchantId).first();
      if (!row) return fail("Record not found", 404, "not_found");
      if (method === "DELETE") {
        await env.DB.prepare("DELETE FROM owner_refunds_adjustments WHERE id=? AND merchant_id=?")
          .bind(row.id, merchantId).run();
        return respond({ ok: true, deleted: true, bank_verified: false });
      }
      const body = await readJsonBody(request) || {};
      const status = ["recorded", "void"].includes(body.status) ? body.status : row.status;
      await env.DB.prepare(
        "UPDATE owner_refunds_adjustments SET status=?, reason=?, updated_at=datetime('now') WHERE id=? AND merchant_id=?"
      ).bind(status, body.reason !== undefined ? text(body.reason, 500) || null : row.reason,
        row.id, merchantId).run();
      const updated = await env.DB.prepare("SELECT * FROM owner_refunds_adjustments WHERE id=?").bind(row.id).first();
      return respond({ refund_adjustment: updated, bank_verified: false });
    }

    // ------------------------------------------------------------ tags
    if (sub === "tags" && method === "GET") {
      const rows = await env.DB.prepare(
        `SELECT t.*, COUNT(ot.order_id) AS order_count FROM owner_tags t
           LEFT JOIN owner_order_tags ot ON ot.tag_id=t.id
          WHERE t.merchant_id=? GROUP BY t.id ORDER BY t.name`
      ).bind(merchantId).all();
      return respond({ tags: rows.results || [], bank_verified: false });
    }
    if (sub === "tags" && method === "POST") {
      const body = await readJsonBody(request);
      const name = text(body?.name || body?.tag || "", 60).toLowerCase();
      if (!/^[a-z0-9][a-z0-9_-]{0,59}$/.test(name)) return fail("Invalid tag name", 400, "invalid_tag");
      const existing = await env.DB.prepare(
        "SELECT * FROM owner_tags WHERE merchant_id=? AND name=? LIMIT 1").bind(merchantId, name).first();
      if (existing) return respond({ tag: existing, bank_verified: false });
      const id = crypto.randomUUID();
      await env.DB.prepare("INSERT INTO owner_tags (id,merchant_id,name,color) VALUES (?,?,?,?)")
        .bind(id, merchantId, name, text(body.color || "", 20) || null).run();
      const row = await env.DB.prepare("SELECT * FROM owner_tags WHERE id=?").bind(id).first();
      return respond({ tag: row, bank_verified: false }, 201);
    }
    const tagMatch = sub.match(/^tags\/([A-Za-z0-9-]{8,64})$/);
    if (tagMatch && method === "DELETE") {
      const res = await env.DB.prepare("DELETE FROM owner_tags WHERE id=? AND merchant_id=?")
        .bind(tagMatch[1], merchantId).run();
      return respond({ ok: Number(res.meta?.changes || 0) > 0, bank_verified: false },
        Number(res.meta?.changes || 0) > 0 ? 200 : 404);
    }

    // ---------------------------------------------------------- export
    if ((sub === "export.csv" || sub === "export.pdf" || sub === "export") &&
        ["GET", "POST"].includes(method)) {
      let format = sub === "export.pdf" ? "pdf" : "csv";
      let type = text(url.searchParams.get("type") || "orders", 20);
      let { from, to } = dateRange(url);
      if (method === "POST") {
        const body = await readJsonBody(request) || {};
        if (body.format === "pdf" || body.format === "csv") format = body.format;
        if (body.type) type = text(body.type, 20);
        from = body.from || from; to = body.to || to;
      }
      if (!["orders", "expenses", "ledger", "refunds"].includes(type)) {
        return fail("type must be orders|expenses|ledger|refunds", 400, "invalid_export_type");
      }
      let headers = [], records = [];
      if (type === "orders") {
        const args = [merchantId];
        let where = "merchant_id=?";
        where += rangeClause("created_at", from, to, args);
        const rows = await env.DB.prepare(
          `SELECT reference,status,mode,collection_source,base_amount_minor,offset_paise,
                  payable_amount_minor,customer_ref,note,utr_masked,confirmation_label,
                  created_at,confirmed_at,bank_verified
             FROM owner_orders WHERE ${where} ORDER BY created_at DESC LIMIT 5000`
        ).bind(...args).all();
        headers = ["reference","status","mode","source","base_amount_minor","offset_paise",
          "payable_amount_minor","customer_ref","note","utr_masked","confirmation_label",
          "created_at","confirmed_at","bank_verified"];
        records = rows.results || [];
      } else if (type === "expenses") {
        const args = [merchantId];
        let where = "merchant_id=?";
        where += rangeClause("spent_at", from, to, args);
        const rows = await env.DB.prepare(
          `SELECT title,category,amount_minor,spent_at,note FROM owner_expenses
            WHERE ${where} ORDER BY spent_at DESC LIMIT 5000`).bind(...args).all();
        headers = ["title","category","amount_minor","spent_at","note"];
        records = rows.results || [];
      } else if (type === "ledger") {
        const args = [merchantId];
        let where = "merchant_id=?";
        where += rangeClause("created_at", from, to, args);
        const rows = await env.DB.prepare(
          `SELECT order_id,entry_type,direction,amount_minor,attested_by,bank_verified,created_at
             FROM owner_ledger_entries WHERE ${where} ORDER BY created_at DESC LIMIT 5000`
        ).bind(...args).all();
        headers = ["order_id","entry_type","direction","amount_minor","attested_by","bank_verified","created_at"];
        records = rows.results || [];
      } else {
        const args = [merchantId];
        let where = "merchant_id=?";
        where += rangeClause("created_at", from, to, args);
        const rows = await env.DB.prepare(
          `SELECT order_id,kind,amount_minor,reason,method,status,created_at
             FROM owner_refunds_adjustments WHERE ${where} ORDER BY created_at DESC LIMIT 5000`
        ).bind(...args).all();
        headers = ["order_id","kind","amount_minor","reason","method","status","created_at"];
        records = rows.results || [];
      }
      if (format === "csv") {
        const csv = [headers.join(","),
          ...records.map((r) => headers.map((h) => csvEscape(r[h])).join(","))].join("\n") + "\n";
        return new Response(csv, { status: 200, headers: {
          "content-type": "text/csv; charset=utf-8", "cache-control": "no-store",
          "content-disposition": `attachment; filename="paynex-${type}.csv"`,
          "access-control-allow-origin": origin } });
      }
      const lines = [
        `Type: ${type}  Generated: ${new Date().toISOString()}`,
        "Bank verified: No (owner-attested / notification-matched records)",
        headers.join(" | "),
        ...records.map((r) => headers.map((h) => String(r[h] ?? "")).join(" | "))
      ];
      return new Response(buildPdf(lines, "PAYNEX " + type + " export"), { status: 200, headers: {
        "content-type": "application/pdf", "cache-control": "no-store",
        "content-disposition": `attachment; filename="paynex-${type}.pdf"`,
        "access-control-allow-origin": origin } });
    }

    // ------------------------------------------- payment-link upgrade
    const linkMatch = sub.match(/^payment-links\/([A-Za-z0-9-]{8,64})$/);
    if (linkMatch && ["DELETE", "PATCH"].includes(method)) {
      const link = await env.DB.prepare(
        "SELECT * FROM owner_payment_links WHERE id=? AND merchant_id=? LIMIT 1"
      ).bind(linkMatch[1], merchantId).first();
      if (!link) return fail("Payment link not found", 404, "not_found");
      if (method === "DELETE") {
        await env.DB.prepare("DELETE FROM owner_payment_links WHERE id=? AND merchant_id=?")
          .bind(link.id, merchantId).run();
        return respond({ ok: true, deleted: true, payment_link_id: link.id, bank_verified: false });
      }
      const body = await readJsonBody(request) || {};
      const maxUses = body.max_uses === undefined ? Number(link.max_uses) : Number(body.max_uses);
      if (!Number.isSafeInteger(maxUses) || maxUses < 1 || maxUses > 1000 || maxUses < Number(link.uses)) {
        return fail("max_uses must be 1..1000 and at least current uses", 400, "invalid_max_uses");
      }
      let expiresAt = link.expires_at;
      if (body.expiry_minutes !== undefined) {
        if (body.expiry_minutes === null) expiresAt = null;
        else {
          const mins = Number(body.expiry_minutes);
          if (!Number.isFinite(mins) || mins < 5 || mins > 43200) {
            return fail("expiry_minutes must be 5..43200 or null", 400, "invalid_expiry");
          }
          expiresAt = new Date(Date.now() + mins * 60000).toISOString();
        }
      }
      if (body.expires_at !== undefined) expiresAt = body.expires_at;
      // Android alias: extend_minutes adds to the current expiry (or now).
      if (body.extend_minutes !== undefined) {
        const mins = Number(body.extend_minutes);
        if (!Number.isSafeInteger(mins) || mins < 5 || mins > 43200) {
          return fail("extend_minutes must be an integer 5..43200", 400, "invalid_expiry");
        }
        const base = Math.max(Date.now(), parseDbTime(expiresAt) || 0);
        expiresAt = new Date(base + mins * 60000).toISOString();
      }
      await env.DB.prepare(
        `UPDATE owner_payment_links SET max_uses=?, expires_at=?, enabled=?,
           label=?, note=?, updated_at=datetime('now') WHERE id=? AND merchant_id=?`
      ).bind(maxUses, expiresAt,
        body.enabled === undefined ? Number(link.enabled) : body.enabled ? 1 : 0,
        body.label !== undefined ? text(body.label, 120) || null : link.label,
        body.note !== undefined ? text(body.note, 200) || null : link.note,
        link.id, merchantId).run();
      const updated = await env.DB.prepare("SELECT * FROM owner_payment_links WHERE id=?").bind(link.id).first();
      return respond({ payment_link: updated, bank_verified: false });
    }

    // -------------------------------------------------------- multi-UPI
    if (sub === "upi-accounts" && method === "GET") {
      const rows = await env.DB.prepare(
        "SELECT * FROM owner_upi_accounts WHERE merchant_id=? ORDER BY is_active DESC, created_at DESC LIMIT 50"
      ).bind(merchantId).all().catch(() => ({ results: [] }));
      return respond({
        upi_accounts: (rows.results || []).map((r) => ({ ...r, is_active: Boolean(r.is_active) })),
        active_upi_id: profile?.upi_id || null,
        collection_enabled: Boolean(profile?.collection_enabled),
        bank_verified: false
      });
    }
    if (sub === "upi-accounts" && method === "POST") {
      const body = await readJsonBody(request);
      const upiId = text(body?.upi_id || "", 128);
      const payeeName = text(body?.payee_name || "", 100);
      const label = text(body?.label || payeeName, 80);
      if (!UPI_RE.test(upiId) || !payeeName || !label) {
        return fail("Valid upi_id, payee_name and label are required", 400, "invalid_upi_account");
      }
      const id = crypto.randomUUID();
      try {
        await env.DB.prepare(
          "INSERT INTO owner_upi_accounts (id,merchant_id,label,upi_id,payee_name) VALUES (?,?,?,?,?)"
        ).bind(id, merchantId, label, upiId, payeeName).run();
      } catch (err) {
        if (/UNIQUE/i.test(String(err?.message || err))) {
          return fail("This UPI ID is already saved", 409, "upi_exists");
        }
        throw err;
      }
      const row = await env.DB.prepare("SELECT * FROM owner_upi_accounts WHERE id=?").bind(id).first();
      return respond({ upi_account: { ...row, is_active: Boolean(row.is_active) }, bank_verified: false }, 201);
    }
    if (sub === "upi-accounts/confirm-collection" && method === "POST") {
      const body = await readJsonBody(request);
      if (body?.attestation !== true) {
        return fail("Explicit attestation that this is your own personal UPI is required", 400, "attestation_required");
      }
      if (!profile?.upi_id || !profile?.payee_name) {
        return fail("No active UPI account to confirm", 409, "collection_not_configured");
      }
      const settings = await getOwnerSettings(env, merchantId);
      if (settings.paused) return fail("Collection is paused; unpause first", 409, "collection_paused");
      await env.DB.prepare(
        "UPDATE owner_profile SET collection_enabled=1, confirmed_at=datetime('now'), updated_at=datetime('now') WHERE id='owner'"
      ).run();
      await env.DB.prepare(
        "UPDATE owner_upi_accounts SET confirmed_at=datetime('now'), updated_at=datetime('now') WHERE merchant_id=? AND is_active=1"
      ).bind(merchantId).run().catch(() => {});
      return respond({ ok: true, collection_enabled: true, upi_id: profile.upi_id, bank_verified: false });
    }
    const upiActivate = sub.match(/^upi-accounts\/([A-Za-z0-9-]{8,64})\/activate$/);
    if (upiActivate && method === "POST") {
      const body = await readJsonBody(request);
      if (body?.confirm_collection_reset !== true) {
        return fail(
          "Switching UPI resets collection until you re-confirm. Send {confirm_collection_reset:true}.",
          400, "collection_reset_confirmation_required");
      }
      const account = await env.DB.prepare(
        "SELECT * FROM owner_upi_accounts WHERE id=? AND merchant_id=? LIMIT 1"
      ).bind(upiActivate[1], merchantId).first();
      if (!account) return fail("UPI account not found", 404, "not_found");
      await env.DB.batch([
        env.DB.prepare("UPDATE owner_upi_accounts SET is_active=0, updated_at=datetime('now') WHERE merchant_id=?").bind(merchantId),
        env.DB.prepare("UPDATE owner_upi_accounts SET is_active=1, confirmed_at=NULL, updated_at=datetime('now') WHERE id=? AND merchant_id=?").bind(account.id, merchantId),
        env.DB.prepare(
          `INSERT INTO owner_profile (id,merchant_id,owner_email,upi_id,payee_name,collection_enabled,confirmed_at,bank_verified)
           VALUES ('owner',?,?,?,?,0,NULL,0)
           ON CONFLICT(id) DO UPDATE SET upi_id=excluded.upi_id, payee_name=excluded.payee_name,
             collection_enabled=0, confirmed_at=NULL, updated_at=datetime('now')`
        ).bind(merchantId, session.email, account.upi_id, account.payee_name)
      ]);
      return respond({
        ok: true, active_upi_id: account.upi_id, payee_name: account.payee_name,
        collection_enabled: false, collection_reset: true, bank_verified: false,
        note: "Collection reset. Re-confirm with POST upi-accounts/confirm-collection {attestation:true}."
      });
    }
    const upiMatch = sub.match(/^upi-accounts\/([A-Za-z0-9-]{8,64})$/);
    if (upiMatch && ["DELETE", "PATCH"].includes(method)) {
      const account = await env.DB.prepare(
        "SELECT * FROM owner_upi_accounts WHERE id=? AND merchant_id=? LIMIT 1"
      ).bind(upiMatch[1], merchantId).first();
      if (!account) return fail("UPI account not found", 404, "not_found");
      if (method === "DELETE") {
        if (account.is_active) return fail("Active UPI account cannot be deleted; switch first", 409, "upi_active");
        await env.DB.prepare("DELETE FROM owner_upi_accounts WHERE id=? AND merchant_id=?")
          .bind(account.id, merchantId).run();
        return respond({ ok: true, deleted: true, bank_verified: false });
      }
      const body = await readJsonBody(request) || {};
      await env.DB.prepare(
        "UPDATE owner_upi_accounts SET label=?, updated_at=datetime('now') WHERE id=? AND merchant_id=?"
      ).bind(text(body.label ?? account.label, 80), account.id, merchantId).run();
      const updated = await env.DB.prepare("SELECT * FROM owner_upi_accounts WHERE id=?").bind(account.id).first();
      return respond({ upi_account: { ...updated, is_active: Boolean(updated.is_active) }, bank_verified: false });
    }

    // -------------------------------------------------------- telegram
    if (sub === "telegram" && method === "GET") {
      const cfg = await env.DB.prepare(
        "SELECT * FROM owner_telegram_config WHERE id='owner' LIMIT 1").first().catch(() => null);
      return respond({
        telegram: {
          configured: Boolean(cfg?.bot_token_encrypted && cfg?.chat_id),
          enabled: Boolean(cfg?.enabled),
          chat_id_masked: cfg?.chat_id ? "****" + String(cfg.chat_id).slice(-4) : null,
          token_configured: Boolean(cfg?.bot_token_encrypted),
          notify_observed: cfg ? Boolean(cfg.notify_observed) : true,
          notify_confirmed: cfg ? Boolean(cfg.notify_confirmed) : true,
          last_sent_at: cfg?.last_sent_at || null, last_error: cfg?.last_error || null
        }, bank_verified: false
      });
    }
    if (sub === "telegram" && ["PUT", "PATCH", "POST"].includes(method)) {
      const body = await readJsonBody(request);
      if (!body) return fail("Invalid JSON body", 400, "invalid_body");
      const existing = await env.DB.prepare(
        "SELECT * FROM owner_telegram_config WHERE id='owner' LIMIT 1").first().catch(() => null);
      let tokenEncrypted = existing?.bot_token_encrypted || null;
      if (body.bot_token !== undefined && body.bot_token !== null && body.bot_token !== "") {
        const token = text(body.bot_token, 200);
        if (!/^\d{5,}:[A-Za-z0-9_-]{20,}$/.test(token)) {
          return fail("bot_token does not look like a Telegram bot token", 400, "invalid_bot_token");
        }
        if (!env.WEBHOOK_ENCRYPTION_KEY) {
          return fail("Token encryption is not configured (WEBHOOK_ENCRYPTION_KEY)", 503, "encryption_not_configured");
        }
        tokenEncrypted = await encryptSecret(token, env.WEBHOOK_ENCRYPTION_KEY);
      }
      const chatId = body.chat_id !== undefined ? text(body.chat_id, 40) || null : existing?.chat_id || null;
      await env.DB.prepare(
        `INSERT INTO owner_telegram_config
           (id,merchant_id,enabled,chat_id,bot_token_encrypted,notify_observed,notify_confirmed)
         VALUES ('owner',?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled, chat_id=excluded.chat_id,
           bot_token_encrypted=excluded.bot_token_encrypted,
           notify_observed=excluded.notify_observed, notify_confirmed=excluded.notify_confirmed,
           updated_at=datetime('now')`
      ).bind(merchantId,
        body.enabled === undefined ? (existing ? Number(existing.enabled) : 1) : body.enabled ? 1 : 0,
        chatId, tokenEncrypted,
        body.notify_observed === undefined ? (existing ? Number(existing.notify_observed) : 1) : body.notify_observed ? 1 : 0,
        body.notify_confirmed === undefined ? (existing ? Number(existing.notify_confirmed) : 1) : body.notify_confirmed ? 1 : 0
      ).run();
      // Token is never returned.
      return respond({ ok: true, configured: Boolean(tokenEncrypted && chatId),
        token_configured: Boolean(tokenEncrypted), bank_verified: false });
    }
    if (sub === "telegram" && method === "DELETE") {
      await env.DB.prepare("DELETE FROM owner_telegram_config WHERE id='owner'").run().catch(() => {});
      return respond({ ok: true, configured: false, bank_verified: false });
    }
    if (sub === "telegram/test" && method === "POST") {
      const result = await notifyTelegram(env, "telegram.test", {
        id: null, reference: "TEST", payable_amount_minor: 0,
        confirmation_label: "PAYNEX Telegram test message" });
      return respond({ ok: result.sent, ...result, bank_verified: false }, result.sent ? 200 : 502);
    }

    // ------------------------------------------------------ HMAC tester
    if (sub === "hmac/test" && method === "POST") {
      const body = await readJsonBody(request);
      if (!body) return fail("Invalid JSON body", 400, "invalid_body");
      let message = text(body.message ?? body.payload ?? "", 4096);
      let secret = typeof body.secret === "string" ? body.secret : null;
      if (body.order_id && body.status && body.timestamp) {
        message = `${text(body.order_id, 64)}.${text(body.status, 40)}.${Number(body.timestamp)}`;
      }
      if (!secret && body.app_id) {
        const mode = body.mode === "test" ? "test" : "live";
        const endpoint = await env.DB.prepare(
          "SELECT secret_encrypted FROM gateway_webhook_endpoints WHERE app_id=? AND mode=? AND enabled=1 LIMIT 1"
        ).bind(text(body.app_id, 64), mode).first().catch(() => null);
        if (!endpoint) return fail("No enabled webhook endpoint for app/mode", 404, "not_found");
        secret = await decryptSecret(endpoint.secret_encrypted, env.WEBHOOK_ENCRYPTION_KEY);
      }
      if (!secret || !message) {
        return fail("Provide {secret,message} or {app_id,mode,order_id,status,timestamp}", 400, "invalid_hmac_request");
      }
      const signature = await hmacHex(secret, message);
      const supplied = text(body.signature || "", 128).toLowerCase().replace(/^v1=/, "");
      return respond({
        message, signature,
        valid: supplied ? supplied === signature : null,
        algorithm: "HMAC-SHA256 hex", bank_verified: false
      });
    }

    // ---------------------------------------------------- webhook logs
    if (sub === "webhook-logs" && method === "GET") {
      const statusFilter = text(url.searchParams.get("status") || "", 20);
      const args = [];
      let where = "1=1";
      if (statusFilter) { where += " AND d.status=?"; args.push(statusFilter); }
      const rows = await env.DB.prepare(
        `SELECT d.id AS delivery_id,d.status,d.attempt,d.response_status,d.next_retry_at,
                d.created_at,d.updated_at,e.id AS event_id,e.event_type,e.order_id,e.app_id,
                ep.url AS endpoint_url
           FROM gateway_webhook_deliveries d
           JOIN gateway_webhook_events e ON e.id=d.event_id
           JOIN gateway_webhook_endpoints ep ON ep.id=d.endpoint_id
          WHERE ${where} ORDER BY d.created_at DESC LIMIT 100`
      ).bind(...args).all().catch(() => ({ results: [] }));
      return respond({ webhook_logs: rows.results || [], bank_verified: false });
    }
    if (sub === "webhook-logs/retry-due" && method === "POST") {
      const gateway = await import("./gateway.js");
      const result = await gateway.retryDueWebhooks(env);
      return respond({ ok: true, ...result, bank_verified: false });
    }
    const webhookRetry = sub.match(/^webhook-logs\/([A-Za-z0-9-]{8,64})\/retry$/);
    if (webhookRetry && method === "POST") {
      const gateway = await import("./gateway.js");
      if (typeof gateway.retryWebhookDelivery !== "function") {
        return fail("Single-delivery retry is unavailable", 501, "not_implemented");
      }
      const result = await gateway.retryWebhookDelivery(env, webhookRetry[1]);
      return respond({ ok: Boolean(result.delivered), delivery_id: webhookRetry[1], ...result, bank_verified: false },
        result.reason === "delivery_not_found" ? 404 : 200);
    }

    // ------------------------------------------- api logs / idempotency
    if (sub === "api-logs" && method === "GET") {
      const rows = await env.DB.prepare(
        `SELECT id,method,path,status,duration_ms,actor,created_at
           FROM owner_api_request_logs WHERE merchant_id=? ORDER BY created_at DESC LIMIT 200`
      ).bind(merchantId).all().catch(() => ({ results: [] }));
      return respond({ api_logs: rows.results || [], bank_verified: false });
    }
    if (sub === "idempotency" && method === "GET") {
      const rows = await env.DB.prepare(
        `SELECT scope,key_hash,request_hash,resource_id,response_json,created_at
           FROM owner_idempotency_keys ORDER BY created_at DESC LIMIT 100`
      ).all().catch(() => ({ results: [] }));
      return respond({
        idempotency_keys: (rows.results || []).map((r) => {
          let response = null;
          try { response = redactSecrets(JSON.parse(r.response_json || "null")); } catch { response = null; }
          return {
            scope: r.scope, key_hash_prefix: String(r.key_hash).slice(0, 12),
            request_hash_prefix: String(r.request_hash || "").slice(0, 12),
            resource_id: r.resource_id, created_at: r.created_at, response
          };
        }), bank_verified: false
      });
    }
    if (sub === "utr-reviews" && method === "GET") {
      const rows = await env.DB.prepare(
        `SELECT id,order_id,reason,status,detail_json,created_at FROM owner_utr_reviews
          WHERE merchant_id=? ORDER BY created_at DESC LIMIT 100`
      ).bind(merchantId).all().catch(() => ({ results: [] }));
      return respond({
        utr_reviews: (rows.results || []).map((r) => ({
          ...r, detail: JSON.parse(r.detail_json || "{}"), duplicate_utr: r.reason === "duplicate_utr"
        })), bank_verified: false
      });
    }

    // ------------------------------------------------------ playground
    if (sub === "playground" && method === "POST") {
      const body = await readJsonBody(request, 32768);
      if (!body) return fail("Invalid JSON body", 400, "invalid_body");
      const targetMethod = text(body.method || "GET", 10).toUpperCase();
      const targetPath = text(body.path || "", 300);
      const allowlisted =
        /^\/api\/v1\/owner\/(profile|orders(\/[A-Za-z0-9-]{8,64}(\/(cancel|confirm|reject))?)?|dashboard\/(stats|timeseries)|ledger(\/summary)?|payment-links(\/[A-Za-z0-9-]{8,64}(\/disable)?)?|master\/[a-z0-9/_-]+)$/.test(targetPath.split("?")[0]) &&
        !targetPath.includes("playground") && !targetPath.includes("telegram");
      if (!["GET", "POST", "PATCH", "PUT", "DELETE"].includes(targetMethod) || !allowlisted) {
        return fail("Playground only allows owner-session internal routes", 403, "playground_not_allowlisted");
      }
      if (typeof opts.dispatch !== "function") {
        return fail("Playground dispatcher is not wired", 501, "playground_unavailable");
      }
      const subRequest = new Request(new URL(targetPath, url.origin).toString(), {
        method: targetMethod,
        headers: {
          "content-type": "application/json",
          authorization: request.headers.get("authorization") || "",
          ...(body.idempotency_key ? { "idempotency-key": text(body.idempotency_key, 200) } : {})
        },
        body: targetMethod === "GET" || body.body === undefined
          ? undefined : JSON.stringify(body.body)
      });
      const t0 = Date.now();
      const subResponse = await opts.dispatch(subRequest);
      const rawText = await subResponse.text();
      let parsed = null;
      try { parsed = JSON.parse(rawText); } catch { parsed = null; }
      return respond({
        status: subResponse.status, duration_ms: Date.now() - t0,
        response: parsed === null ? rawText.slice(0, 4000) : redactSecrets(parsed),
        bank_verified: false
      });
    }

    // ----------------------------------------------------- diagnostics
    if (sub === "diagnostics" && method === "POST") {
      const body = await readJsonBody(request, 32768);
      const event = text(body?.event || "", 120);
      if (!event) return fail("event is required", 400, "invalid_diagnostic");
      const level = ["debug", "info", "warn", "error"].includes(body.level) ? body.level : "info";
      const id = crypto.randomUUID();
      await env.DB.prepare(
        `INSERT INTO owner_diagnostics (id,merchant_id,level,event,message,context_json,app_version)
         VALUES (?,?,?,?,?,?,?)`
      ).bind(id, merchantId, level, event, text(body.message || "", 1000) || null,
        JSON.stringify(redactSecrets(
          body.context && typeof body.context === "object" ? body.context : {})).slice(0, 8192),
        text(body.app_version || "", 40) || null).run();
      return respond({ ok: true, diagnostic_id: id, bank_verified: false }, 201);
    }
    if (sub === "diagnostics" && method === "GET") {
      const level = text(url.searchParams.get("level") || "", 10);
      const args = [merchantId];
      let where = "merchant_id=?";
      if (level) { where += " AND level=?"; args.push(level); }
      const rows = await env.DB.prepare(
        `SELECT * FROM owner_diagnostics WHERE ${where} ORDER BY created_at DESC LIMIT 200`
      ).bind(...args).all().catch(() => ({ results: [] }));
      return respond({
        diagnostics: (rows.results || []).map((r) => ({
          ...r, context: JSON.parse(r.context_json || "{}") })),
        bank_verified: false
      });
    }

    // ------------------------------------------- LocalProof evidence API
    if (sub === "localproof/reconcile" && method === "POST") {
      const reconciled = await reconcileUnmatched(env, merchantId);
      return respond({ ok: true, ...reconciled }, 200);
    }
    if (sub === "localproof/evidence" && method === "POST") {
      const body = await readJsonBody(request);
      if (!body) return fail("Invalid JSON body", 400, "invalid_body");
      if (body.utr !== undefined && body.utr !== null && body.utr !== "" &&
          !UTR_RE.test(text(body.utr, 30))) {
        return fail("Invalid UTR format", 400, "invalid_utr");
      }
      if ((body.source_package || body.app_package) &&
          !PACKAGE_RE.test(text(body.source_package || body.app_package, 180))) {
        return fail("Invalid source_package", 400, "invalid_package");
      }
      // Raw notification/SMS text is never accepted or stored.
      if (body.notification_text !== undefined || body.sms_text !== undefined || body.raw_text !== undefined) {
        return fail("Raw notification/SMS text is prohibited; send minimised parsed fields", 400, "raw_text_prohibited");
      }
      const result = await ingestEvidence(env, merchantId, {
        source: body.source || "localproof_notification",
        source_package: body.source_package || body.app_package, app_label: body.app_label,
        device_id: body.device_id, amount_minor: body.amount_minor,
        direction: body.direction || "credit", utr: body.utr,
        observed_at: body.observed_at, order_id: body.order_id,
        auto_confirm: body.auto_confirm, test: body.test, sandbox: body.sandbox,
        payee_vpa: body.payee_vpa, payee_name: body.payee_name,
        dedupe_key: body.dedupe_key
      });
      return respond(result, result.http_status || 202);
    }
    if ((sub === "localproof/evidence" && method === "GET") ||
        (sub === "localproof/evidence/list" && method === "GET")) {
      const rows = await env.DB.prepare(
        `SELECT id,source,source_package,app_label,device_id,amount_minor,direction,
                utr_masked,observed_at,order_id,unmatched_credit_id,outcome,duplicate_utr,created_at
           FROM owner_evidence WHERE merchant_id=? ORDER BY created_at DESC LIMIT 100`
      ).bind(merchantId).all().catch(() => ({ results: [] }));
      return respond({
        evidence: (rows.results || []).map((r) => ({ ...r, duplicate_utr: Boolean(r.duplicate_utr) })),
        bank_verified: false
      });
    }
    if (sub === "localproof/devices" && method === "GET") {
      const rows = await env.DB.prepare(
        `SELECT id,label,status,enrolled_at,last_seen_at,revoked_at,created_at
           FROM localproof_devices WHERE merchant_id=? ORDER BY created_at DESC LIMIT 50`
      ).bind(merchantId).all().catch(() => ({ results: [] }));
      const settings = await getOwnerSettings(env, merchantId);
      return respond({
        devices: rows.results || [],
        auto_confirm_enabled: settings.auto_confirm_notification_enabled,
        trusted_notification_packages: settings.trusted_notification_packages,
        risk_note: AUTO_CONFIRM_RISK_NOTE, bank_verified: false
      });
    }
    const deviceRevoke = sub.match(/^localproof\/devices\/([A-Za-z0-9-]{8,64})\/revoke$/);
    if (deviceRevoke && method === "POST") {
      const res = await env.DB.prepare(
        "UPDATE localproof_devices SET status='revoked', revoked_at=datetime('now') WHERE id=? AND merchant_id=? AND status='active'"
      ).bind(deviceRevoke[1], merchantId).run().catch(() => ({ meta: { changes: 0 } }));
      const changed = Number(res.meta?.changes || 0) === 1;
      return respond({ ok: changed, revoked: changed, device_id: deviceRevoke[1], bank_verified: false },
        changed ? 200 : 404);
    }

    // ---------------------------------------------------- parser rules
    if (sub === "parser-rules" && method === "GET") {
      const rows = await env.DB.prepare(
        "SELECT * FROM owner_parser_rules WHERE merchant_id=? ORDER BY priority ASC, created_at DESC LIMIT 100"
      ).bind(merchantId).all().catch(() => ({ results: [] }));
      return respond({
        parser_rules: (rows.results || []).map((r) => ({
          ...r, enabled: Boolean(r.enabled), trusted: Boolean(r.trusted) })),
        bank_verified: false
      });
    }
    if (sub === "parser-rules" && method === "POST") {
      const body = await readJsonBody(request);
      const name = text(body?.name || "", 100);
      if (!name) return fail("name is required", 400, "invalid_rule");
      if (body.source_package && !PACKAGE_RE.test(text(body.source_package, 180))) {
        return fail("Invalid source_package", 400, "invalid_package");
      }
      for (const field of ["amount_regex", "utr_regex"]) {
        if (body[field]) {
          if (String(body[field]).length > 200) return fail(field + " is too long", 400, "invalid_regex");
          try { new RegExp(body[field]); } catch { return fail(field + " is not a valid regex", 400, "invalid_regex"); }
        }
      }
      const id = crypto.randomUUID();
      await env.DB.prepare(
        `INSERT INTO owner_parser_rules
           (id,merchant_id,name,source_package,app_label,direction,amount_regex,utr_regex,enabled,trusted,priority)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)`
      ).bind(id, merchantId, name, text(body.source_package || "", 180) || null,
        text(body.app_label || "", 80) || null,
        ["credit", "debit", "unknown"].includes(body.direction) ? body.direction : "credit",
        text(body.amount_regex || "", 200) || null, text(body.utr_regex || "", 200) || null,
        body.enabled === false ? 0 : 1, body.trusted ? 1 : 0,
        Math.max(1, Math.min(999, Number(body.priority || 100) || 100))).run();
      const row = await env.DB.prepare("SELECT * FROM owner_parser_rules WHERE id=?").bind(id).first();
      return respond({ parser_rule: { ...row, enabled: Boolean(row.enabled), trusted: Boolean(row.trusted) }, bank_verified: false }, 201);
    }
    if (sub === "parser-rules/test" && method === "POST") {
      const body = await readJsonBody(request);
      const sample = text(body?.text || "", 2000);
      if (!sample) return fail("text sample is required (processed in memory, never stored)", 400, "invalid_sample");
      const rules = await env.DB.prepare(
        `SELECT * FROM owner_parser_rules WHERE merchant_id=? AND enabled=1
           AND (source_package IS NULL OR source_package=?)
          ORDER BY priority ASC LIMIT 20`
      ).bind(merchantId, text(body.source_package || "", 180)).all().catch(() => ({ results: [] }));
      let amountMinor = null, utr = null, matchedRule = null;
      for (const rule of rules.results || []) {
        try {
          if (rule.amount_regex && amountMinor === null) {
            const m = sample.match(new RegExp(rule.amount_regex));
            if (m) {
              const value = parseFloat(String(m[1] ?? m[0]).replace(/,/g, ""));
              if (Number.isFinite(value)) amountMinor = Math.round(value * 100);
            }
          }
          if (rule.utr_regex && !utr) {
            const m = sample.match(new RegExp(rule.utr_regex));
            if (m) utr = text(m[1] ?? m[0], 30);
          }
          if (amountMinor !== null || utr) { matchedRule = rule.id; break; }
        } catch { /* invalid stored regex is skipped */ }
      }
      if (amountMinor === null) {
        const m = sample.match(/(?:Rs\.?|INR|₹)\s*([0-9,]+(?:\.[0-9]{1,2})?)/i);
        if (m) amountMinor = Math.round(parseFloat(m[1].replace(/,/g, "")) * 100);
      }
      if (!utr) {
        const m = sample.match(/\b(?:UTR|Ref(?:erence)?(?:\s*No)?)[:\s]*([A-Za-z0-9]{8,30})\b/i);
        if (m) utr = m[1];
      }
      return respond({
        amount_minor: amountMinor, utr_masked: utr ? maskUtr(utr) : null,
        matched_rule_id: matchedRule, stored: false, bank_verified: false
      });
    }
    const parserMatch = sub.match(/^parser-rules\/([A-Za-z0-9-]{8,64})$/);
    if (parserMatch && ["PATCH", "DELETE"].includes(method)) {
      const rule = await env.DB.prepare(
        "SELECT * FROM owner_parser_rules WHERE id=? AND merchant_id=? LIMIT 1"
      ).bind(parserMatch[1], merchantId).first();
      if (!rule) return fail("Parser rule not found", 404, "not_found");
      if (method === "DELETE") {
        await env.DB.prepare("DELETE FROM owner_parser_rules WHERE id=? AND merchant_id=?")
          .bind(rule.id, merchantId).run();
        return respond({ ok: true, deleted: true, bank_verified: false });
      }
      const body = await readJsonBody(request) || {};
      await env.DB.prepare(
        `UPDATE owner_parser_rules SET name=?, source_package=?, app_label=?, direction=?,
           amount_regex=?, utr_regex=?, enabled=?, trusted=?, priority=?, updated_at=datetime('now')
         WHERE id=? AND merchant_id=?`
      ).bind(text(body.name ?? rule.name, 100),
        body.source_package !== undefined ? text(body.source_package, 180) || null : rule.source_package,
        body.app_label !== undefined ? text(body.app_label, 80) || null : rule.app_label,
        ["credit", "debit", "unknown"].includes(body.direction) ? body.direction : rule.direction,
        body.amount_regex !== undefined ? text(body.amount_regex, 200) || null : rule.amount_regex,
        body.utr_regex !== undefined ? text(body.utr_regex, 200) || null : rule.utr_regex,
        body.enabled === undefined ? Number(rule.enabled) : body.enabled ? 1 : 0,
        body.trusted === undefined ? Number(rule.trusted) : body.trusted ? 1 : 0,
        Math.max(1, Math.min(999, Number(body.priority ?? rule.priority) || 100)),
        rule.id, merchantId).run();
      const updated = await env.DB.prepare("SELECT * FROM owner_parser_rules WHERE id=?").bind(rule.id).first();
      return respond({ parser_rule: { ...updated, enabled: Boolean(updated.enabled), trusted: Boolean(updated.trusted) }, bank_verified: false });
    }

    // ------------------------------------------------------ bank match
    if (sub === "bank-match" && method === "GET") {
      const statusFilter = text(url.searchParams.get("status") || "", 20);
      const args = [merchantId];
      let where = "merchant_id=?";
      if (statusFilter) { where += " AND status=?"; args.push(statusFilter); }
      const rows = await env.DB.prepare(
        `SELECT * FROM owner_bank_matches WHERE ${where} ORDER BY created_at DESC LIMIT 100`
      ).bind(...args).all().catch(() => ({ results: [] }));
      return respond({
        bank_matches: (rows.results || []).map((r) => ({
          ...r, amount_minor: Number(r.amount_minor), ticked: r.status === "matched",
          detail: JSON.parse(r.detail_json || "{}") })),
        bank_verified: false
      });
    }
    if (sub === "bank-match/import-csv" && method === "POST") {
      const body = await readJsonBody(request, 262144);
      const csv = String(body?.csv || "");
      if (!csv) return fail("csv text is required", 400, "invalid_csv");
      const rows = parseCsv(csv);
      if (rows.length < 2) return fail("CSV needs a header row and at least one data row", 400, "invalid_csv");
      const header = rows[0].map((h) => String(h).trim().toLowerCase().replace(/[^a-z0-9]+/g, "_"));
      const col = (...names) => header.findIndex((h) => names.includes(h));
      const dateIdx = col("date", "value_date", "txn_date", "transaction_date");
      const amountIdx = col("amount", "credit", "deposit", "amount_inr");
      const amountMinorIdx = col("amount_minor");
      const utrIdx = col("utr", "reference", "ref_no", "reference_no", "utr_no");
      const narrationIdx = col("narration", "description", "particulars", "remarks");
      if (amountIdx < 0 && amountMinorIdx < 0) {
        return fail("CSV needs an amount (rupees) or amount_minor column", 400, "invalid_csv");
      }
      let matched = 0, review = 0, unmatched = 0, observed = 0;
      const results = [];
      for (const cells of rows.slice(1, 501)) {
        let amountMinor = null;
        if (amountMinorIdx >= 0) amountMinor = Math.round(Number(String(cells[amountMinorIdx]).replace(/,/g, "")));
        else {
          const rupees = parseFloat(String(cells[amountIdx] || "").replace(/[^0-9.\-]/g, ""));
          if (Number.isFinite(rupees) && rupees > 0) amountMinor = Math.round(rupees * 100);
        }
        if (!Number.isSafeInteger(amountMinor) || amountMinor < 1) continue;
        const rawUtr = utrIdx >= 0 ? text(cells[utrIdx], 30).toUpperCase() : "";
        const utrHash = rawUtr && UTR_RE.test(rawUtr) ? await sha256Hex(rawUtr) : null;
        const valueDate = dateIdx >= 0 ? text(cells[dateIdx], 40) || null : null;
        const narration = narrationIdx >= 0 ? text(cells[narrationIdx], 200) : null;
        // Auto-match by UTR + amount + date window, else amount + date.
        let candidates = [];
        if (utrHash) {
          const byUtr = await env.DB.prepare(
            `SELECT * FROM owner_orders WHERE merchant_id=? AND utr_hash=?
               AND payable_amount_minor=? AND COALESCE(mode,'live')='live' LIMIT 5`
          ).bind(merchantId, utrHash, amountMinor).all().catch(() => ({ results: [] }));
          candidates = byUtr.results || [];
          if (candidates.length === 0) {
            const byEvidence = await env.DB.prepare(
              `SELECT o.* FROM owner_evidence e JOIN owner_orders o ON o.id=e.order_id
                WHERE e.merchant_id=? AND e.utr_hash=? AND o.payable_amount_minor=? LIMIT 5`
            ).bind(merchantId, utrHash, amountMinor).all().catch(() => ({ results: [] }));
            candidates = byEvidence.results || [];
          }
        }
        if (candidates.length === 0) {
          const byAmount = await env.DB.prepare(
            `SELECT * FROM owner_orders WHERE merchant_id=? AND payable_amount_minor=?
               AND COALESCE(mode,'live')='live' AND status IN ('pending','observed_paid','confirmed')
               AND datetime(created_at) >= datetime('now','-30 days')
              ORDER BY datetime(created_at) DESC, rowid DESC LIMIT 5`
          ).bind(merchantId, amountMinor).all().catch(() => ({ results: [] }));
          candidates = byAmount.results || [];
        }
        const valueMs = valueDate ? Date.parse(valueDate) : NaN;
        if (Number.isFinite(valueMs)) {
          candidates = candidates.filter((o) => {
            const createdMs = parseDbTime(o.created_at);
            return !Number.isFinite(createdMs) ||
              (valueMs >= createdMs - 2 * 86400000 && valueMs <= createdMs + 30 * 86400000);
          });
        }
        if (candidates.length === 1) {
          const order = candidates[0];
          await recordBankMatch(env, merchantId, {
            orderId: order.id, source: "statement_csv", amountMinor, utrHash,
            utrMasked: rawUtr ? maskUtr(rawUtr) : null, valueDate, narration,
            status: "matched",
            detail: { auto_matched: true, by: utrHash ? "utr_amount_date" : "amount_date" } });
          matched++;
          // Statement CSV auto-matches and ticks, but never auto-confirms:
          // CSV provenance is not bank-authenticated.
          if (order.status === "pending") {
            await markObserved(env, order, { utrHash, utrMasked: rawUtr ? maskUtr(rawUtr) : null, allowExpired: true });
            observed++;
          }
          results.push({ amount_minor: amountMinor, order_id: order.id, outcome: "matched" });
        } else if (candidates.length > 1) {
          await recordBankMatch(env, merchantId, {
            source: "statement_csv", amountMinor, utrHash,
            utrMasked: rawUtr ? maskUtr(rawUtr) : null, valueDate, narration,
            status: "review", detail: { candidate_order_ids: candidates.map((c) => c.id) } });
          review++;
          results.push({ amount_minor: amountMinor, outcome: "review", candidate_order_ids: candidates.map((c) => c.id) });
        } else {
          await recordBankMatch(env, merchantId, {
            source: "statement_csv", amountMinor, utrHash,
            utrMasked: rawUtr ? maskUtr(rawUtr) : null, valueDate, narration,
            status: "unmatched", detail: {} });
          unmatched++;
          results.push({ amount_minor: amountMinor, outcome: "unmatched" });
        }
      }
      return respond({ ok: true, matched, review, unmatched, observed, results, bank_verified: false,
        note: "Statement CSV auto-matches and ticks bank match; it never auto-confirms (bank_verified stays false)." });
    }
    const bankMatchAction = sub.match(/^bank-match\/([A-Za-z0-9-]{8,64})\/(accept|dismiss)$/);
    if (bankMatchAction && method === "POST") {
      const row = await env.DB.prepare(
        "SELECT * FROM owner_bank_matches WHERE id=? AND merchant_id=? LIMIT 1"
      ).bind(bankMatchAction[1], merchantId).first();
      if (!row) return fail("Bank match not found", 404, "not_found");
      if (bankMatchAction[2] === "dismiss") {
        await env.DB.prepare(
          "UPDATE owner_bank_matches SET status='dismissed', updated_at=datetime('now') WHERE id=?"
        ).bind(row.id).run();
        return respond({ ok: true, bank_match_id: row.id, status: "dismissed", bank_verified: false });
      }
      const body = await readJsonBody(request) || {};
      const orderId = text(body.order_id || row.order_id || "", 64);
      const order = await env.DB.prepare(
        "SELECT * FROM owner_orders WHERE id=? AND merchant_id=? LIMIT 1"
      ).bind(orderId, merchantId).first();
      if (!order) return fail("Order not found", 404, "not_found");
      if (Number(order.payable_amount_minor) !== Number(row.amount_minor)) {
        return fail("Bank-match amount does not match order payable amount", 422, "amount_mismatch");
      }
      await env.DB.prepare(
        `UPDATE owner_bank_matches SET status='matched', order_id=?, matched_at=datetime('now'),
           updated_at=datetime('now') WHERE id=?`
      ).bind(order.id, row.id).run();
      if (order.status === "pending") {
        await markObserved(env, order, { utrHash: row.utr_hash, utrMasked: row.utr_masked, allowExpired: true });
      }
      return respond({ ok: true, bank_match_id: row.id, order_id: order.id, ticked: true,
        order_status: order.status === "pending" ? "observed_paid" : order.status,
        bank_verified: false });
    }

    // ---------------------------------------------------------- sweep
    if (sub === "sweep/reminders" && method === "GET") {
      const rows = await env.DB.prepare(
        `SELECT * FROM owner_sweep_reminders WHERE merchant_id=? AND acknowledged_at IS NULL
          ORDER BY created_at DESC LIMIT 50`
      ).bind(merchantId).all().catch(() => ({ results: [] }));
      const legacy = await env.DB.prepare(
        `SELECT id,kind,summary_json,created_at FROM personal_sweep_reminders
          WHERE merchant_id=? AND acknowledged_at IS NULL ORDER BY created_at DESC LIMIT 50`
      ).bind(merchantId).all().catch(() => ({ results: [] }));
      const mapRow = (r, source) => ({
        id: r.id, kind: r.kind, source,
        summary: JSON.parse(r.summary_json || "{}"), created_at: r.created_at });
      return respond({
        reminders: [
          ...(rows.results || []).map((r) => mapRow(r, "owner")),
          ...(legacy.results || []).map((r) => mapRow(r, "personal_lane"))
        ], bank_verified: false
      });
    }
    if (sub === "sweep/run" && method === "POST") {
      const expired = await env.DB.prepare(
        "UPDATE owner_orders SET status='expired', updated_at=datetime('now') WHERE merchant_id=? AND status='pending' AND datetime(expires_at)<=datetime('now')"
      ).bind(merchantId).run().catch(() => ({ meta: { changes: 0 } }));
      const pendingRow = await env.DB.prepare(
        "SELECT COUNT(*) AS cnt FROM owner_orders WHERE merchant_id=? AND status IN ('pending','observed_paid') AND COALESCE(mode,'live')='live'"
      ).bind(merchantId).first().catch(() => null);
      const unmatchedRow = await env.DB.prepare(
        "SELECT COUNT(*) AS cnt FROM owner_unmatched_credits WHERE merchant_id=? AND status='open'"
      ).bind(merchantId).first().catch(() => null);
      const day = new Date().toISOString().slice(0, 10);
      let remindersCreated = 0;
      const plan = [
        ["pending_orders", Number(pendingRow?.cnt || 0)],
        ["unmatched_credits", Number(unmatchedRow?.cnt || 0)]
      ];
      for (const [kind, count] of plan) {
        if (count < 1) continue;
        const res = await env.DB.prepare(
          `INSERT OR IGNORE INTO owner_sweep_reminders (id,merchant_id,kind,dedupe_key,summary_json)
           VALUES (?,?,?,?,?)`
        ).bind(crypto.randomUUID(), merchantId, kind,
          `${merchantId}:${kind}:${day}`,
          JSON.stringify({ count, day })).run().catch(() => ({ meta: { changes: 0 } }));
        remindersCreated += Number(res.meta?.changes || 0);
      }
      return respond({
        ok: true, expired_orders: Number(expired.meta?.changes || 0),
        pending_orders: Number(pendingRow?.cnt || 0),
        unmatched_credits: Number(unmatchedRow?.cnt || 0),
        reminders_created: remindersCreated, bank_verified: false,
        note: "Sweep expires stale orders and raises reminders. It never confirms a payment."
      });
    }
    const sweepAck = sub.match(/^sweep\/reminders\/([A-Za-z0-9-]{8,64})\/acknowledge$/);
    if (sweepAck && method === "POST") {
      const body = await readJsonBody(request) || {};
      let res = await env.DB.prepare(
        `UPDATE owner_sweep_reminders SET acknowledged_at=datetime('now'), acknowledged_note=?
          WHERE id=? AND merchant_id=? AND acknowledged_at IS NULL`
      ).bind(text(body.note || "", 200) || null, sweepAck[1], merchantId).run().catch(() => ({ meta: { changes: 0 } }));
      if (Number(res.meta?.changes || 0) === 0) {
        res = await env.DB.prepare(
          `UPDATE personal_sweep_reminders SET acknowledged_at=datetime('now'), acknowledged_note=?
            WHERE id=? AND merchant_id=? AND acknowledged_at IS NULL`
        ).bind(text(body.note || "", 200) || null, sweepAck[1], merchantId).run().catch(() => ({ meta: { changes: 0 } }));
      }
      const changed = Number(res.meta?.changes || 0) === 1;
      return respond({ ok: changed, acknowledged: changed, reminder_id: sweepAck[1], bank_verified: false },
        changed ? 200 : 404);
    }


    // ------------------------------------- Android alias routes
    // ---------------- Screenshot/UTR verification + Merchant Intent
    if (sub === "verify-payment" && method === "POST") {
      const body = await readJsonBody(request, 262144);
      if (!body) return fail("Invalid JSON body", 400, "invalid_body");
      const verification = await submitPaymentVerification(env, merchantId, {
        order_id: body.order_id,
        source: body.screenshot_id ? "owner_screenshot" : "owner_utr",
        screenshot_id: body.screenshot_id, utr: body.utr,
        amount_minor: body.amount_minor,
        extracted_amount_minor: body.extracted_amount_minor,
        payee_vpa: body.payee_vpa || body.extracted_payee_vpa,
        payee_name: body.payee_name || body.extracted_payee_name,
        paid_at: body.paid_at || body.extracted_paid_at,
        ocr_text: body.ocr_text, ocr_failed: body.ocr_failed, ocr_success: body.ocr_success,
          ocr_engine: body.ocr_engine
      });
      const { http_status, ...verificationView } = verification;
      return respond({ ...verificationView, bank_verified: false }, http_status || 200);
    }
    if (sub === "verifications" && method === "GET") {
      // Owner OCR-review queue: stored screenshots + review outcomes.
      const statusFilter = text(url.searchParams.get("status") || "", 40);
      const verifications = await env.DB.prepare(
        `SELECT id,order_id,source,utr_masked,claimed_amount_minor,extracted_amount_minor,
                extracted_payee_vpa,extracted_payee_name,extracted_paid_at,payee_match,
                ocr_engine,screenshot_id,outcome,reason,created_at
           FROM owner_payment_verifications WHERE merchant_id=?
           ${statusFilter ? "AND outcome=?" : ""}
          ORDER BY created_at DESC LIMIT 100`
      ).bind(...(statusFilter ? [merchantId, statusFilter] : [merchantId]))
        .all().catch(() => ({ results: [] }));
      const pendingShots = await env.DB.prepare(
        `SELECT id,order_id,filename,content_type,size_bytes,sha256_hex,note,
                claimed_amount_minor,utr_masked,source,extracted_amount_minor,
                extracted_payee_vpa,extracted_payee_name,extracted_paid_at,
                ocr_engine,verification_status,created_at
           FROM owner_screenshot_proofs
          WHERE merchant_id=? AND COALESCE(verification_status,'stored')
                IN ('stored','screenshot_stored_review','review')
          ORDER BY created_at DESC LIMIT 50`
      ).bind(merchantId).all().catch(() => ({ results: [] }));
      const settings = await getOwnerSettings(env, merchantId);
      return respond({
        verifications: verifications.results || [],
        pending_screenshots: pendingShots.results || [],
        auto_confirm_screenshot_utr_enabled: settings.auto_confirm_screenshot_utr_enabled,
        screenshot_utr_risk_note: SCREENSHOT_UTR_RISK_NOTE,
        confirmation_label: SCREENSHOT_UTR_LABEL,
        verification_priority: VERIFICATION_PRIORITY,
        verification_priority_note: VERIFICATION_PRIORITY_NOTE,
        verification_waiting_copy: VERIFICATION_WAITING_COPY,
        bank_verified: false
      });
    }
    if (sub === "merchant-intent" && method === "GET") {
      const settings = await getOwnerSettings(env, merchantId);
      const matrix = await getIntentTestMatrix(env, merchantId);
      return respond({
        merchant_intent: settings.merchant_intent,
        status: merchantConfigStatus(settings),
        notice: MERCHANT_INTENT_NOTICE,
        setup_guide: MERCHANT_INTENT_SETUP_GUIDE,
        provider_link_payment_question: PROVIDER_LINK_PAYMENT_QUESTION,
        // Owner has no business UPI: personal QR-first is the system;
        // merchant mode is optional/future only, never required.
        personal_first: !settings.merchant_intent.enabled,
        intent_test_matrix: matrix.matrix,
        recommended_app_order: matrix.recommended_app_order,
        recommended_apps: matrix.recommended_apps,
        bank_verified: false
      });
    }
    if (sub === "merchant-intent/import-qr" && method === "POST") {
      // Merchant QR import: the app decodes the image on-device (ML Kit
      // barcode) and sends only the payload text. Parse + verify field
      // shapes and return auto-fill values; NOTHING is saved or enabled
      // here — the owner checks the fields, attests, then saves.
      const body = await readJsonBody(request) || {};
      const parsed = parseMerchantQrPayload(body.payload || body.qr_payload || "");
      return respond({
        ok: parsed.ok, parsed,
        autofill: parsed.can_autofill ? {
          vpa: parsed.vpa, name: parsed.name, mcc: parsed.mcc,
          orgid: parsed.orgid, sign: parsed.sign,
          provider: parsed.provider_hint
        } : null,
        note: parsed.can_autofill
          ? "Check every field against your business app, then attest and save. " +
            "Auto-fill is not verification with NPCI/your provider."
          : "This QR cannot enable Merchant Intent Mode (see warnings). " +
            "Personal QR-first collection keeps working without a business UPI ID.",
        bank_verified: false
      }, parsed.can_autofill ? 200 : 422);
    }
    if (sub === "intent-tests" && method === "GET") {
      const modeFilter = text(url.searchParams.get("collection_mode") || "", 30);
      const matrix = await getIntentTestMatrix(env, merchantId,
        ["personal_qr", "merchant_intent"].includes(modeFilter) ? modeFilter : null);
      return respond({ ...matrix, bank_verified: false });
    }
    if (sub === "merchant-intent/test" && method === "POST") {
      const body = await readJsonBody(request) || {};
      const settings = await getOwnerSettings(env, merchantId);
      const m = settings.merchant_intent;
      const merchantConfigured = Boolean(m.vpa && m.name && m.mcc);
      // No business UPI (owner's real setup): the test matrix runs on
      // the PERSONAL intent instead — which apps accept it, which block
      // it — so smart routing learns the order. Merchant test only
      // when merchant mode is configured AND requested/enabled.
      const wantMerchant = body.collection_mode === "merchant_intent" ||
        (body.collection_mode === undefined && m.enabled && merchantConfigured);
      if (wantMerchant && !merchantConfigured) {
        return fail("Configure merchant VPA, name and MCC first (see setup guide), " +
          "or test the personal intent (no business UPI needed)",
          409, "merchant_not_configured");
      }
      const amountMinor = body.amount_minor === undefined ? 100 : Number(body.amount_minor);
      if (!Number.isSafeInteger(amountMinor) || amountMinor < 100 || amountMinor > 10000) {
        return fail("Test amount must be integer paise between 100 (Rs 1) and 10000 (Rs 100)",
          400, "invalid_amount");
      }
      const reference = "PNXTEST" + crypto.randomUUID().replace(/-/g, "").slice(0, 12).toUpperCase();
      let intent;
      let testVpa = m.vpa, testName = m.name;
      try {
        if (wantMerchant) {
          intent = buildMerchantUpiIntent({
            upiId: m.vpa, payeeName: m.name, amountMinor, transactionId: reference,
            note: "PAYNEX merchant intent test", mcc: m.mcc, orgid: m.orgid,
            sign: m.sign || null
          });
        } else {
          const profile = await env.DB.prepare(
            "SELECT upi_id,payee_name FROM owner_profile WHERE id='owner' LIMIT 1"
          ).first().catch(() => null);
          if (!profile?.upi_id) {
            return fail("Set your personal UPI ID first, then run the app test matrix",
              409, "personal_upi_not_configured");
          }
          testVpa = profile.upi_id; testName = profile.payee_name || "Owner";
          intent = buildSimpleUpiIntent({
            upiId: testVpa, payeeName: testName, amountMinor
          });
        }
      } catch (err) {
        return fail(err.message || "Invalid intent parameters", 400, "invalid_merchant_intent");
      }
      await env.DB.prepare(
        `UPDATE owner_settings SET merchant_last_test_at=datetime('now'),
           merchant_last_test_status='intent_created', updated_at=datetime('now')
         WHERE id='owner'`
      ).run().catch(() => {});
      return respond({
        ok: true, intent, upi_intent: intent, reference, amount_minor: amountMinor,
        collection_mode: wantMerchant ? "merchant_intent" : "personal_qr",
        upi_id: testVpa, payee_name: testName,
        merchant_vpa: wantMerchant ? m.vpa : null,
        merchant_name: wantMerchant ? m.name : null,
        mcc: wantMerchant ? m.mcc : null, orgid: wantMerchant ? m.orgid : null,
        sign_present: wantMerchant ? Boolean(m.sign) : false,
        status: "intent_created", bank_verified: false,
        note: "Pay this test intent from a DIFFERENT UPI account/app, check the money " +
          "lands in your merchant account, then mark the result. PAYNEX cannot see " +
          "whether the test payment succeeded."
      });
    }
    if (sub === "merchant-intent/test-result" && method === "POST") {
      const body = await readJsonBody(request);
      const status = text(body?.status || "", 30).toLowerCase();
      if (!["success", "failed", "blocked"].includes(status)) {
        return fail("status must be success, failed or blocked (owner-reported)",
          400, "invalid_status");
      }
      await ensureSettingsRow(env, merchantId);
      const appPackage = text(body?.app_package || "", 180);
      const collectionMode = body?.collection_mode === "merchant_intent"
        ? "merchant_intent" : "personal_qr";
      if (appPackage && !/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/.test(appPackage)) {
        return fail("app_package must be an Android package name", 400, "invalid_app_package");
      }
      // Per-app matrix row (0048). Guarded: pre-0048 DBs still record
      // the legacy last-test status below.
      let matrixRecorded = false;
      if (appPackage) {
        const ins = await env.DB.prepare(
          `INSERT INTO owner_intent_tests
             (id,merchant_id,app_package,app_label,status,amount_minor,reference,note,collection_mode)
           VALUES (?,?,?,?,?,?,?,?,?)`
        ).bind(crypto.randomUUID(), merchantId, appPackage,
          text(body?.app_label || "", 80) || null, status,
          Number.isSafeInteger(Number(body?.amount_minor)) ? Number(body.amount_minor) : 100,
          text(body?.reference || "", 80) || null,
          text(body?.note || "", 200) || null, collectionMode)
          .run().catch(() => null);
        matrixRecorded = Boolean(ins);
      }
      const res = await env.DB.prepare(
        `UPDATE owner_settings SET merchant_last_test_at=datetime('now'),
           merchant_last_test_status=?, updated_at=datetime('now') WHERE id='owner'`
      ).bind("owner_reported_" + status).run().catch(() => ({ meta: { changes: 0 } }));
      if (Number(res.meta?.changes || 0) !== 1 && !matrixRecorded) {
        return fail("Intent test settings need migrations 0047/0048 first",
          503, "verify_intent_not_provisioned");
      }
      const settings = await getOwnerSettings(env, merchantId);
      const matrix = await getIntentTestMatrix(env, merchantId);
      return respond({
        ok: true, merchant_intent: settings.merchant_intent,
        status: merchantConfigStatus(settings), bank_verified: false,
        matrix_recorded: matrixRecorded,
        intent_test_matrix: matrix.matrix,
        recommended_app_order: matrix.recommended_app_order,
        recommended_apps: matrix.recommended_apps,
        note: "Test result recorded as owner-reported; PAYNEX did not verify the test payment."
      });
    }
    if (sub === "verify-utr" && method === "POST") {
      const body = await readJsonBody(request, 262144);
      // With an order/amount/OCR context this is a verification
      // submission (may auto-confirm); bare {utr} stays lookup-only.
      if (body && (body.order_id || body.amount_minor || body.ocr_text || body.screenshot_id)) {
        const verification = await submitPaymentVerification(env, merchantId, {
          order_id: body.order_id,
          source: body.screenshot_id ? "owner_screenshot" : "owner_utr",
          screenshot_id: body.screenshot_id, utr: body.utr,
          amount_minor: body.amount_minor,
          extracted_amount_minor: body.extracted_amount_minor,
          payee_vpa: body.payee_vpa || body.extracted_payee_vpa,
          payee_name: body.payee_name || body.extracted_payee_name,
          paid_at: body.paid_at || body.extracted_paid_at,
          ocr_text: body.ocr_text, ocr_failed: body.ocr_failed, ocr_success: body.ocr_success,
          ocr_engine: body.ocr_engine
        });
        const { http_status, ...verificationView } = verification;
        return respond({ found: true, ...verificationView, bank_verified: false },
          http_status || 200);
      }
      const utr = text(body?.utr || "", 30).toUpperCase();
      if (!UTR_RE.test(utr)) return fail("Valid UTR is required", 400, "invalid_utr");
      const utrHash = await sha256Hex(utr);
      const order = await env.DB.prepare(
        `SELECT id,reference,status,payable_amount_minor,confirmation_label,created_at
           FROM owner_orders WHERE merchant_id=? AND utr_hash=? ORDER BY created_at DESC LIMIT 1`
      ).bind(merchantId, utrHash).first().catch(() => null);
      const evidence = await env.DB.prepare(
        "SELECT id,order_id,outcome,amount_minor,created_at FROM owner_evidence WHERE merchant_id=? AND utr_hash=? ORDER BY created_at DESC LIMIT 1"
      ).bind(merchantId, utrHash).first().catch(() => null);
      const dup = await duplicateUtrOwner(env, merchantId, utrHash, { exceptOrderId: order?.id || null });
      return respond({
        found: Boolean(order || evidence),
        status: order?.status || evidence?.outcome || null,
        result: order?.status || evidence?.outcome || "not_found",
        reference: order?.reference || null, order_id: order?.id || evidence?.order_id || null,
        amount_minor: order ? Number(order.payable_amount_minor) : evidence?.amount_minor ?? null,
        confirmation_label: order?.confirmation_label || null,
        duplicate: Boolean(dup), duplicate_utr: Boolean(dup),
        utr_masked: maskUtr(utr), bank_verified: false,
        note: "UTR lookup only. Submit with order_id + amount_minor (or screenshot OCR) to verify and auto-confirm on exact match."
      });
    }
    if (sub === "sandbox" && method === "POST") {
      const body = await readJsonBody(request);
      if (typeof body?.enabled !== "boolean") return fail("Body must be {enabled:boolean}", 400, "invalid_body");
      await ensureSettingsRow(env, merchantId);
      const current = await getOwnerSettings(env, merchantId);
      const extra = { ...current.extra, sandbox_mode: body.enabled };
      await env.DB.prepare(
        "UPDATE owner_settings SET settings_json=?, updated_at=datetime('now') WHERE id='owner'"
      ).bind(JSON.stringify(extra).slice(0, 8192)).run();
      return respond({ ok: true, sandbox_mode: body.enabled, bank_verified: false,
        note: "Sandbox preference stored. Gateway test-mode orders remain the isolated test lane." });
    }
    if (sub === "telegram/notify" && method === "POST") {
      const body = await readJsonBody(request);
      const message = text(body?.message || "", 1000) ||
        `PAYNEX ${text(body?.event || "notification", 60)}` +
        (body?.amount_minor ? ` Rs ${(Number(body.amount_minor) / 100).toFixed(2)}` : "") +
        "\nBank verified: No";
      const result = await sendTelegramMessage(env, message,
        text(body?.event || "owner.notify", 60), text(body?.order_id || "", 64) || null);
      return respond({ ok: result.sent, ...result, bank_verified: false },
        result.sent ? 200 : result.reason === "not_configured" ? 409 : 502);
    }
    if (sub === "localproof/status" && method === "GET") {
      const settings = await getOwnerSettings(env, merchantId);
      const devices = await env.DB.prepare(
        `SELECT id,label,status,last_seen_at FROM localproof_devices
          WHERE merchant_id=? ORDER BY created_at DESC LIMIT 20`
      ).bind(merchantId).all().catch(() => ({ results: [] }));
      const rows = devices.results || [];
      const active = rows.filter((d) => d.status === "active");
      const lastSeenMs = Math.max(0, ...active.map((d) => parseDbTime(d.last_seen_at) || 0));
      const evidenceCount = await env.DB.prepare(
        "SELECT COUNT(*) AS cnt FROM owner_evidence WHERE merchant_id=? AND datetime(created_at)>=datetime('now','-1 day')"
      ).bind(merchantId).first().catch(() => null);
      return respond({
        status: active.length === 0 ? "no_device"
          : Date.now() - lastSeenMs <= 15 * 60 * 1000 ? "online" : "stale",
        active_devices: active.length, devices: rows,
        last_seen_at: lastSeenMs ? new Date(lastSeenMs).toISOString() : null,
        evidence_24h: Number(evidenceCount?.cnt || 0),
        auto_confirm_enabled: settings.auto_confirm_notification_enabled,
        trusted_notification_packages: settings.trusted_notification_packages,
        risk_note: AUTO_CONFIRM_RISK_NOTE, bank_verified: false
      });
    }
    const deviceDelete = sub.match(/^devices\/([A-Za-z0-9-]{8,64})$/);
    if (deviceDelete && method === "DELETE") {
      const res = await env.DB.prepare(
        "UPDATE localproof_devices SET status='revoked', revoked_at=datetime('now') WHERE id=? AND merchant_id=? AND status='active'"
      ).bind(deviceDelete[1], merchantId).run().catch(() => ({ meta: { changes: 0 } }));
      const changed = Number(res.meta?.changes || 0) === 1;
      return respond({ ok: changed, revoked: changed, device_id: deviceDelete[1], bank_verified: false },
        changed ? 200 : 404);
    }
    if (sub === "ledger/entries" && method === "POST") {
      const body = await readJsonBody(request);
      const kind = text(body?.kind || "expense", 40).toLowerCase();
      const amount = Number(body?.amount_minor);
      if (!Number.isSafeInteger(amount) || amount < 1) {
        return fail("positive integer amount_minor is required", 400, "invalid_amount");
      }
      const tags = Array.isArray(body.tags) ? body.tags.map((t) => text(t, 60)).filter(Boolean) : [];
      if (kind === "expense") {
        const id = crypto.randomUUID();
        await env.DB.prepare(
          "INSERT INTO owner_expenses (id,merchant_id,title,category,amount_minor,note) VALUES (?,?,?,?,?,?)"
        ).bind(id, merchantId, text(body.title || body.note || "Expense", 160),
          text(body.category || tags[0] || "general", 60), amount,
          text(body.note || "", 500) || null).run();
        return respond({ ok: true, entry: { id, kind, amount_minor: amount, tags }, bank_verified: false }, 201);
      }
      const id = crypto.randomUUID();
      await env.DB.prepare(
        `INSERT INTO owner_refunds_adjustments (id,merchant_id,order_id,kind,amount_minor,reason,created_by)
         VALUES (?,?,?,?,?,?,?)`
      ).bind(id, merchantId, text(body.order_id || "", 64) || null,
        kind === "refund" ? "refund" : "adjustment", amount,
        text(body.note || body.reason || "", 500) || null, session.email).run();
      return respond({ ok: true, entry: { id, kind, amount_minor: amount, tags }, bank_verified: false,
        note: "Record only. PAYNEX never moves money." }, 201);
    }
    const ledgerEntryPatch = sub.match(/^ledger\/entries\/([A-Za-z0-9-]{8,64})$/);
    if (ledgerEntryPatch && method === "PATCH") {
      const body = await readJsonBody(request) || {};
      const entryId = ledgerEntryPatch[1];
      const expense = await env.DB.prepare(
        "SELECT * FROM owner_expenses WHERE id=? AND merchant_id=? LIMIT 1"
      ).bind(entryId, merchantId).first().catch(() => null);
      const refund = expense ? null : await env.DB.prepare(
        "SELECT * FROM owner_refunds_adjustments WHERE id=? AND merchant_id=? LIMIT 1"
      ).bind(entryId, merchantId).first().catch(() => null);
      // Real collection ledger entries are tickable too (Android Money tab).
      const ledgerEntry = (expense || refund) ? null : await env.DB.prepare(
        "SELECT * FROM owner_ledger_entries WHERE id=? AND merchant_id=? LIMIT 1"
      ).bind(entryId, merchantId).first().catch(() => null);
      const amount = Number(expense?.amount_minor || refund?.amount_minor ||
        ledgerEntry?.amount_minor || body.amount_minor || 0);
      if (body.bank_matched !== undefined && amount > 0) {
        await recordBankMatch(env, merchantId, {
          orderId: refund?.order_id || ledgerEntry?.order_id || null, source: "manual_tick", amountMinor: amount,
          status: body.bank_matched ? "matched" : "review",
          detail: { entry_id: entryId, bank_matched: Boolean(body.bank_matched) } });
      }
      return respond({
        ok: true, entry_id: entryId, found: Boolean(expense || refund || ledgerEntry),
        bank_matched: body.bank_matched === undefined ? null : Boolean(body.bank_matched),
        tags: Array.isArray(body.tags) ? body.tags : null, bank_verified: false
      });
    }

    return fail("Master route not found", 404, "not_found");
  } catch (err) {
    if (isSchemaMissing(err)) {
      return json({
        error: "Master backend is not provisioned. Apply migrations 0045 and 0046 first.",
        code: "master_not_provisioned", bank_verified: false
      }, 503, origin);
    }
    throw err;
  }
}
