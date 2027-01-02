import { buildUpiIntent, buildIntentForOrder, simplifyUpiIntent, upiOpenVariantsFromIntent } from "./providers/upi-intent.js";
import { MERCHANT_INTENT_NOTICE, SCREENSHOT_UTR_RISK_NOTE, VERIFICATION_PRIORITY, VERIFICATION_PRIORITY_NOTE, VERIFICATION_WAITING_COPY } from "./verify-intent.js";
import { CHECKOUT_SUCCESS_CSS, CHECKOUT_SUCCESS_JS, CHECKOUT_INTENT_NOTICE, checkoutSuccessHtml, checkoutPrimaryHtml, checkoutFallbackHtml, checkoutVerifyHtml } from "./checkout-ui.js";
import { verifyNativeOwnerAccess, sha256Hex, getOwnerAllowlistEmail } from "./native-owner-auth.js";
import { enqueueConfirmedWebhook, generateQrSvg } from "./gateway.js";
import { getOwnerSettings, allocatePaiseOffset, isCustomerBlocked, attemptAutoLinkUnmatched, notifyTelegram, applyProfileExtras, submitPaymentVerification, storeScreenshotProof } from "./owner-master.js";

const OWNER_MERCHANT_ID = "owner-singleton";
const UPI_RE = /^[A-Za-z0-9._-]{2,128}@[A-Za-z0-9.-]{2,128}$/;
const UTR_RE = /^[A-Za-z0-9]{8,30}$/;

function text(value, max = 200) {
  return String(value ?? "").trim().slice(0, max);
}

