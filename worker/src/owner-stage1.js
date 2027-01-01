import { buildUpiIntent } from "./providers/upi-intent.js";
import { verifyNativeOwnerAccess, sha256Hex } from "./native-owner-auth.js";

const DEFAULT_UPI_ID = "kr69@ptyes";
const DEFAULT_PAYEE_NAME = "prasanta kr das";
const DEFAULT_OWNER_EMAIL = "prasantakrdas690@gmail.com";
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
  // Never accept x-api-key or pn_live_ keys as owner principal.
  const session = await verifyNativeOwnerAccess(request, env);
  if (!session) {
    // Distinguish an explicit non-owner API key / bearer from completely missing auth
    if (request.headers.get("x-api-key")) {
      return { ok: false, response: json({ error: "Owner session required; API keys cannot access owner endpoints", code: "owner_only" }, 403, origin) };
    }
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

async function getOrDefaultsProfile(env) {
  const row = await env.DB.prepare("SELECT * FROM owner_profile WHERE id='owner' LIMIT 1").first().catch(() => null);
  if (!row) {
    return {
      configured: false,
      owner_email: String(env.OWNER_ALLOWLIST_EMAIL || env.ADMIN_EMAIL || DEFAULT_OWNER_EMAIL).split(",")[0].trim().toLowerCase(),
      upi_id: DEFAULT_UPI_ID,
      payee_name: DEFAULT_PAYEE_NAME,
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

async function expireStaleOrders(env, merchantId) {
  await env.DB.prepare(
    "UPDATE owner_orders SET status='expired', updated_at=datetime('now') WHERE merchant_id=? AND status='pending' AND datetime(expires_at)<=datetime('now')"
  ).bind(merchantId).run().catch(() => {});
}

async function createTrackedOwnerOrder(env, profile, { amountMinor, note = null, customerRef = null, expiryMinutes = 30 }) {
  if (!profile.collection_enabled) {
    return { ok: false, status: 409, body: { error: "Confirm your UPI setup before creating collection orders", code: "collection_not_confirmed" } };
  }
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 100 || amountMinor > profile.max_order_minor) {
    return { ok: false, status: 400, body: { error: "Amount must be integer paise between 100 and " + profile.max_order_minor, code: "invalid_amount" } };
  }
  const ttl = Math.max(5, Math.min(1440, Number.isFinite(Number(expiryMinutes)) ? Math.trunc(Number(expiryMinutes)) : 30));
  const merchantId = profile.merchant_id || OWNER_MERCHANT_ID;
  await expireStaleOrders(env, merchantId);

  const openCountRow = await env.DB.prepare(
    "SELECT COUNT(*) AS cnt FROM owner_orders WHERE merchant_id=? AND status IN ('pending','observed_paid')"
  ).bind(merchantId).first();
  if (Number(openCountRow?.cnt || 0) >= profile.max_open_orders) {
    return { ok: false, status: 429, body: { error: "Too many open orders", code: "too_many_open_orders" } };
  }

  const ref = orderReference();
  let intent;
  try {
    intent = buildUpiIntent({
      upiId: profile.upi_id,
      payeeName: profile.payee_name,
      amountMinor,
      currency: "INR",
      transactionId: ref,
      note: note || undefined
    });
  } catch (err) {
    return { ok: false, status: 400, body: { error: err.message || "Invalid UPI parameters", code: "invalid_upi_params" } };
  }

  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO owner_orders
       (id,merchant_id,reference,base_amount_minor,offset_paise,payable_amount_minor,currency,note,customer_ref,status,bank_verified,expires_at)
     VALUES (?,?,?, ?,0,?, 'INR',?,?,'pending',0,datetime('now','+' || ? || ' minutes'))`
  ).bind(id, merchantId, ref, amountMinor, amountMinor, text(note, 200) || null, text(customerRef, 120) || null, ttl).run();

  const row = await env.DB.prepare("SELECT * FROM owner_orders WHERE id=?").bind(id).first();
  return {
    ok: true,
    status: 201,
    body: {
      order: {
        id: row.id,
        reference: row.reference,
        base_amount_minor: Number(row.base_amount_minor),
        offset_paise: 0,
        payable_amount_minor: Number(row.payable_amount_minor),
        currency: "INR",
        note: row.note,
        status: row.status,
        upi_id: profile.upi_id,
        payee_name: profile.payee_name,
        upi_intent: intent,
        qr_payload: intent,
        bank_verified: false,
        expires_at: row.expires_at,
        created_at: row.created_at
      },
      bank_verified: false
    }
  };
}

function renderStage1LinkPage(origin, token, link, profile) {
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
  body{margin:0;min-height:100vh;background:linear-gradient(135deg,#04101E 0%,#0A2A44 100%);color:#fff;font-family:system-ui,-apple-system,sans-serif;display:flex;align-items:center;justify-content:center;padding:20px;box-sizing:border-box}
  .card{width:100%;max-width:420px;background:#071A2E;border:1px solid rgba(0,207,255,.22);border-radius:24px;padding:24px;box-shadow:0 20px 60px rgba(0,0,0,.45)}
  .logo{display:flex;align-items:center;gap:12px;margin-bottom:20px}
  .logo img{width:48px;height:48px;border-radius:12px;object-fit:cover}
  .muted{color:#B8CCDD;font-size:13px}
  .amount{font-size:36px;font-weight:800;margin:12px 0 4px;font-variant-numeric:tabular-nums}
  .badge{display:inline-block;padding:4px 10px;border-radius:999px;font-size:12px;background:rgba(245,181,68,.15);color:#F5B544;border:1px solid rgba(245,181,68,.35);margin-bottom:16px}
  .btn{width:100%;height:52px;border:0;border-radius:16px;background:linear-gradient(135deg,#00CFFF,#1597E5,#A6E22E);color:#04101E;font-weight:800;font-size:16px;cursor:pointer;margin-top:12px}
  .input{width:100%;box-sizing:border-box;padding:12px 14px;border-radius:14px;border:1px solid rgba(0,207,255,.25);background:#04101E;color:#fff;font-size:15px;margin-top:10px}
  .info{margin-top:16px;padding:12px;border-radius:14px;background:rgba(255,255,255,.05);font-size:13px;color:#B8CCDD}
  .err{color:#FF6B6B;font-size:13px;margin-top:8px}
  .ok{color:#A6E22E;font-size:13px;margin-top:8px}
</style>
</head>
<body>
  <div class="card">
    <div class="logo">
      <img src="/assets/paynex-logo.png" alt="PAYNEX">
      <div>
        <div style="font-weight:800;font-size:18px">PAYNEX</div>
        <div class="muted">Pay • Manage • Grow</div>
      </div>
    </div>
    <div class="muted">${title}</div>
    <div class="amount">${amountText}</div>
    <div class="badge">Bank verified: No • Personal UPI</div>
    <div class="info">
      <div>Payee: <strong>${payee}</strong></div>
      <div>UPI ID: <strong>${upi}</strong></div>
      <div>Note: ${note}</div>
    </div>
    <div id="stage">
      <button class="btn" id="claimBtn">Proceed to Pay ${amountText}</button>
    </div>
    <div id="msg" class="muted" style="margin-top:12px">Money goes directly to the owner's personal UPI. PAYNEX never holds funds.</div>
  </div>
<script>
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
document.getElementById("claimBtn").onclick = async () => {
  const res = await fetch("/api/v1/checkout/" + encodeURIComponent(token) + "/claim", { method: "POST" });
  const data = await res.json();
  if (!res.ok) {
    setMsg(data.error || "Unavailable", "err");
    return;
  }
  publicToken = data.public_token;
  const stage = document.getElementById("stage");
  stage.textContent = "";
  const a = document.createElement("a");
  a.className = "btn";
  a.style.cssText = "display:flex;align-items:center;justify-content:center;text-decoration:none";
  if (typeof data.upi_intent === "string" && data.upi_intent.startsWith("upi://")) a.href = data.upi_intent;
  a.textContent = "Open UPI App";
  const inp = document.createElement("input");
  inp.className = "input";
  inp.id = "utrInput";
  inp.placeholder = "Enter 12-digit UTR after paying";
  inp.maxLength = 30;
  const btn = document.createElement("button");
  btn.className = "btn";
  btn.style.cssText = "background:#071A2E;color:#00CFFF;border:1px solid #00CFFF";
  btn.textContent = "Submit UTR Claim";
  btn.onclick = async () => {
    const utr = inp.value.trim();
    const r = await fetch("/api/v1/checkout/orders/" + encodeURIComponent(publicToken) + "/utr-claim", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ utr })
    });
    const d = await r.json();
    if (r.ok) setMsg("UTR recorded. Pending owner confirmation (Bank verified: No).", "ok");
    else setMsg(d.error || "Failed", "err");
  };
  stage.append(a, inp, btn);
};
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
    if (!link || !Number(link.enabled) || Number(link.uses) >= Number(link.max_uses) || (link.expires_at && Date.parse(link.expires_at) <= Date.now())) {
      return new Response("<html><body style='background:#04101E;color:#fff;font-family:sans-serif;padding:40px'><h2>Payment link unavailable or expired</h2></body></html>", {
        status: 410,
        headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }
      });
    }
    const profile = await getOrDefaultsProfile(env);
    return new Response(renderStage1LinkPage(origin, token, link, profile), {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }
    });
  }

  // ---- Public Checkout API (/api/v1/checkout/...) ----
  if (path.startsWith("/api/v1/checkout/")) {
    const getLink = path.match(/^\/api\/v1\/checkout\/([A-Za-z0-9_-]{12,80})$/);
    if (getLink && request.method === "GET") {
      const link = await env.DB.prepare("SELECT * FROM owner_payment_links WHERE token=? LIMIT 1").bind(getLink[1]).first();
      if (!link) return json({ available: false, reason: "not_found", bank_verified: false }, 404, origin);
      if (!Number(link.enabled)) return json({ available: false, reason: "link_disabled", bank_verified: false }, 410, origin);
      if (link.expires_at && Date.parse(link.expires_at) <= Date.now()) return json({ available: false, reason: "link_expired", bank_verified: false }, 410, origin);
      if (Number(link.uses) >= Number(link.max_uses)) return json({ available: false, reason: "link_exhausted", bank_verified: false }, 410, origin);
      const profile = await getOrDefaultsProfile(env);
      return json({
        available: true,
        label: link.label || null,
        note: link.note || null,
        amount_minor: Number(link.amount_minor),
        currency: "INR",
        payee_name: profile.payee_name,
        upi_id: profile.upi_id,
        uses_remaining: Math.max(0, Number(link.max_uses) - Number(link.uses)),
        expires_at: link.expires_at || null,
        bank_verified: false
      }, 200, origin);
    }

    const claimLink = path.match(/^\/api\/v1\/checkout\/([A-Za-z0-9_-]{12,80})\/claim$/);
    if (claimLink && request.method === "POST") {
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

      const profile = await getOrDefaultsProfile(env);
      const created = await createTrackedOwnerOrder(env, profile, {
        amountMinor: Number(link.amount_minor),
        note: link.note || link.label || null
      });
      if (!created.ok) {
        await env.DB.prepare("UPDATE owner_payment_links SET uses=max(uses-1,0), updated_at=datetime('now') WHERE id=?").bind(link.id).run();
        return json(created.body, created.status, origin);
      }
      const publicToken = newToken(18);
      await env.DB.prepare(
        "INSERT INTO owner_public_orders (public_token,order_id,merchant_id,payment_link_id) VALUES (?,?,?,?)"
      ).bind(publicToken, created.body.order.id, profile.merchant_id, link.id).run();

      return json({
        public_token: publicToken,
        order_id: created.body.order.id,
        reference: created.body.order.reference,
        payable_amount_minor: created.body.order.payable_amount_minor,
        currency: "INR",
        upi_intent: created.body.order.upi_intent,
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
      const order = await env.DB.prepare("SELECT id,reference,payable_amount_minor,currency,status,expires_at,observed_at,confirmed_at,rejected_at,bank_verified FROM owner_orders WHERE id=?").bind(mapping.order_id).first();
      if (!order) return json({ error: "Order not found", code: "not_found" }, 404, origin);
      return json({
        order_id: order.id,
        reference: order.reference,
        payable_amount_minor: Number(order.payable_amount_minor),
        currency: order.currency,
        status: order.status,
        expires_at: order.expires_at,
        observed_at: order.observed_at || null,
        confirmed_at: order.confirmed_at || null,
        rejected_at: order.rejected_at || null,
        bank_verified: false
      }, 200, origin);
    }

    const utrRoute = path.match(/^\/api\/v1\/checkout\/orders\/([A-Za-z0-9_-]{12,80})\/utr-claim$/);
    if (utrRoute && request.method === "POST") {
      const mapping = await env.DB.prepare("SELECT order_id,merchant_id FROM owner_public_orders WHERE public_token=?").bind(utrRoute[1]).first();
      if (!mapping) return json({ error: "Order not found", code: "not_found" }, 404, origin);
      const body = await request.json().catch(() => ({}));
      const utr = text(body?.utr, 30);
      if (!UTR_RE.test(utr)) return json({ error: "Valid UTR reference is required", code: "invalid_utr" }, 400, origin);
      const utrHash = await sha256Hex(utr.toUpperCase());

      // W3: Check duplicate UTR across confirmed orders & observations
      const dupOrder = await env.DB.prepare(
        "SELECT id FROM owner_orders WHERE merchant_id=? AND utr_hash=? AND id<>? AND status='confirmed' LIMIT 1"
      ).bind(mapping.merchant_id, utrHash, mapping.order_id).first();
      const dupObs = await env.DB.prepare(
        "SELECT id FROM localproof_observations WHERE merchant_id=? AND utr_hash=? LIMIT 1"
      ).bind(mapping.merchant_id, utrHash).first().catch(() => null);
      if (dupOrder || dupObs) {
        await env.DB.prepare(
          "INSERT INTO owner_utr_reviews (id,merchant_id,order_id,utr_hash,reason,detail_json) VALUES (?,?,?,?,'duplicate_utr',?)"
        ).bind(crypto.randomUUID(), mapping.merchant_id, mapping.order_id, utrHash, JSON.stringify({ source: "utr_claim", utr_masked: maskUtr(utr) })).run();
        return json({ error: "This UTR has already been used", code: "duplicate_utr" }, 409, origin);
      }

      await env.DB.prepare(
        "UPDATE owner_orders SET utr_hash=?, utr_masked=?, updated_at=datetime('now') WHERE id=? AND status IN ('pending','observed_paid')"
      ).bind(utrHash, maskUtr(utr), mapping.order_id).run();
      return json({
        recorded: true,
        status: "pending",
        utr_masked: maskUtr(utr),
        bank_verified: false,
        note: "UTR recorded. Payment remains pending until confirmed by owner."
      }, 200, origin);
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
    return json(await getOrDefaultsProfile(env), 200, origin);
  }
  if (path === "/api/v1/owner/profile" && request.method === "PATCH") {
    const body = await request.json().catch(() => ({}));
    const current = await getOrDefaultsProfile(env);
    const upiId = body.upi_id !== undefined ? text(body.upi_id, 128) : current.upi_id;
    const payeeName = body.payee_name !== undefined ? text(body.payee_name, 100) : current.payee_name;
    if (!UPI_RE.test(upiId)) return json({ error: "Invalid UPI ID", code: "invalid_upi_id" }, 400, origin);
    if (!payeeName) return json({ error: "Payee name is required", code: "invalid_payee_name" }, 400, origin);
    const enabled = body.collection_enabled !== undefined ? Boolean(body.collection_enabled) : current.collection_enabled;
    const confirmedAt = enabled ? (current.confirmed_at || new Date().toISOString()) : current.confirmed_at;
    await env.DB.prepare(
      `INSERT INTO owner_profile (id,merchant_id,owner_email,upi_id,payee_name,collection_enabled,confirmed_at,daily_cap_minor,monthly_cap_minor,max_order_minor,max_open_orders,bank_verified)
       VALUES ('owner',?,?,?,?,?,?,?,?,?,?,0)
       ON CONFLICT(id) DO UPDATE SET
         upi_id=excluded.upi_id,
         payee_name=excluded.payee_name,
         collection_enabled=excluded.collection_enabled,
         confirmed_at=COALESCE(owner_profile.confirmed_at, excluded.confirmed_at),
         updated_at=datetime('now')`
    ).bind(
      OWNER_MERCHANT_ID, session.email, upiId, payeeName, enabled ? 1 : 0, confirmedAt,
      current.daily_cap_minor, current.monthly_cap_minor, current.max_order_minor, current.max_open_orders
    ).run();
    return json(await getOrDefaultsProfile(env), 200, origin);
  }

  const profile = await getOrDefaultsProfile(env);
  const merchantId = profile.merchant_id || OWNER_MERCHANT_ID;

  // Orders create / list / get / cancel / confirm / reject
  if (path === "/api/v1/owner/orders" && request.method === "POST") {
    const idem = requireIdempotencyKey(request, json, origin);
    if (!idem.ok) return idem.response;
    const keyHash = await sha256Hex(idem.key);
    const existing = await env.DB.prepare(
      "SELECT response_json FROM owner_idempotency_keys WHERE scope='owner_order_create' AND key_hash=? LIMIT 1"
    ).bind(keyHash).first();
    if (existing) {
      return json({ ...JSON.parse(existing.response_json), idempotent_replay: true }, 200, origin);
    }

    const body = await request.json().catch(() => ({}));
    const amountMinor = Number(body.amount_minor);
    const created = await createTrackedOwnerOrder(env, profile, {
      amountMinor,
      note: body.note,
      customerRef: body.customer_ref,
      expiryMinutes: body.expiry_minutes
    });
    if (!created.ok) return json(created.body, created.status, origin);
    await env.DB.prepare(
      "INSERT OR IGNORE INTO owner_idempotency_keys (scope,key_hash,resource_id,response_json) VALUES ('owner_order_create',?,?,?)"
    ).bind(keyHash, created.body.order.id, JSON.stringify(created.body)).run();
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
      if (order.status === "pending") {
        try {
          upiIntent = buildUpiIntent({
            upiId: profile.upi_id,
            payeeName: profile.payee_name,
            amountMinor: Number(order.payable_amount_minor),
            currency: "INR",
            transactionId: order.reference,
            note: order.note || undefined
          });
        } catch { upiIntent = null; }
      }
      return json({ order: { ...order, upi_intent: upiIntent, bank_verified: false }, bank_verified: false }, 200, origin);
    }

    if (action === "cancel" && request.method === "POST") {
      if (order.status !== "pending") return json({ error: "Only pending orders can be cancelled", code: "invalid_state" }, 409, origin);
      await env.DB.prepare("UPDATE owner_orders SET status='cancelled', updated_at=datetime('now') WHERE id=? AND status='pending'").bind(orderId).run();
      return json({ ok: true, status: "cancelled", bank_verified: false }, 200, origin);
    }

    if (action === "reject" && request.method === "POST") {
      if (!["pending", "observed_paid"].includes(order.status)) {
        return json({ error: "Order cannot be rejected in status " + order.status, code: "invalid_state" }, 409, origin);
      }
      const body = await request.json().catch(() => ({}));
      const reason = text(body.reason || "Rejected by owner", 200);
      await env.DB.prepare(
        "UPDATE owner_orders SET status='rejected', rejected_at=datetime('now'), rejection_reason=?, updated_at=datetime('now') WHERE id=?"
      ).bind(reason, orderId).run();
      return json({ ok: true, status: "rejected", rejection_reason: reason, bank_verified: false }, 200, origin);
    }

    if (action === "confirm" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      if (body.attestation !== true) {
        return json({ error: "Explicit owner attestation checkbox is required", code: "attestation_required" }, 400, origin);
      }
      if (order.status === "confirmed") {
        return json({ ok: true, status: "confirmed", already_confirmed: true, bank_verified: false }, 200, origin);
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
        await env.DB.batch([
          env.DB.prepare(
            `UPDATE owner_orders
                SET status='confirmed', utr_hash=?, utr_masked=?, confirmed_at=datetime('now'), confirmed_by=?, updated_at=datetime('now')
              WHERE id=? AND status IN ('pending','observed_paid')`
          ).bind(utrHash, utrMasked, session.email, orderId),
          env.DB.prepare(
            `INSERT OR IGNORE INTO ledger_entries
               (id,merchant_id,order_id,entry_type,direction,amount_minor,currency,utr_hash,attested_by,bank_verified,note)
             VALUES (?,?,?,'owner_collection','credit',?,'INR',?,?,0,?)`
          ).bind(crypto.randomUUID(), merchantId, orderId, Number(order.payable_amount_minor), utrHash, session.email, order.note || order.reference)
        ]);
      } catch {
        return json({ error: "Duplicate UTR conflict", code: "duplicate_utr" }, 409, origin);
      }
      return json({
        ok: true,
        status: "confirmed",
        confirmed_by: session.email,
        label: "Confirmed by owner",
        bank_verified: false
      }, 200, origin);
    }
  }

  // Payment links
  if (path === "/api/v1/owner/payment-links" && request.method === "POST") {
    const idem = requireIdempotencyKey(request, json, origin);
    if (!idem.ok) return idem.response;
    const keyHash = await sha256Hex(idem.key);
    const existing = await env.DB.prepare(
      "SELECT response_json FROM owner_idempotency_keys WHERE scope='owner_link_create' AND key_hash=? LIMIT 1"
    ).bind(keyHash).first();
    if (existing) {
      return json({ ...JSON.parse(existing.response_json), idempotent_replay: true }, 200, origin);
    }

    const body = await request.json().catch(() => ({}));
    const amountMinor = Number(body.amount_minor);
    if (!Number.isSafeInteger(amountMinor) || amountMinor < 100 || amountMinor > profile.max_order_minor) {
      return json({ error: "Invalid link amount", code: "invalid_amount" }, 400, origin);
    }
    const id = crypto.randomUUID();
    const token = newToken(18);
    const maxUses = Math.max(1, Math.min(1000, Number(body.max_uses || 1)));
    const expiresAt = body.expiry_minutes
      ? new Date(Date.now() + Math.max(5, Math.min(43200, Number(body.expiry_minutes))) * 60000).toISOString()
      : null;

    await env.DB.prepare(
      `INSERT INTO owner_payment_links (id,merchant_id,token,label,amount_minor,currency,note,enabled,max_uses,uses,expires_at)
       VALUES (?,?,?,?,?,'INR',?,1,?,0,?)`
    ).bind(id, merchantId, token, text(body.label, 120) || null, amountMinor, text(body.note, 200) || null, maxUses, expiresAt).run();

    const payload = {
      payment_link: {
        id,
        token,
        url: "/pay/" + token,
        amount_minor: amountMinor,
        currency: "INR",
        label: text(body.label, 120) || null,
        note: text(body.note, 200) || null,
        enabled: true,
        max_uses: maxUses,
        uses: 0,
        expires_at: expiresAt
      },
      bank_verified: false
    };
    await env.DB.prepare(
      "INSERT OR IGNORE INTO owner_idempotency_keys (scope,key_hash,resource_id,response_json) VALUES ('owner_link_create',?,?,?)"
    ).bind(keyHash, id, JSON.stringify(payload)).run();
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

  // Dashboard stats & timeseries
  if (path === "/api/v1/owner/dashboard/stats" && request.method === "GET") {
    await expireStaleOrders(env, merchantId);
    const todayRow = await env.DB.prepare(
      "SELECT COALESCE(SUM(payable_amount_minor),0) AS minor, COUNT(*) AS cnt FROM owner_orders WHERE merchant_id=? AND status='confirmed' AND date(confirmed_at)=date('now')"
    ).bind(merchantId).first();
    const monthRow = await env.DB.prepare(
      "SELECT COALESCE(SUM(payable_amount_minor),0) AS minor, COUNT(*) AS cnt FROM owner_orders WHERE merchant_id=? AND status='confirmed' AND strftime('%Y-%m',confirmed_at)=strftime('%Y-%m','now')"
    ).bind(merchantId).first();
    const pendingRow = await env.DB.prepare(
      "SELECT COALESCE(SUM(payable_amount_minor),0) AS minor, COUNT(*) AS cnt FROM owner_orders WHERE merchant_id=? AND status='pending'"
    ).bind(merchantId).first();
    const observedRow = await env.DB.prepare(
      "SELECT COALESCE(SUM(payable_amount_minor),0) AS minor, COUNT(*) AS cnt FROM owner_orders WHERE merchant_id=? AND status='observed_paid'"
    ).bind(merchantId).first();
    const recent = await env.DB.prepare(
      "SELECT id,reference,payable_amount_minor,status,note,created_at,confirmed_at FROM owner_orders WHERE merchant_id=? ORDER BY created_at DESC LIMIT 8"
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
      recent_orders: recent.results || [],
      computed_at: new Date().toISOString(),
      bank_verified: false,
      ledger_note: "Internal ledger - not your bank balance"
    }, 200, origin);
  }

  if (path === "/api/v1/owner/dashboard/timeseries" && request.method === "GET") {
    const days = Math.max(7, Math.min(30, Number(url.searchParams.get("days") || 7)));
    const rows = await env.DB.prepare(
      `SELECT date(confirmed_at) AS day, COALESCE(SUM(payable_amount_minor),0) AS total_minor, COUNT(*) AS count
         FROM owner_orders
        WHERE merchant_id=? AND status='confirmed' AND datetime(confirmed_at) >= datetime('now','-' || ? || ' days')
        GROUP BY date(confirmed_at)
        ORDER BY day ASC`
    ).bind(merchantId, days).all();
    return json({ days, points: rows.results || [], bank_verified: false }, 200, origin);
  }

  // Ledger list & summary
  if (path === "/api/v1/owner/ledger" && request.method === "GET") {
    const limit = Math.max(1, Math.min(100, Number(url.searchParams.get("limit") || 50)));
    const rows = await env.DB.prepare(
      "SELECT * FROM ledger_entries WHERE merchant_id=? ORDER BY created_at DESC LIMIT ?"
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
         FROM ledger_entries WHERE merchant_id=?`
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