function newToken(bytes = 18) {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  let bin = "";
  for (const b of arr) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function orderReference() {
  return "PNX" + crypto.randomUUID().replace(/-/g, "").slice(0, 18).toUpperCase();
}

function maskUtr(utr) {
  const clean = text(utr, 30);
  if (clean.length <= 4) return "****";
  return "*".repeat(clean.length - 4) + clean.slice(-4);
}

async function requireOwnerSession(request, env, json, origin) {
  const authz = String(request.headers.get("authorization") || "");
  // H2: API keys (x-api-key or Bearer pk_/sk_/pn_...) on owner lanes must receive 403 owner_only.
  // Publishable/secret gateway keys can never act as the owner session.
  if (request.headers.get("x-api-key") || /^Bearer (pk|sk|pn)_/i.test(authz)) {
    return {
      ok: false,
      response: json({ error: "Owner session required; API keys cannot access owner endpoints", code: "owner_only" }, 403, origin)
    };
  }
  const session = await verifyNativeOwnerAccess(request, env);
  if (!session) {
    return { ok: false, response: json({ error: "Owner authentication required", code: "unauthenticated" }, 401, origin) };
  }
  return { ok: true, session };
}

function requireIdempotencyKey(request, json, origin) {
  const key = String(request.headers.get("idempotency-key") || "").trim();
  if (!key || key.length > 200 || !/^[!-~]+$/.test(key)) {
    return { ok: false, response: json({ error: "Idempotency-Key header is required", code: "idempotency_key_required" }, 400, origin) };
  }
  return { ok: true, key };
}

function parseStoredResponse(raw) {
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch { return null; }
}

async function reserveIdempotency(env, scope, key, requestHash) {
  const keyHash = await sha256Hex(key);
  const fence = "pending:" + crypto.randomUUID();
  await env.DB.prepare(
    "DELETE FROM owner_idempotency_keys WHERE scope=? AND key_hash=? AND (resource_id='pending' OR resource_id LIKE 'pending:%') AND datetime(created_at)<=datetime('now','-60 seconds')"
  ).bind(scope, keyHash).run().catch(() => {});
  const res = await env.DB.prepare(
    "INSERT OR IGNORE INTO owner_idempotency_keys (scope,key_hash,request_hash,resource_id,response_json) VALUES (?,?,?,?,'')"
  ).bind(scope, keyHash, requestHash, fence).run();

  if (Number(res.meta?.changes || 0) === 1) {
    return { reserved: true, keyHash, fence };
  }

  const existing = await env.DB.prepare(
    "SELECT request_hash,resource_id,response_json FROM owner_idempotency_keys WHERE scope=? AND key_hash=? LIMIT 1"
  ).bind(scope, keyHash).first();
  if (!existing) return { reserved: false, status: 409, body: { error: "Idempotency conflict", code: "idempotency_conflict" } };
  if (existing.request_hash !== requestHash) {
    return { reserved: false, status: 409, body: { error: "Idempotency-Key reused with different request parameters", code: "idempotency_conflict" } };
  }
  if (!existing.response_json || existing.resource_id === "pending" || String(existing.resource_id || "").startsWith("pending:")) {
    return { reserved: false, status: 409, body: { error: "Request with this Idempotency-Key is already in progress", code: "idempotency_in_progress" } };
  }
  const stored = parseStoredResponse(existing.response_json);
  if (!stored) return { reserved: false, status: 409, body: { error: "Stored idempotent response is unreadable", code: "idempotency_conflict" } };
  return { reserved: false, status: 200, body: { ...stored, idempotent_replay: true } };
}

async function getProfile(env, ownerEmailFallback = "") {
  const row = await env.DB.prepare("SELECT * FROM owner_profile WHERE id='owner' LIMIT 1").first().catch(() => null);
  if (!row) {
    return {
      configured: false,
      owner_email: getOwnerAllowlistEmail(env) || ownerEmailFallback,
      upi_id: "",
      payee_name: "",
      collection_enabled: false,
      confirmed_at: null,
      daily_cap_minor: 200000,
      monthly_cap_minor: 2000000,
      max_order_minor: 200000,
      max_open_orders: 20,
      merchant_id: OWNER_MERCHANT_ID,
      bank_verified: false
    };
  }
  return {
    configured: true,
    owner_email: row.owner_email,
    upi_id: row.upi_id,
    payee_name: row.payee_name,
    collection_enabled: Boolean(row.collection_enabled),
    confirmed_at: row.confirmed_at || null,
    daily_cap_minor: Number(row.daily_cap_minor),
    monthly_cap_minor: Number(row.monthly_cap_minor),
    max_order_minor: Number(row.max_order_minor),
    max_open_orders: Number(row.max_open_orders),
    merchant_id: row.merchant_id || OWNER_MERCHANT_ID,
    bank_verified: false
  };
}

// Migration 0044 adds owner_orders.mode ('live' default / 'test'). Until it is
// applied the column may not exist (existing Stage 1 tests build the schema
// from 0040 and never apply 0044), so caps/dashboard live-only filtering is
// guarded by a cached pragma probe instead of assuming the column.
let orderModeColumnCache = { value: null, at: 0 };
async function hasOrderModeColumn(env) {
  if (orderModeColumnCache.value !== null && Date.now() - orderModeColumnCache.at < 30000) {
    return orderModeColumnCache.value;
  }
  let value = false;
  try {
    const row = await env.DB.prepare(
      "SELECT name FROM pragma_table_info('owner_orders') WHERE name='mode' LIMIT 1"
    ).first();
    value = Boolean(row);
  } catch {
    value = false;
  }
  orderModeColumnCache = { value, at: Date.now() };
  return value;
}

async function liveOnlyFilter(env) {
  return (await hasOrderModeColumn(env)) ? " AND COALESCE(mode,'live')='live'" : "";
}

async function hasMasterOrderColumns(env) {
  try {
    const row = await env.DB.prepare(
      "SELECT name FROM pragma_table_info('owner_orders') WHERE name='archived_at' LIMIT 1"
    ).first();
    return Boolean(row);
  } catch { return false; }
}

async function hasVerifyIntentColumns(env) {
  try {
    const row = await env.DB.prepare(
      "SELECT name FROM pragma_table_info('owner_orders') WHERE name='collection_mode' LIMIT 1"
    ).first();
    return Boolean(row);
  } catch { return false; }
}

async function expireStaleOrders(env, merchantId) {
  await env.DB.prepare(
    "UPDATE owner_orders SET status='expired', updated_at=datetime('now') WHERE merchant_id=? AND status='pending' AND datetime(expires_at)<=datetime('now')"
  ).bind(merchantId).run().catch(() => {});
}

async function createTrackedOwnerOrder(env, profile, { amountMinor, note = null, customerRef = null, expiryMinutes = 30, upiSnapshot = null, collectionSource = 'direct', paymentLinkId = null, mode = 'live' }) {
  const isTest = mode === 'test';
  const merchantIdEarly = profile.merchant_id || OWNER_MERCHANT_ID;
  const settingsEarly = isTest ? null : await getOwnerSettings(env, merchantIdEarly);
  // Merchant Intent Mode: verified merchant VPA wins over the personal
  // profile/link snapshot for NEW live orders (issued orders keep their
  // snapshot). Personal QR-first remains the default when OFF.
  const merchantCfg = settingsEarly?.merchant_intent;
  const merchantMode = Boolean(!isTest && merchantCfg?.enabled &&
    merchantCfg.vpa && merchantCfg.name && merchantCfg.mcc);
  const collectionMode = merchantMode ? "merchant_intent" : "personal_qr";
  const effectiveUpi = merchantMode ? merchantCfg.vpa
    : upiSnapshot?.upi_id || profile.upi_id;
  const effectivePayee = merchantMode ? merchantCfg.name
    : upiSnapshot?.payee_name || profile.payee_name;
  if (!profile.configured || !profile.collection_enabled || !effectiveUpi || !effectivePayee) {
    return { ok: false, status: 409, body: { error: "Confirm your UPI setup before creating collection orders", code: "collection_not_confirmed" } };
  }
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 100 || amountMinor > profile.max_order_minor) {
    return { ok: false, status: 400, body: { error: "Amount must be integer paise between 100 and " + profile.max_order_minor, code: "invalid_amount" } };
  }
  const ttl = Math.max(5, Math.min(1440, Number.isFinite(Number(expiryMinutes)) ? Math.trunc(Number(expiryMinutes)) : 30));
  const merchantId = profile.merchant_id || OWNER_MERCHANT_ID;
  // Master: pause mode + blocked customers + server-calculated paise
  // offset (optional, OFF by default; client offset is never accepted).
  const masterSettings = settingsEarly || await getOwnerSettings(env, merchantId);
  if (!isTest && masterSettings.paused) {
    return { ok: false, status: 409, body: { error: "Collection is paused by the owner", code: "collection_paused", bank_verified: false } };
  }
  if (!isTest && customerRef && await isCustomerBlocked(env, merchantId, customerRef)) {
    return { ok: false, status: 403, body: { error: "Customer is blocked", code: "customer_blocked", bank_verified: false } };
  }
  const allocated = isTest
    ? { offset_paise: 0, payable_amount_minor: amountMinor }
    : await allocatePaiseOffset(env, merchantId, amountMinor, masterSettings);
  if (allocated.error) {
    return { ok: false, status: 409, body: { error: "All paise-offset slots for this amount are in use; retry shortly", code: allocated.error, bank_verified: false } };
  }
  const offsetPaise = allocated.offset_paise;
  const payableMinor = allocated.payable_amount_minor;
  await expireStaleOrders(env, merchantId);

  const liveOnly = await liveOnlyFilter(env);
  const openCountRow = await env.DB.prepare(
    "SELECT COUNT(*) AS cnt FROM owner_orders WHERE merchant_id=? AND status IN ('pending','observed_paid')" + liveOnly
  ).bind(merchantId).first();
  if (!isTest && Number(openCountRow?.cnt || 0) >= profile.max_open_orders) {
    return { ok: false, status: 429, body: { error: "Too many open orders", code: "too_many_open_orders" } };
  }

  // M3: Enforce daily & monthly caps in Asia/Kolkata (UTC+05:30 = +330 minutes).
  const dailyRow = await env.DB.prepare(
    "SELECT COALESCE(SUM(payable_amount_minor),0) AS minor FROM owner_orders WHERE merchant_id=? AND status IN ('pending','observed_paid','confirmed') AND date(datetime(created_at,'+330 minutes'))=date(datetime('now','+330 minutes'))" + liveOnly
  ).bind(merchantId).first();
  if (!isTest && Number(dailyRow?.minor || 0) + payableMinor > profile.daily_cap_minor) {
    return { ok: false, status: 429, body: { error: "Daily collection cap reached", code: "daily_cap_reached" } };
  }

  const monthlyRow = await env.DB.prepare(
    "SELECT COALESCE(SUM(payable_amount_minor),0) AS minor FROM owner_orders WHERE merchant_id=? AND status IN ('pending','observed_paid','confirmed') AND strftime('%Y-%m',datetime(created_at,'+330 minutes'))=strftime('%Y-%m',datetime('now','+330 minutes'))" + liveOnly
  ).bind(merchantId).first();
  if (!isTest && Number(monthlyRow?.minor || 0) + payableMinor > profile.monthly_cap_minor) {
    return { ok: false, status: 429, body: { error: "Monthly collection cap reached", code: "monthly_cap_reached" } };
  }

  const ref = orderReference();
  let intent;
  let qrPayload;
  try {
    intent = buildIntentForOrder({
      upiId: effectiveUpi,
      payeeName: effectivePayee,
      amountMinor: payableMinor,
      currency: "INR",
      reference: ref,
      note: note || undefined,
      collectionMode,
      mcc: merchantMode ? merchantCfg.mcc : null,
      orgid: merchantMode ? merchantCfg.orgid : null,
      sign: merchantMode ? merchantCfg.sign || null : null
    });
    // QR payload differs from intent ONLY in NPCI mode (01/02 vs 04/05).
    qrPayload = merchantMode ? buildIntentForOrder({
      upiId: effectiveUpi, payeeName: effectivePayee, amountMinor: payableMinor,
      currency: "INR", reference: ref, note: note || undefined,
      collectionMode, mcc: merchantCfg.mcc, orgid: merchantCfg.orgid,
      sign: merchantCfg.sign || null, channel: "qr"
    }) : intent;
  } catch (err) {
    return { ok: false, status: 400, body: { error: err.message || "Invalid UPI parameters", code: "invalid_upi_params" } };
  }
  // Personal: Open-UPI-App is the no-pn pa/am/cu variant only (NPCI
  // P2P-intent block); QR keeps the full intent. Merchant: the merchant
  // intent itself is the supported app-to-app shape and is primary.
  const openIntent = simplifyUpiIntent(intent);
  const openVariants = upiOpenVariantsFromIntent(intent);

  if (isTest && !(await hasOrderModeColumn(env))) {
    return { ok: false, status: 503, body: { error: "Test mode is not provisioned (migration 0044)", code: "sandbox_not_provisioned", bank_verified: false } };
  }
  const id = crypto.randomUUID();
  if (await hasVerifyIntentColumns(env)) {
    await env.DB.prepare(
      `INSERT INTO owner_orders
         (id,merchant_id,reference,upi_id,payee_name,base_amount_minor,offset_paise,payable_amount_minor,currency,note,customer_ref,status,bank_verified,expires_at,collection_source,payment_link_id,collection_mode,merchant_mcc,merchant_orgid)
       VALUES (?,?,?,?,?,?,?,?,'INR',?,?,'pending',0,datetime('now','+' || ? || ' minutes'),?,?,?,?,?)`
    ).bind(id, merchantId, ref, effectiveUpi, effectivePayee, amountMinor, offsetPaise, payableMinor, text(note, 200) || null, text(customerRef, 120) || null, ttl, collectionSource, paymentLinkId, collectionMode, merchantMode ? merchantCfg.mcc : null, merchantMode ? merchantCfg.orgid : null).run();
  } else if (await hasMasterOrderColumns(env)) {
    await env.DB.prepare(
      `INSERT INTO owner_orders
         (id,merchant_id,reference,upi_id,payee_name,base_amount_minor,offset_paise,payable_amount_minor,currency,note,customer_ref,status,bank_verified,expires_at,collection_source,payment_link_id)
       VALUES (?,?,?,?,?,?,?,?,'INR',?,?,'pending',0,datetime('now','+' || ? || ' minutes'),?,?)`
    ).bind(id, merchantId, ref, effectiveUpi, effectivePayee, amountMinor, offsetPaise, payableMinor, text(note, 200) || null, text(customerRef, 120) || null, ttl, collectionSource, paymentLinkId).run();
  } else {
    await env.DB.prepare(
      `INSERT INTO owner_orders
         (id,merchant_id,reference,upi_id,payee_name,base_amount_minor,offset_paise,payable_amount_minor,currency,note,customer_ref,status,bank_verified,expires_at)
       VALUES (?,?,?,?,?,?,0,?,'INR',?,?,'pending',0,datetime('now','+' || ? || ' minutes'))`
    ).bind(id, merchantId, ref, effectiveUpi, effectivePayee, amountMinor, amountMinor, text(note, 200) || null, text(customerRef, 120) || null, ttl).run();
  }

  if (merchantMode && merchantCfg.sign) {
    await env.DB.prepare("UPDATE owner_orders SET merchant_sign=? WHERE id=?")
      .bind(merchantCfg.sign, id).run().catch(() => {});
  }
  if (isTest) {
    await env.DB.prepare("UPDATE owner_orders SET mode='test' WHERE id=?").bind(id).run();
  }
  let row = await env.DB.prepare("SELECT * FROM owner_orders WHERE id=?").bind(id).first();
  // Unmatched auto-link: an earlier exact-amount credit may link (and a
  // trusted notification credit may auto-confirm) this new order.
  const linked = row ? await attemptAutoLinkUnmatched(env, row).catch(() => null) : null;
  if (linked) row = await env.DB.prepare("SELECT * FROM owner_orders WHERE id=?").bind(id).first() || row;
  return {
    ok: true,
    status: 201,
    body: {
      order: {
        id: row.id,
        reference: row.reference,
        base_amount_minor: Number(row.base_amount_minor),
        offset_paise: Number(row.offset_paise || 0),
        confirmation_label: row.confirmation_label || null,
        payable_amount_minor: Number(row.payable_amount_minor),
        currency: "INR",
        note: row.note,
        status: row.status,
        mode: row.mode || (isTest ? "test" : "live"),
        upi_id: row.upi_id || profile.upi_id,
        payee_name: row.payee_name || profile.payee_name,
        collection_mode: row.collection_mode || collectionMode,
        merchant_mcc: row.merchant_mcc || (merchantMode ? merchantCfg.mcc : null),
        merchant_orgid: row.merchant_orgid || (merchantMode ? merchantCfg.orgid : null),
        intent_notice: merchantMode ? MERCHANT_INTENT_NOTICE : CHECKOUT_INTENT_NOTICE,
        upi_intent: intent,
        upi_open_intent: openIntent,
        upi_open_variants: openVariants,
        qr_payload: qrPayload,
        bank_verified: false,
        expires_at: row.expires_at,
        created_at: row.created_at
      },
      bank_verified: false
    }
  };
}

function renderStage1LinkPage(origin, token, link, profile, branding = null, merchantIntent = false) {
  const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const amountText = "₹" + (Number(link.amount_minor) / 100).toFixed(2);
  const title = esc(link.label || "Pay " + profile.payee_name);
  const note = esc(link.note || "Personal UPI payment");
  const payee = esc(profile.payee_name);
  const upi = esc(profile.upi_id);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>PAYNEX — ${title}</title>
<style>
  body{margin:0;min-height:100vh;background:radial-gradient(circle at 5% 20%,#0d6e85 0,transparent 40%),radial-gradient(circle at 100% 55%,#3b6a3a 0,transparent 38%),radial-gradient(circle at 10% 90%,#173f7a 0,transparent 45%),#07192e;color:#fff;font-family:system-ui,-apple-system,sans-serif;display:flex;align-items:center;justify-content:center;padding:20px;box-sizing:border-box}
  .card{width:100%;max-width:420px;background:linear-gradient(160deg,rgba(255,255,255,.15),rgba(255,255,255,.03) 60%,rgba(0,208,255,.16));border:1px solid rgba(255,255,255,.18);border-radius:22px;box-shadow:inset 0 1px 0 rgba(255,255,255,.35),0 10px 24px rgba(0,8,20,.35);backdrop-filter:blur(22px) saturate(160%);-webkit-backdrop-filter:blur(22px) saturate(160%);padding:20px}
  .logo{display:flex;align-items:center;gap:12px;margin-bottom:20px}
  .logo img{width:42px;height:42px;border-radius:12px;object-fit:cover}
  .muted{color:#A9C1D1;font-size:13px}
  .amount{font-size:36px;font-weight:800;margin:12px 0 4px;font-variant-numeric:tabular-nums}
  .badge{display:inline-block;padding:4px 10px;border-radius:999px;font-size:12px;background:rgba(242,184,75,.15);color:#F2B84B;border:1px solid rgba(242,184,75,.35);margin-bottom:16px}
  .btn{width:100%;height:52px;border:0;border-radius:16px;background:linear-gradient(180deg,#5FE6FF,#00C4F5);color:#032038;font-weight:800;font-size:16px;cursor:pointer;margin-top:12px}
  .input{width:100%;box-sizing:border-box;padding:12px 14px;border-radius:14px;border:1px solid rgba(0,208,255,.25);background:#07192E;color:#fff;font-size:15px;margin-top:10px}
  .info{margin-top:16px;padding:12px;border-radius:14px;background:rgba(255,255,255,.05);font-size:13px;color:#A9C1D1}
  .qr-wrap{background:#fff;border-radius:18px;padding:14px;display:flex;align-items:center;justify-content:center;margin:14px auto;max-width:292px}
  .qr-wrap svg{width:100%;height:auto;display:block}
  .row{display:flex;gap:10px;margin-top:12px}
  .row .btn{margin-top:0}
  .btn.secondary{background:rgba(0,208,255,.08);color:#5FE6FF;border:1px solid rgba(0,208,255,.55);font-size:14px;height:46px}
  .guidance{margin-top:14px;padding:12px;border-radius:14px;font-size:13px;line-height:1.55;background:rgba(242,184,75,.09);border:1px solid rgba(242,184,75,.32);color:#FFE1A8}
  .err{color:#FF6B6B;font-size:13px;margin-top:8px}
  .ok{color:#A6E22E;font-size:13px;margin-top:8px}
${CHECKOUT_SUCCESS_CSS}
</style>
</head>
<body>
  <div class="card">
    <div class="logo">
      <img src="/assets/paynex-logo.png" alt="PAYNEX">
      <div>
        <div style="font-weight:800;font-size:18px">PAYNEX</div>
        <div class="muted">${esc(branding?.headline || "Pay • Manage • Grow")}</div>
      </div>
    </div>
    <div class="muted">${title}</div>
    <div class="amount">${amountText}</div>
    <div class="badge">Bank verified: No • ${merchantIntent ? "Merchant UPI" : "Personal UPI"}</div>
    <div class="info">
      <div>Payee: <strong>${payee}</strong></div>
      <div>UPI ID: <strong>${upi}</strong></div>
      <div>Note: ${note}</div>
    </div>
    <div id="stage">
      <button class="btn" id="claimBtn">Proceed to Pay ${amountText}</button>
      <button class="btn" id="alreadyPaidBtn" style="background:linear-gradient(135deg,#A6E22E,#00D0FF);color:#04101E;min-height:56px">Notification didn't confirm? Paste UTR / Screenshot</button>
      <div class="muted" style="margin-top:8px;text-align:center">1) Notification confirms instantly first. 2) Paste UTR only if it fails. 3) Screenshot only if the UTR has a problem.</div>
    </div>
    <div id="msg" class="muted" style="margin-top:12px">Money goes directly to the owner's UPI account. PAYNEX never holds funds.</div>
    ${checkoutSuccessHtml()}
  </div>
<script>
${CHECKOUT_SUCCESS_JS}
const token = ${JSON.stringify(token)};
let publicToken = null;
function setMsg(text, cls) {
  const el = document.getElementById("msg");
  el.textContent = "";
  const d = document.createElement("div");
  if (cls) d.className = cls;
  d.textContent = text;
  el.appendChild(d);
}
let scrollToVerify = false;
document.getElementById("claimBtn").onclick = () => { scrollToVerify = false; claimOrder(); };
document.getElementById("alreadyPaidBtn").onclick = () => { scrollToVerify = true; claimOrder(); };
async function claimOrder() {
  const res = await fetch("/api/v1/checkout/" + encodeURIComponent(token) + "/claim", { method: "POST" });
  const data = await res.json();
  if (!res.ok) {
    setMsg(data.error || "Unavailable", "err");
    return;
  }
  publicToken = data.public_token;
  const stage = document.getElementById("stage");
  stage.textContent = "";
  const amountText = (Number(data.payable_amount_minor) / 100).toFixed(2);
  if (typeof data.qr_svg === "string" && data.qr_svg.startsWith("<svg")) {
    const qrWrap = document.createElement("div");
    qrWrap.className = "qr-wrap";
    qrWrap.setAttribute("data-px-qr", "");
    // Server-generated QR SVG for this order's UPI intent only.
    qrWrap.innerHTML = data.qr_svg;
    stage.appendChild(qrWrap);
  }
  // Verification priority DIRECTLY under the QR: 1 notification
  // waiting, 2 UTR, 3 screenshot. Primary pay paths follow below.
  const verifyWrap = document.createElement("div");
  verifyWrap.innerHTML = data.verify_html || "";
  if (verifyWrap.firstElementChild) stage.appendChild(verifyWrap.firstElementChild);
  // Primary paths first: Scan QR (save/share QR image), copy UPI ID +
  // exact amount, pay-to-mobile guidance. Server-rendered markup;
  // buttons wired by CHECKOUT_SUCCESS_JS delegation.
  const primaryWrap = document.createElement("div");
  primaryWrap.innerHTML = data.primary_html || "";
  if (primaryWrap.firstElementChild) stage.appendChild(primaryWrap.firstElementChild);
  const a = document.createElement("a");
  a.className = "btn secondary";
  a.style.cssText = "display:flex;align-items:center;justify-content:center;text-decoration:none;margin-top:12px";
  // Open UPI App is secondary and may be blocked: NPCI disallows P2P
  // intent payments to personal VPAs since 1 Apr 2024 (Paytm declines
  // under UPI Risk Policy). It uses the simple no-pn pa/am/cu intent
  // only; the QR above keeps the full intent. Strip tr/tn as fallback.
  const merchantIntent = data.collection_mode === "merchant_intent";
  const openIntent = (typeof data.upi_open_intent === "string" && data.upi_open_intent.startsWith("upi://"))
    ? data.upi_open_intent
    : (typeof data.upi_intent === "string" && !merchantIntent ? data.upi_intent.replace(/&tr=[^&]*/g, "").replace(/&tn=[^&]*/g, "") : "");
  if (openIntent.startsWith("upi://")) a.href = openIntent;
  a.textContent = "3. Open UPI App (may be blocked)";
  a.id = "openUpiBtn";
  const guidance = document.createElement("div");
  guidance.className = "guidance";
  guidance.textContent = merchantIntent
    ? ${JSON.stringify(MERCHANT_INTENT_NOTICE)}
    : ${JSON.stringify(CHECKOUT_INTENT_NOTICE)};
  // Merchant mode: primary block already carries the Open UPI button.
  if (merchantIntent) stage.append(guidance);
  else stage.append(a, guidance);
  window.wirePaynexVerify({
    utrUrl: "/api/v1/checkout/orders/" + encodeURIComponent(publicToken) + "/utr-claim",
    screenshotUrl: "/api/v1/checkout/orders/" + encodeURIComponent(publicToken) + "/screenshot",
    payeeVpa: data.upi_id,
    onResult: async (d, ok) => {
      if (d.auto_confirmed || d.status === "confirmed" || d.order_status === "confirmed") {
        const label = d.confirmation_label || "Auto-confirmed \u2022 Screenshot/UTR matched";
        setMsg(label + ". Thank you! Bank verified: No.", "ok");
        window.showPaynexSuccess("\u20B9" + amountText, label);
        return;
      }
      if (ok) setMsg(d.note || "Recorded. Waiting — 1) notification first, 2) UTR, 3) screenshot (Bank verified: No).", "ok");
      else setMsg(d.error || "Failed", "err");
    }
  });
  if (scrollToVerify) {
    const verifyEl = document.getElementById("pxVerify");
    if (verifyEl) {
      verifyEl.scrollIntoView({ behavior: "smooth", block: "center" });
      const utrEl = document.getElementById("pxUtrInput");
      if (utrEl) setTimeout(() => utrEl.focus({ preventScroll: true }), 450);
    }
  }
  // Return-without-payment fallback: variant requests + copy, shown
  // instantly when the payer comes back from their UPI app unpaid.
  const fbWrap = document.createElement("div");
  fbWrap.innerHTML = data.fallback_html || "";
  if (fbWrap.firstElementChild) stage.appendChild(fbWrap.firstElementChild);
  let currentStatus = "pending";
  let pollTimer = null;
  async function pollStatus() {
    try {
      const r = await fetch("/api/v1/checkout/orders/" + encodeURIComponent(publicToken) + "/status");
      const d = await r.json().catch(() => ({}));
      if (r.ok && d.status) {
        currentStatus = d.status;
        if (d.status === "confirmed") {
          const label = d.confirmation_label || (d.auto_confirmed
            ? "Auto-confirmed \u2022 Notification matched"
            : "Confirmed by owner");
          setMsg(label + ". Thank you! Bank verified: No.", "ok");
          window.showPaynexSuccess("\u20B9" + amountText, label);
          return;
        }
        if (d.status === "observed_paid") {
          setMsg("Payment observed. Waiting — 1) notification first, 2) UTR if it fails, 3) screenshot if UTR has a problem. Bank verified: No.", "ok");
        }
        if (["cancelled", "rejected", "expired"].includes(d.status)) {
          setMsg("This payment is " + d.status + ".", "err");
          return;
        }
      }
    } catch (e) { /* keep polling */ }
    pollTimer = setTimeout(pollStatus, 4000);
  }
  pollTimer = setTimeout(pollStatus, 4000);
  function armReturnFallback() {
    window.armPaynexUpiReturn(async () => {
      if (pollTimer) clearTimeout(pollTimer);
      await pollStatus();
      if (!["confirmed", "cancelled", "rejected", "expired"].includes(currentStatus)) {
        window.showPaynexFallback();
        setMsg(merchantIntent
          ? "Still waiting for payment. If your app declined, scan the QR or copy the merchant UPI ID and exact amount above."
          : "Still waiting for payment. App-to-app requests to a personal UPI ID may be blocked (NPCI rule) \u2014 scan or save/share the QR, or copy the UPI ID and exact amount above.", "err");
      }
    });
  }
  a.addEventListener("click", armReturnFallback);
  const primaryOpen = document.getElementById("openUpiBtn");
  if (primaryOpen && primaryOpen !== a) primaryOpen.addEventListener("click", armReturnFallback);
  window.wirePaynexFallback(armReturnFallback);
}
</script>
</body>
</html>`;
}

export async function handleOwnerStage1Request(request, env, origin, json) {
  const url = new URL(request.url);
  const path = url.pathname;

  // ---- Stage-1 HTML link page ----
  const pageMatch = path.match(/^\/pay\/([A-Za-z0-9_-]{12,80})$/);
  if (pageMatch && request.method === "GET") {
    const token = pageMatch[1];
    const link = await env.DB.prepare("SELECT * FROM owner_payment_links WHERE token=? LIMIT 1").bind(token).first();
    const profile = await getProfile(env);
    // M4: Refuse /pay/:token when collection is disabled or profile unconfirmed.
    if (!profile.collection_enabled || !link || !Number(link.enabled) || Number(link.uses) >= Number(link.max_uses) || (link.expires_at && Date.parse(link.expires_at) <= Date.now())) {
      return new Response("<html><body style='background:#07192E;color:#fff;font-family:sans-serif;padding:40px'><h2>Payment link unavailable or expired</h2></body></html>", {
        status: 410,
        headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }
      });
    }
    const masterSettings = await getOwnerSettings(env, profile.merchant_id);
    if (masterSettings.paused) {
      return new Response("<html><body style='background:#07192E;color:#fff;font-family:sans-serif;padding:40px'><h2>Collection is temporarily paused</h2></body></html>", {
        status: 410,
        headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }
      });
    }
    const merchantCfg = masterSettings.merchant_intent;
    const merchantIntent = Boolean(merchantCfg?.enabled && merchantCfg.vpa &&
      merchantCfg.name && merchantCfg.mcc);
    return new Response(renderStage1LinkPage(origin, token, link, {
      ...profile,
      upi_id: merchantIntent ? merchantCfg.vpa : link.upi_id || profile.upi_id,
      payee_name: merchantIntent ? merchantCfg.name : link.payee_name || profile.payee_name
    }, masterSettings.branding, merchantIntent), {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }
    });
  }

  // ---- Public Checkout API (/api/v1/checkout/...) ----
  if (path.startsWith("/api/v1/checkout/")) {
    const getLink = path.match(/^\/api\/v1\/checkout\/([A-Za-z0-9_-]{12,80})$/);
    if (getLink && request.method === "GET") {
      const profile = await getProfile(env);
      if (!profile.collection_enabled) {
        return json({ available: false, reason: "collection_disabled", bank_verified: false }, 410, origin);
      }
      if ((await getOwnerSettings(env, profile.merchant_id)).paused) {
        return json({ available: false, reason: "collection_paused", bank_verified: false }, 410, origin);
      }
      const link = await env.DB.prepare("SELECT * FROM owner_payment_links WHERE token=? LIMIT 1").bind(getLink[1]).first();
      if (!link) return json({ available: false, reason: "not_found", bank_verified: false }, 404, origin);
      if (!Number(link.enabled)) return json({ available: false, reason: "link_disabled", bank_verified: false }, 410, origin);
      if (link.expires_at && Date.parse(link.expires_at) <= Date.now()) return json({ available: false, reason: "link_expired", bank_verified: false }, 410, origin);
      if (Number(link.uses) >= Number(link.max_uses)) return json({ available: false, reason: "link_exhausted", bank_verified: false }, 410, origin);
      return json({
        available: true,
        label: link.label || null,
        note: link.note || null,
        amount_minor: Number(link.amount_minor),
        currency: "INR",
        payee_name: link.payee_name || profile.payee_name,
        upi_id: link.upi_id || profile.upi_id,
        uses_remaining: Math.max(0, Number(link.max_uses) - Number(link.uses)),
        expires_at: link.expires_at || null,
        bank_verified: false
      }, 200, origin);
    }

    const claimLink = path.match(/^\/api\/v1\/checkout\/([A-Za-z0-9_-]{12,80})\/claim$/);
    if (claimLink && request.method === "POST") {
      const profile = await getProfile(env);
      if (!profile.collection_enabled) {
        return json({ error: "Collection is currently disabled", code: "collection_disabled", bank_verified: false }, 410, origin);
      }
      if ((await getOwnerSettings(env, profile.merchant_id)).paused) {
        return json({ error: "Collection is temporarily paused by the owner", code: "collection_paused", bank_verified: false }, 410, origin);
      }
      const link = await env.DB.prepare("SELECT * FROM owner_payment_links WHERE token=? LIMIT 1").bind(claimLink[1]).first();
      if (!link) return json({ error: "Payment link not found", code: "not_found" }, 404, origin);
      if (!Number(link.enabled)) return json({ error: "Payment link disabled", code: "link_disabled" }, 410, origin);
      if (link.expires_at && Date.parse(link.expires_at) <= Date.now()) return json({ error: "Payment link expired", code: "link_expired" }, 410, origin);
      if (Number(link.uses) >= Number(link.max_uses)) return json({ error: "Payment link exhausted", code: "link_exhausted" }, 410, origin);

      const reserved = await env.DB.prepare(
        `UPDATE owner_payment_links SET uses=uses+1, updated_at=datetime('now')
         WHERE id=? AND enabled=1 AND uses<max_uses AND (expires_at IS NULL OR datetime(expires_at) > datetime('now'))`
      ).bind(link.id).run();
      if (Number(reserved.meta?.changes || 0) !== 1) {
        return json({ error: "Payment link unavailable", code: "link_unavailable" }, 410, origin);
      }

      const created = await createTrackedOwnerOrder(env, profile, {
        amountMinor: Number(link.amount_minor),
        note: link.note || link.label || null,
        upiSnapshot: (link.upi_id && link.payee_name) ? { upi_id: link.upi_id, payee_name: link.payee_name } : null,
        collectionSource: "payment_link",
        paymentLinkId: link.id
      });
      if (!created.ok) {
        await env.DB.prepare("UPDATE owner_payment_links SET uses=max(uses-1,0), updated_at=datetime('now') WHERE id=?").bind(link.id).run();
        return json(created.body, created.status, origin);
      }
      const publicToken = newToken(18);
      await env.DB.prepare(
        "INSERT INTO owner_public_orders (public_token,order_id,merchant_id,payment_link_id) VALUES (?,?,?,?)"
      ).bind(publicToken, created.body.order.id, profile.merchant_id, link.id).run();

      let qrSvg = null;
      try {
        qrSvg = await generateQrSvg(created.body.order.qr_payload || created.body.order.upi_intent);
      } catch {
        qrSvg = null; // Copy UPI ID + exact amount still work without the QR.
      }
      return json({
        public_token: publicToken,
        order_id: created.body.order.id,
        reference: created.body.order.reference,
        payable_amount_minor: created.body.order.payable_amount_minor,
        amount_minor: created.body.order.payable_amount_minor,
        currency: "INR",
        upi_id: created.body.order.upi_id,
        payee_name: created.body.order.payee_name,
        upi_intent: created.body.order.upi_intent,
        qr_payload: created.body.order.qr_payload || created.body.order.upi_intent,
        upi_open_intent: created.body.order.upi_open_intent || simplifyUpiIntent(created.body.order.upi_intent),
        upi_open_variants: created.body.order.upi_open_variants || upiOpenVariantsFromIntent(created.body.order.upi_intent),
        collection_mode: created.body.order.collection_mode || "personal_qr",
        primary_html: checkoutPrimaryHtml({
          upiId: created.body.order.upi_id,
          payeeName: created.body.order.payee_name,
          amountText: (Number(created.body.order.payable_amount_minor) / 100).toFixed(2),
          merchantIntent: created.body.order.collection_mode === "merchant_intent",
          openIntent: created.body.order.upi_open_intent
        }),
        fallback_html: checkoutFallbackHtml({
          upiId: created.body.order.upi_id,
          payeeName: created.body.order.payee_name,
          amountText: (Number(created.body.order.payable_amount_minor) / 100).toFixed(2),
          variants: created.body.order.upi_open_variants || upiOpenVariantsFromIntent(created.body.order.upi_intent),
          merchantIntent: created.body.order.collection_mode === "merchant_intent"
        }),
        verify_html: checkoutVerifyHtml({
          amountText: (Number(created.body.order.payable_amount_minor) / 100).toFixed(2)
        }),
        verification_priority: VERIFICATION_PRIORITY,
        verification_priority_note: VERIFICATION_PRIORITY_NOTE,
        verification_waiting_copy: VERIFICATION_WAITING_COPY,
        qr_svg: qrSvg,
        status: "pending",
        bank_verified: false,
        expires_at: created.body.order.expires_at
      }, 201, origin);
    }

    const statusRoute = path.match(/^\/api\/v1\/checkout\/orders\/([A-Za-z0-9_-]{12,80})\/status$/);
    if (statusRoute && request.method === "GET") {
      const mapping = await env.DB.prepare("SELECT order_id,merchant_id FROM owner_public_orders WHERE public_token=?").bind(statusRoute[1]).first();
      if (!mapping) return json({ error: "Order not found", code: "not_found" }, 404, origin);
      await expireStaleOrders(env, mapping.merchant_id);
      const order = await env.DB.prepare("SELECT * FROM owner_orders WHERE id=?").bind(mapping.order_id).first();
      if (!order) return json({ error: "Order not found", code: "not_found" }, 404, origin);
      return json({
        order_id: order.id,
        reference: order.reference,
        payable_amount_minor: Number(order.payable_amount_minor),
        currency: order.currency,
        status: order.status,
        confirmation_label: order.confirmation_label || null,
        confirmation_source: order.confirmation_source || null,
        collection_mode: order.collection_mode || "personal_qr",
        auto_confirmed: Boolean(order.confirmation_label &&
          /auto-confirmed/i.test(order.confirmation_label)),
        expires_at: order.expires_at,
        observed_at: order.observed_at || null,
        confirmed_at: order.confirmed_at || null,
        verification_priority: VERIFICATION_PRIORITY,
        verification_waiting_copy: VERIFICATION_WAITING_COPY,
        rejected_at: order.rejected_at || null,
        bank_verified: false
      }, 200, origin);
    }

    const utrRoute = path.match(/^\/api\/v1\/checkout\/orders\/([A-Za-z0-9_-]{12,80})\/(utr-claim|screenshot)$/);
    if (utrRoute && request.method === "POST") {
      const mapping = await env.DB.prepare("SELECT order_id,merchant_id FROM owner_public_orders WHERE public_token=?").bind(utrRoute[1]).first();
      if (!mapping) return json({ error: "Order not found", code: "not_found" }, 404, origin);
      await expireStaleOrders(env, mapping.merchant_id);
      const order = await env.DB.prepare("SELECT * FROM owner_orders WHERE id=? AND merchant_id=?").bind(mapping.order_id, mapping.merchant_id).first();
      if (!order) return json({ error: "Order not found", code: "not_found" }, 404, origin);
      const raw = await request.text().catch(() => "");
      if (raw.length > 1024 * 1024) {
        return json({ error: "Invalid or oversized JSON body", code: "invalid_body", bank_verified: false }, 413, origin);
      }
      let body = {};
      try { body = raw ? JSON.parse(raw) : {}; } catch { body = null; }
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return json({ error: "Invalid JSON body", code: "invalid_body", bank_verified: false }, 400, origin);
      }
      if (utrRoute[2] === "screenshot") {
        const stored = await storeScreenshotProof(env, mapping.merchant_id, order.id, body, "checkout");
        if (!stored.ok) {
          return json({ error: stored.error, code: stored.code, bank_verified: false },
            stored.status, origin);
        }
        // Checkout does no OCR: typed UTR verifies now; screenshot-only
        // is stored for owner-app ML Kit OCR review.
        const verification = await submitPaymentVerification(env, mapping.merchant_id, {
          order, source: "checkout_screenshot", screenshot_id: stored.screenshot.id,
          utr: body.utr, amount_minor: body.amount_minor,
          extracted_amount_minor: body.extracted_amount_minor,
          payee_vpa: body.payee_vpa || body.extracted_payee_vpa,
          payee_name: body.payee_name,
          paid_at: body.paid_at, ocr_text: body.ocr_text,
          ocr_failed: body.ocr_failed, ocr_success: body.ocr_success,
          ocr_engine: body.ocr_engine
        });
        const { http_status, webhook, ...view } = verification;
        void webhook; void http_status;
        return json({ screenshot: stored.screenshot, ...view, bank_verified: false },
          verification.auto_confirmed ? 200 : 201, origin);
      }
      const verification = await submitPaymentVerification(env, mapping.merchant_id, {
        order, source: "checkout_utr", utr: body.utr,
        amount_minor: body.amount_minor,
        extracted_amount_minor: body.extracted_amount_minor,
        payee_vpa: body.payee_vpa || body.extracted_payee_vpa,
        payee_name: body.payee_name,
        paid_at: body.paid_at, ocr_text: body.ocr_text,
        ocr_failed: body.ocr_failed, ocr_success: body.ocr_success,
        ocr_engine: body.ocr_engine
      });
      const { http_status, webhook, ...view } = verification;
      void webhook;
      return json({ ...view, bank_verified: false }, http_status || 200, origin);
    }

    return json({ error: "Checkout route not found", code: "not_found" }, 404, origin);
  }

  // ---- Owner-authenticated Stage 1 APIs (/api/v1/owner/...) ----
  if (!path.startsWith("/api/v1/owner/")) return null;

  const auth = await requireOwnerSession(request, env, json, origin);
  if (!auth.ok) return auth.response;
  const session = auth.session;

  // Profile GET / PATCH
  if (path === "/api/v1/owner/profile" && request.method === "GET") {
    return json(await getProfile(env, session.email), 200, origin);
  }
  if (path === "/api/v1/owner/profile" && request.method === "PATCH") {
    const body = await request.json().catch(() => ({}));
    const current = await getProfile(env, session.email);
    const upiId = body.upi_id !== undefined ? text(body.upi_id, 128) : current.upi_id;
    const payeeName = body.payee_name !== undefined ? text(body.payee_name, 100) : current.payee_name;
    if (!UPI_RE.test(upiId)) return json({ error: "Invalid UPI ID", code: "invalid_upi_id" }, 400, origin);
    if (!payeeName) return json({ error: "Payee name is required", code: "invalid_payee_name" }, 400, origin);

    // M3: If UPI ID or payee name changed on an already-configured profile, reset collection_enabled=0 until re-confirmed.
    const identityChanged = current.configured && (upiId !== current.upi_id || payeeName !== current.payee_name);
    const enabled = identityChanged
      ? false
      : (body.collection_enabled !== undefined ? Boolean(body.collection_enabled) : current.collection_enabled);
    const confirmedAt = identityChanged ? null : (enabled ? (current.confirmed_at || new Date().toISOString()) : current.confirmed_at);

    await env.DB.prepare(
      `INSERT INTO owner_profile (id,merchant_id,owner_email,upi_id,payee_name,collection_enabled,confirmed_at,daily_cap_minor,monthly_cap_minor,max_order_minor,max_open_orders,bank_verified)
       VALUES ('owner',?,?,?,?,?,?,?,?,?,?,0)
       ON CONFLICT(id) DO UPDATE SET
         upi_id=excluded.upi_id,
         payee_name=excluded.payee_name,
         collection_enabled=excluded.collection_enabled,
         confirmed_at=excluded.confirmed_at,
         updated_at=datetime('now')`
    ).bind(
      OWNER_MERCHANT_ID, session.email, upiId, payeeName, enabled ? 1 : 0, confirmedAt,
      current.daily_cap_minor, current.monthly_cap_minor, current.max_order_minor, current.max_open_orders
    ).run();
    // Android profile extras: auto_confirm, checkout branding, caps, paise_mode.
    await applyProfileExtras(env, current.merchant_id || OWNER_MERCHANT_ID, body).catch(() => {});
    return json(await getProfile(env, session.email), 200, origin);
  }

  const profile = await getProfile(env, session.email);
  const merchantId = profile.merchant_id || OWNER_MERCHANT_ID;

  // Orders create / list / get / cancel / confirm / reject
  if (path === "/api/v1/owner/orders" && request.method === "POST") {
    const idem = requireIdempotencyKey(request, json, origin);
    if (!idem.ok) return idem.response;
    const body = await request.json().catch(() => ({}));
    const amountMinor = Number(body.amount_minor);
    const note = text(body.note, 200) || null;
    const customerRef = text(body.customer_ref, 120) || null;
    const expiryMinutes = body.expiry_minutes ?? 30;
    const mode = body.mode === undefined ? "live" : text(body.mode, 10);
    if (!["live", "test"].includes(mode)) {
      return json({ error: "mode must be live or test", code: "invalid_mode", bank_verified: false }, 400, origin);
    }
    const requestHash = await sha256Hex(JSON.stringify({ amountMinor, note, customerRef, expiryMinutes, mode }));

    const reservation = await reserveIdempotency(env, "owner_order_create", idem.key, requestHash);
    if (!reservation.reserved) return json(reservation.body, reservation.status, origin);

    const created = await createTrackedOwnerOrder(env, profile, { amountMinor, note, customerRef, expiryMinutes, mode });
    if (!created.ok) {
      await env.DB.prepare("DELETE FROM owner_idempotency_keys WHERE scope='owner_order_create' AND key_hash=? AND resource_id=?").bind(reservation.keyHash, reservation.fence).run();
      return json(created.body, created.status, origin);
    }
    const upd = await env.DB.prepare(
      "UPDATE owner_idempotency_keys SET resource_id=?, response_json=? WHERE scope='owner_order_create' AND key_hash=? AND resource_id=?"
    ).bind(created.body.order.id, JSON.stringify(created.body), reservation.keyHash, reservation.fence).run();
    if (Number(upd.meta?.changes || 0) !== 1) {
      const latest = await env.DB.prepare(
        "SELECT request_hash,resource_id,response_json FROM owner_idempotency_keys WHERE scope='owner_order_create' AND key_hash=? LIMIT 1"
      ).bind(reservation.keyHash).first();
      // M2 orphan: this request lost the completion race (e.g. reservation
      // evicted after >60s and a retry won). Cancel the just-created loser
      // order so it can never be collected/confirmed as a duplicate.
      if (!latest || latest.resource_id !== created.body.order.id) {
        await env.DB.prepare(
          "UPDATE owner_orders SET status='cancelled', updated_at=datetime('now') WHERE id=? AND merchant_id=? AND status='pending'"
        ).bind(created.body.order.id, merchantId).run().catch(() => {});
      }
      const stored = latest && latest.request_hash === requestHash && latest.response_json && latest.resource_id !== "pending" && !String(latest.resource_id || "").startsWith("pending:")
        ? parseStoredResponse(latest.response_json) : null;
      if (stored) return json({ ...stored, idempotent_replay: true }, 200, origin);
      return json({ error: "Idempotency conflict", code: "idempotency_conflict" }, 409, origin);
    }
    return json(created.body, 201, origin);
  }

  if (path === "/api/v1/owner/orders" && request.method === "GET") {
    await expireStaleOrders(env, merchantId);
    const statusFilter = url.searchParams.get("status");
    const limit = Math.max(1, Math.min(100, Number(url.searchParams.get("limit") || 50)));
    const rows = statusFilter
      ? await env.DB.prepare("SELECT * FROM owner_orders WHERE merchant_id=? AND status=? ORDER BY created_at DESC LIMIT ?").bind(merchantId, statusFilter, limit).all()
      : await env.DB.prepare("SELECT * FROM owner_orders WHERE merchant_id=? ORDER BY created_at DESC LIMIT ?").bind(merchantId, limit).all();
    return json({ orders: rows.results || [], bank_verified: false }, 200, origin);
  }

  const orderMatch = path.match(/^\/api\/v1\/owner\/orders\/([A-Za-z0-9-]{8,64})(?:\/(cancel|confirm|reject))?$/);
  if (orderMatch) {
    const orderId = orderMatch[1];
    const action = orderMatch[2] || "";
    await expireStaleOrders(env, merchantId);
    const order = await env.DB.prepare("SELECT * FROM owner_orders WHERE id=? AND merchant_id=?").bind(orderId, merchantId).first();
    if (!order) return json({ error: "Order not found", code: "not_found" }, 404, origin);

    if (!action && request.method === "GET") {
      let upiIntent = null;
      if (order.status === "pending" && (order.upi_id || profile.upi_id)) {
        try {
          upiIntent = buildIntentForOrder({
            upiId: order.upi_id || profile.upi_id,
            payeeName: order.payee_name || profile.payee_name,
            amountMinor: Number(order.payable_amount_minor),
            currency: "INR",
            reference: order.reference,
            note: order.note || undefined,
            collectionMode: order.collection_mode || "personal_qr",
            mcc: order.merchant_mcc || null,
            orgid: order.merchant_orgid || null,
            sign: order.merchant_sign || null
          });
        } catch { upiIntent = null; }
      }
      let qrPayload = upiIntent;
      if (upiIntent && order.collection_mode === "merchant_intent") {
        try {
          qrPayload = buildIntentForOrder({
            upiId: order.upi_id || profile.upi_id,
            payeeName: order.payee_name || profile.payee_name,
            amountMinor: Number(order.payable_amount_minor), currency: "INR",
            reference: order.reference, note: order.note || undefined,
            collectionMode: "merchant_intent", mcc: order.merchant_mcc || null,
            orgid: order.merchant_orgid || null, sign: order.merchant_sign || null,
            channel: "qr"
          });
        } catch { qrPayload = upiIntent; }
      }
      return json({ order: { ...order, upi_intent: upiIntent, qr_payload: qrPayload,
        upi_open_intent: upiIntent ? simplifyUpiIntent(upiIntent) : null,
        upi_open_variants: upiIntent ? upiOpenVariantsFromIntent(upiIntent) : null,
        bank_verified: false }, bank_verified: false }, 200, origin);
    }

    // H1: Status-guarded cancel with meta.changes === 1 check.
    if (action === "cancel" && request.method === "POST") {
      const res = await env.DB.prepare(
        "UPDATE owner_orders SET status='cancelled', updated_at=datetime('now') WHERE id=? AND merchant_id=? AND status='pending'"
      ).bind(orderId, merchantId).run();
      if (Number(res.meta?.changes || 0) !== 1) {
        return json({ error: "Only pending orders can be cancelled", code: "invalid_state" }, 409, origin);
      }
      return json({ ok: true, status: "cancelled", bank_verified: false }, 200, origin);
    }

    // H1: Status-guarded reject with meta.changes === 1 check.
    if (action === "reject" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const reason = text(body.reason || "Rejected by owner", 200);
      const res = await env.DB.prepare(
        "UPDATE owner_orders SET status='rejected', rejected_at=datetime('now'), rejection_reason=?, updated_at=datetime('now') WHERE id=? AND merchant_id=? AND status IN ('pending','observed_paid')"
      ).bind(reason, orderId, merchantId).run();
      if (Number(res.meta?.changes || 0) !== 1) {
        return json({ error: "Order cannot be rejected in current state", code: "invalid_state" }, 409, origin);
      }
      return json({ ok: true, status: "rejected", rejection_reason: reason, bank_verified: false }, 200, origin);
    }

    // H1: Atomic confirm + ledger in one batch(); already_confirmed replay self-heals missing ledger entry.
    if (action === "confirm" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      if (body.attestation !== true) {
        return json({ error: "Explicit owner attestation checkbox is required", code: "attestation_required" }, 400, origin);
      }
      const isTestOrder = order.mode === "test";
      if (order.status === "confirmed") {
        if (isTestOrder) {
          // Test orders never post to the ledger and never webhook.
          return json({ ok: true, status: "confirmed", already_confirmed: true, mode: "test", bank_verified: false }, 200, origin);
        }
        await env.DB.prepare(
          `INSERT OR IGNORE INTO owner_ledger_entries
             (id,merchant_id,order_id,entry_type,direction,amount_minor,currency,utr_hash,attested_by,bank_verified,note)
           SELECT ?, merchant_id, id, 'owner_collection', 'credit', payable_amount_minor, 'INR', utr_hash, COALESCE(confirmed_by, ?), 0, COALESCE(note, reference)
             FROM owner_orders
            WHERE id=? AND merchant_id=? AND status='confirmed'`
        ).bind(crypto.randomUUID(), session.email, orderId, merchantId).run();
        const ledgerOk = await env.DB.prepare("SELECT 1 AS ok FROM owner_ledger_entries WHERE order_id=? LIMIT 1").bind(orderId).first();
        if (!ledgerOk) return json({ error: "Could not verify ledger entry", code: "ledger_missing" }, 500, origin);
        let webhookReplay = null;
        if (order.app_id) {
          // Replay also retries a failed/queued order.confirmed delivery.
          webhookReplay = await enqueueConfirmedWebhook(env, order).catch(() => null);
        }
        return json({ ok: true, status: "confirmed", already_confirmed: true, webhook: webhookReplay, bank_verified: false }, 200, origin);
      }
      if (!["pending", "observed_paid"].includes(order.status)) {
        return json({ error: "Order cannot be confirmed in status " + order.status, code: "invalid_state" }, 409, origin);
      }

      let utrHash = order.utr_hash || null;
      let utrMasked = order.utr_masked || null;
      if (body.utr) {
        const rawUtr = text(body.utr, 30);
        if (!UTR_RE.test(rawUtr)) return json({ error: "Invalid UTR format", code: "invalid_utr" }, 400, origin);
        utrHash = await sha256Hex(rawUtr.toUpperCase());
        utrMasked = maskUtr(rawUtr);
      }

      if (utrHash) {
        const dup = await env.DB.prepare(
          "SELECT id FROM owner_orders WHERE merchant_id=? AND utr_hash=? AND id<>? AND status='confirmed' LIMIT 1"
        ).bind(merchantId, utrHash, orderId).first();
        if (dup) {
          await env.DB.prepare(
            "INSERT INTO owner_utr_reviews (id,merchant_id,order_id,utr_hash,reason,detail_json) VALUES (?,?,?,?,'duplicate_utr',?)"
          ).bind(crypto.randomUUID(), merchantId, orderId, utrHash, JSON.stringify({ conflicting_order_id: dup.id })).run();
          return json({ error: "Duplicate UTR already confirmed on another order", code: "duplicate_utr" }, 409, origin);
        }
      }

      try {
        const masterCols = await hasMasterOrderColumns(env);
        const confirmUpdate = masterCols ? env.DB.prepare(
          `UPDATE owner_orders
              SET status='confirmed', utr_hash=?, utr_masked=?, confirmed_at=datetime('now'), confirmed_by=?,
                  confirmation_source='owner_manual', confirmation_label='Confirmed by owner',
                  updated_at=datetime('now')
            WHERE id=? AND merchant_id=? AND status IN ('pending','observed_paid')`
        ).bind(utrHash, utrMasked, session.email, orderId, merchantId) : env.DB.prepare(
          `UPDATE owner_orders
              SET status='confirmed', utr_hash=?, utr_masked=?, confirmed_at=datetime('now'), confirmed_by=?, updated_at=datetime('now')
            WHERE id=? AND merchant_id=? AND status IN ('pending','observed_paid')`
        ).bind(utrHash, utrMasked, session.email, orderId, merchantId);
        // Test orders: update only — no ledger entry, ever.
        const statements = isTestOrder ? [confirmUpdate] : [
          confirmUpdate,
          env.DB.prepare(
            `INSERT OR IGNORE INTO owner_ledger_entries
               (id,merchant_id,order_id,entry_type,direction,amount_minor,currency,utr_hash,attested_by,bank_verified,note)
             SELECT ?, merchant_id, id, 'owner_collection', 'credit', payable_amount_minor, 'INR', utr_hash, ?, 0, COALESCE(note, reference)
               FROM owner_orders
              WHERE id=? AND merchant_id=? AND status='confirmed'`
          ).bind(crypto.randomUUID(), session.email, orderId, merchantId)
        ];
        const results = await env.DB.batch(statements);
        const updateChanges = Number(results?.[0]?.meta?.changes || 0);
        if (updateChanges !== 1) {
          return json({ error: "Order status changed concurrently; cannot confirm", code: "invalid_state" }, 409, origin);
        }
        const ledgerChanges = isTestOrder ? 1 : Number(results?.[1]?.meta?.changes || 0);
        if (!isTestOrder && ledgerChanges !== 1) {
          const exists = await env.DB.prepare("SELECT 1 AS ok FROM owner_ledger_entries WHERE order_id=? LIMIT 1").bind(orderId).first();
          if (!exists) return json({ error: "Ledger posting failed", code: "ledger_post_failed" }, 500, origin);
        }
      } catch (err) {
        const msg = String(err?.message || err || "");
        if (/UNIQUE/i.test(msg)) {
          return json({ error: "Duplicate UTR conflict", code: "duplicate_utr" }, 409, origin);
        }
        return json({ error: "Could not confirm order", code: "confirm_failed" }, 500, origin);
      }

      if (!isTestOrder) {
        const confirmedRow = await env.DB.prepare("SELECT * FROM owner_orders WHERE id=?").bind(orderId).first().catch(() => null);
        await notifyTelegram(env, "order.confirmed", confirmedRow || order).catch(() => {});
      }
      let webhook = null;
      if (!isTestOrder && order.app_id) {
        // Live gateway order: enqueue order.confirmed once and attempt
        // delivery. Webhook failure never fails the owner's confirmation.
        const confirmedOrder = await env.DB.prepare("SELECT * FROM owner_orders WHERE id=?").bind(orderId).first().catch(() => order);
        webhook = await enqueueConfirmedWebhook(env, confirmedOrder || order).catch(() => null);
      }
      return json({
        ok: true,
        status: "confirmed",
        confirmed_by: session.email,
        label: "Confirmed by owner",
        mode: isTestOrder ? "test" : "live",
        webhook,
        bank_verified: false
      }, 200, origin);
    }
  }

  // Payment links (M2 reserve-first idempotency + profile check)
  if (path === "/api/v1/owner/payment-links" && request.method === "POST") {
    if ((await getOwnerSettings(env, merchantId)).paused) {
      return json({ error: "Collection is paused by the owner", code: "collection_paused", bank_verified: false }, 409, origin);
    }
    if (!profile.configured || !profile.collection_enabled || !profile.upi_id || !profile.payee_name) {
      return json({ error: "Confirm your UPI setup before creating payment links", code: "collection_not_confirmed" }, 409, origin);
    }
    const idem = requireIdempotencyKey(request, json, origin);
    if (!idem.ok) return idem.response;
    const body = await request.json().catch(() => ({}));
    const amountMinor = Number(body.amount_minor);
    if (!Number.isSafeInteger(amountMinor) || amountMinor < 100 || amountMinor > profile.max_order_minor) {
      return json({ error: "Invalid link amount", code: "invalid_amount" }, 400, origin);
    }
    const maxUses = body.max_uses === undefined || body.max_uses === null ? 1 : Number(body.max_uses);
    if (!Number.isSafeInteger(maxUses) || maxUses < 1 || maxUses > 1000) {
      return json({ error: "Invalid max_uses (must be 1..1000)", code: "invalid_max_uses" }, 400, origin);
    }
    let expiryMinutes = null;
    if (body.expiry_minutes !== undefined && body.expiry_minutes !== null && body.expiry_minutes !== "") {
      const expNum = Number(body.expiry_minutes);
      if (!Number.isFinite(expNum) || expNum < 5 || expNum > 43200) {
        return json({ error: "Invalid expiry_minutes (must be 5..43200)", code: "invalid_expiry" }, 400, origin);
      }
      expiryMinutes = expNum;
    }
    const label = text(body.label, 120) || null;
    const note = text(body.note, 200) || null;
    const requestHash = await sha256Hex(JSON.stringify({ amountMinor, label, note, maxUses, expiryMinutes }));

    const reservation = await reserveIdempotency(env, "owner_link_create", idem.key, requestHash);
    if (!reservation.reserved) return json(reservation.body, reservation.status, origin);

    const id = crypto.randomUUID();
    const token = newToken(18);
    const expiresAt = expiryMinutes
      ? new Date(Date.now() + expiryMinutes * 60000).toISOString()
      : null;

    await env.DB.prepare(
      `INSERT INTO owner_payment_links (id,merchant_id,token,upi_id,payee_name,label,amount_minor,currency,note,enabled,max_uses,uses,expires_at)
       VALUES (?,?,?,?,?,?,?,'INR',?,1,?,0,?)`
    ).bind(id, merchantId, token, profile.upi_id, profile.payee_name, label, amountMinor, note, maxUses, expiresAt).run();

    const payload = {
      payment_link: {
        id,
        token,
        url: "/pay/" + token,
        upi_id: profile.upi_id,
        payee_name: profile.payee_name,
        amount_minor: amountMinor,
        currency: "INR",
        label,
        note,
        enabled: true,
        max_uses: maxUses,
        uses: 0,
        expires_at: expiresAt
      },
      bank_verified: false
    };
    const upd = await env.DB.prepare(
      "UPDATE owner_idempotency_keys SET resource_id=?, response_json=? WHERE scope='owner_link_create' AND key_hash=? AND resource_id=?"
    ).bind(id, JSON.stringify(payload), reservation.keyHash, reservation.fence).run();
    if (Number(upd.meta?.changes || 0) !== 1) {
      const latest = await env.DB.prepare(
        "SELECT request_hash,resource_id,response_json FROM owner_idempotency_keys WHERE scope='owner_link_create' AND key_hash=? LIMIT 1"
      ).bind(reservation.keyHash).first();
      // M2 orphan: disable the just-created loser link (see order path).
      if (!latest || latest.resource_id !== id) {
        await env.DB.prepare(
          "UPDATE owner_payment_links SET enabled=0, disabled_at=datetime('now'), updated_at=datetime('now') WHERE id=? AND merchant_id=?"
        ).bind(id, merchantId).run().catch(() => {});
      }
      const stored = latest && latest.request_hash === requestHash && latest.response_json && latest.resource_id !== "pending" && !String(latest.resource_id || "").startsWith("pending:")
        ? parseStoredResponse(latest.response_json) : null;
      if (stored) return json({ ...stored, idempotent_replay: true }, 200, origin);
      return json({ error: "Idempotency conflict", code: "idempotency_conflict" }, 409, origin);
    }
    return json(payload, 201, origin);
  }

  if (path === "/api/v1/owner/payment-links" && request.method === "GET") {
    const rows = await env.DB.prepare("SELECT * FROM owner_payment_links WHERE merchant_id=? ORDER BY created_at DESC LIMIT 50").bind(merchantId).all();
    return json({ payment_links: rows.results || [], bank_verified: false }, 200, origin);
  }

  const disableMatch = path.match(/^\/api\/v1\/owner\/payment-links\/([A-Za-z0-9-]{8,64})\/disable$/);
  if (disableMatch && request.method === "POST") {
    const res = await env.DB.prepare(
      "UPDATE owner_payment_links SET enabled=0, disabled_at=datetime('now'), updated_at=datetime('now') WHERE id=? AND merchant_id=?"
    ).bind(disableMatch[1], merchantId).run();
    if (Number(res.meta?.changes || 0) === 0) return json({ error: "Link not found", code: "not_found" }, 404, origin);
    return json({ ok: true, enabled: false }, 200, origin);
  }

  // Dashboard stats & timeseries (Asia/Kolkata day/month)
  if (path === "/api/v1/owner/dashboard/stats" && request.method === "GET") {
    await expireStaleOrders(env, merchantId);
    const liveOnly = await liveOnlyFilter(env);
    const todayRow = await env.DB.prepare(
      "SELECT COALESCE(SUM(payable_amount_minor),0) AS minor, COUNT(*) AS cnt FROM owner_orders WHERE merchant_id=? AND status='confirmed' AND date(datetime(confirmed_at,'+330 minutes'))=date(datetime('now','+330 minutes'))" + liveOnly
    ).bind(merchantId).first();
    const monthRow = await env.DB.prepare(
      "SELECT COALESCE(SUM(payable_amount_minor),0) AS minor, COUNT(*) AS cnt FROM owner_orders WHERE merchant_id=? AND status='confirmed' AND strftime('%Y-%m',datetime(confirmed_at,'+330 minutes'))=strftime('%Y-%m',datetime('now','+330 minutes'))" + liveOnly
    ).bind(merchantId).first();
    const pendingRow = await env.DB.prepare(
      "SELECT COALESCE(SUM(payable_amount_minor),0) AS minor, COUNT(*) AS cnt FROM owner_orders WHERE merchant_id=? AND status='pending'" + liveOnly
    ).bind(merchantId).first();
    const observedRow = await env.DB.prepare(
      "SELECT COALESCE(SUM(payable_amount_minor),0) AS minor, COUNT(*) AS cnt FROM owner_orders WHERE merchant_id=? AND status='observed_paid'" + liveOnly
    ).bind(merchantId).first();
    const expiredRow = await env.DB.prepare(
      "SELECT COUNT(*) AS cnt FROM owner_orders WHERE merchant_id=? AND status='expired'" + liveOnly
    ).bind(merchantId).first();
    const rejectedRow = await env.DB.prepare(
      "SELECT COUNT(*) AS cnt FROM owner_orders WHERE merchant_id=? AND status='rejected'" + liveOnly
    ).bind(merchantId).first();
    // confirmation_* columns arrive with 0046; guard for older schemas.
    const masterCols = await hasMasterOrderColumns(env);
    const autoTodayRow = masterCols ? await env.DB.prepare(
      "SELECT COUNT(*) AS cnt FROM owner_orders WHERE merchant_id=? AND status='confirmed' AND confirmation_source='localproof_notification' AND date(datetime(confirmed_at,'+330 minutes'))=date(datetime('now','+330 minutes'))" + liveOnly
    ).bind(merchantId).first().catch(() => null) : null;
    const recentCols = masterCols
      ? "id,reference,payable_amount_minor,base_amount_minor,offset_paise,status,note,customer_ref,utr_masked,confirmation_source,confirmation_label,created_at,expires_at,confirmed_at"
      : "id,reference,payable_amount_minor,status,note,created_at,confirmed_at";
    const recent = await env.DB.prepare(
      "SELECT " + recentCols + " FROM owner_orders WHERE merchant_id=?" + liveOnly + " ORDER BY created_at DESC LIMIT 8"
    ).bind(merchantId).all();
    return json({
      confirmed_today_minor: Number(todayRow?.minor || 0),
      confirmed_today_count: Number(todayRow?.cnt || 0),
      confirmed_month_minor: Number(monthRow?.minor || 0),
      confirmed_month_count: Number(monthRow?.cnt || 0),
      pending_minor: Number(pendingRow?.minor || 0),
      pending_count: Number(pendingRow?.cnt || 0),
      observed_review_minor: Number(observedRow?.minor || 0),
      observed_review_count: Number(observedRow?.cnt || 0),
      expired_count: Number(expiredRow?.cnt || 0),
      rejected_count: Number(rejectedRow?.cnt || 0),
      auto_confirmed_today_count: Number(autoTodayRow?.cnt || 0),
      recent_orders: recent.results || [],
      computed_at: new Date().toISOString(),
      bank_verified: false,
      ledger_note: "Internal ledger - not your bank balance"
    }, 200, origin);
  }

  if (path === "/api/v1/owner/dashboard/timeseries" && request.method === "GET") {
    const liveOnly = await liveOnlyFilter(env);
    const days = Math.max(7, Math.min(30, Number(url.searchParams.get("days") || 7)));
    const rows = await env.DB.prepare(
      `SELECT date(datetime(confirmed_at,'+330 minutes')) AS day, COALESCE(SUM(payable_amount_minor),0) AS total_minor, COUNT(*) AS count
         FROM owner_orders
        WHERE merchant_id=? AND status='confirmed' AND datetime(confirmed_at,'+330 minutes') >= datetime('now','+330 minutes','-' || ? || ' days')` + liveOnly + `
        GROUP BY date(datetime(confirmed_at,'+330 minutes'))
        ORDER BY day ASC`
    ).bind(merchantId, days).all();
    return json({ days, points: rows.results || [], bank_verified: false }, 200, origin);
  }

  // Ledger list & summary (dedicated owner_ledger_entries table)
  if (path === "/api/v1/owner/ledger" && request.method === "GET") {
    const limit = Math.max(1, Math.min(100, Number(url.searchParams.get("limit") || 50)));
    const rows = await env.DB.prepare(
      "SELECT * FROM owner_ledger_entries WHERE merchant_id=? ORDER BY created_at DESC LIMIT ?"
    ).bind(merchantId, limit).all();
    return json({
      entries: rows.results || [],
      bank_verified: false,
      disclaimer: "Internal ledger - not your bank balance"
    }, 200, origin);
  }

  if (path === "/api/v1/owner/ledger/summary" && request.method === "GET") {
    const row = await env.DB.prepare(
      `SELECT COALESCE(SUM(CASE WHEN direction='credit' THEN amount_minor ELSE -amount_minor END),0) AS net_minor,
              COUNT(*) AS entry_count
         FROM owner_ledger_entries WHERE merchant_id=?`
    ).bind(merchantId).first();
    return json({
      net_minor: Number(row?.net_minor || 0),
      entry_count: Number(row?.entry_count || 0),
      currency: "INR",
      bank_verified: false,
      disclaimer: "Internal ledger - not your bank balance"
    }, 200, origin);
  }

  return json({ error: "Owner Stage 1 route not found", code: "not_found" }, 404, origin);
}
