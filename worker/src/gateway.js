/**
 * PAYNEX gateway — owner-only personal UPI collection for the owner's own apps.
 *
 * Honesty invariants (never relax):
 *  - Orders move pending -> observed_paid -> confirmed. "confirmed" means
 *    either auto-confirmed by a trusted notification match or attested
 *    by the owner; confirmation_label says which.
 *  - bank_verified is ALWAYS false. There is no bank/provider verification.
 *  - Publishable keys (pk_*) can never create orders, read orders, confirm
 *    anything, or set amounts. Amounts are set server-side by secret keys.
 *  - A checkout UTR/screenshot submission auto-confirms ONLY through
 *    the screenshot/UTR verification path (exact amount + unique
 *    12-digit UTR + payee, toggle ON; label "Auto-confirmed •
 *    Screenshot/UTR matched", bank_verified=false). Everything else
 *    is observed review. Merchant Intent Mode orders collect to the
 *    owner's verified merchant VPA with merchant intent parameters.
 *  - Test-mode orders never touch the ledger, caps, dashboard, or webhooks,
 *    and their QR encodes plain text, not a payable UPI intent.
 *
 * Signing model (documented decision):
 *  - Webhook deliveries: X-Paynex-Signature: t=<unix>,v1=<hex> where
 *    v1 = HMAC-SHA256(key = whsec_ webhook secret, msg = t + "." + raw_body).
 *  - Return/cancel redirect params (order_id,status,timestamp,signature):
 *    signature = HMAC-SHA256(key = whsec_ webhook secret of the app+mode
 *    enabled endpoint, msg = order_id + "." + status + "." + timestamp).
 *    A dedicated per-app secret is used because an app may hold several
 *    secret keys and the public checkout has no secret-key context. If the
 *    app+mode has no enabled webhook endpoint, no signature param is added.
 *  - POST /api/v1/gateway/verify-signature (secret-key authenticated)
 *    recomputes BOTH forms and accepts either: (a) HMAC keyed by
 *    sha256(full secret key) hex — the server stores exactly that hash, so
 *    it can verify without holding the key; the merchant computes
 *    sha256(sk_...) hex themselves as the HMAC key; and (b) HMAC keyed by
 *    the app+mode webhook secret (the redirect form). If neither matches
 *    and no enabled webhook endpoint exists, it returns
 *    {valid:false, reason:"no_signing_secret"}.
 *
 * Secrets are never logged and never stored in plaintext: API keys are
 * stored as sha256(full key) only; webhook secrets are AES-GCM encrypted
 * under env.WEBHOOK_ENCRYPTION_KEY (same iv||ciphertext base64 packing as
 * index.js encryptSecret, reimplemented here to avoid importing index.js).
 */
import { verifyNativeOwnerAccess, sha256Hex } from "./native-owner-auth.js";
import { buildUpiIntent, buildIntentForOrder, simplifyUpiIntent, upiOpenVariantsFromIntent } from "./providers/upi-intent.js";
import { CHECKOUT_SUCCESS_CSS, CHECKOUT_SUCCESS_JS, CHECKOUT_INTENT_NOTICE, MERCHANT_INTENT_NOTICE, checkoutSuccessHtml, checkoutPrimaryHtml, checkoutFallbackHtml, checkoutVerifyHtml } from "./checkout-ui.js";
import { getOwnerSettings, allocatePaiseOffset, isCustomerBlocked, attemptAutoLinkUnmatched, submitPaymentVerification, storeScreenshotProof, getIntentTestMatrix } from "./owner-master.js";

const OWNER_MERCHANT_ID = "owner-singleton";
const UTR_RE = /^[A-Za-z0-9]{8,30}$/;
const RECEIPT_RE = /^[A-Za-z0-9._-]{1,80}$/;
const KEY_RE = /^(pk|sk)_(test|live)_([0-9a-f]{16})_([A-Za-z0-9_-]{43})$/;
const WEBHOOK_BACKOFF_SECONDS = [60, 300, 1800, 7200, 21600, 86400];
const SIGNATURE_WINDOW_SECONDS = 300;

// ---------------------------------------------------------------- helpers

function text(value, max = 200) {
  return String(value ?? "").trim().slice(0, max);
}

function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function b64url(bytes) {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function randomB64url(byteCount) {
  const arr = new Uint8Array(byteCount);
  crypto.getRandomValues(arr);
  return b64url(arr);
}

function randomHex(byteCount) {
  const arr = new Uint8Array(byteCount);
  crypto.getRandomValues(arr);
  return [...arr].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function orderReference() {
  return "PNX" + crypto.randomUUID().replace(/-/g, "").slice(0, 18).toUpperCase();
}

function maskUtr(utr) {
  const clean = text(utr, 30);
  if (clean.length <= 4) return "****";
  return "*".repeat(clean.length - 4) + clean.slice(-4);
}

function amountText(amountMinor) {
  return (Number(amountMinor) / 100).toFixed(2);
}

// DB timestamps are either ISO strings or SQLite "YYYY-MM-DD HH:MM:SS" (UTC).
function parseDbTime(value) {
  if (!value) return NaN;
  const s = String(value);
  return Date.parse(s.includes("T") ? s : s.replace(" ", "T") + "Z");
}

async function hmacSha256Hex(keyString, message) {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(keyString), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message)));
  return [...sig].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqualHex(a, b) {
  const left = String(a || "").toLowerCase();
  const right = String(b || "").toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(left) || !/^[a-f0-9]{64}$/.test(right)) return false;
  let diff = 0;
  for (let i = 0; i < 64; i++) diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return diff === 0;
}

// AES-GCM secret encryption, byte-compatible with index.js encryptSecret.
async function encryptSecret(value, masterKey) {
  if (!masterKey) throw new Error("WEBHOOK_ENCRYPTION_KEY is not configured");
  const raw = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(masterKey));
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(value))
  );
  const packed = new Uint8Array(iv.length + encrypted.length);
  packed.set(iv);
  packed.set(encrypted, iv.length);
  return btoa(String.fromCharCode(...packed));
}

async function decryptSecret(value, masterKey) {
  if (!masterKey) throw new Error("WEBHOOK_ENCRYPTION_KEY is not configured");
  const raw = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(masterKey));
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
  const packed = Uint8Array.from(atob(value), (ch) => ch.charCodeAt(0));
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: packed.slice(0, 12) }, key, packed.slice(12)
  );
  return new TextDecoder().decode(plain);
}

/**
 * Server-generated QR SVG (white background, black modules, quiet zone).
 * Dynamic import so importing this module never fails before `npm install`
 * has fetched the qrcode dependency; callers degrade to intent/copy only.
 */
export async function generateQrSvg(payload) {
  const mod = await import("qrcode");
  const QRCode = mod.default || mod;
  return QRCode.toString(String(payload), {
    type: "svg",
    errorCorrectionLevel: "M",
    margin: 2,
    width: 264,
    color: { dark: "#000000", light: "#ffffff" }
  });
}

async function generateQrSvgSafe(payload) {
  try {
    return await generateQrSvg(payload);
  } catch {
    return null;
  }
}

function isGatewaySchemaMissing(err) {
  return /no such (table|column):?\s*(gateway_|app_id|mode|receipt|metadata_json|return_url|cancel_url|checkout_token_hash)/i
    .test(String(err?.message || err || ""));
}

function parseJsonArray(raw) {
  try {
    const parsed = JSON.parse(raw || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function readJsonBody(request, maxBytes = 32768) {
  const raw = await request.text().catch(() => "");
  if (!raw) return {};
  if (raw.length > maxBytes) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------- auth

function presentedKey(request) {
  const xApiKey = String(request.headers.get("x-api-key") || "").trim();
  if (xApiKey) return xApiKey;
  const authz = String(request.headers.get("authorization") || "").trim();
  const match = authz.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : "";
}

function isApiKeyLike(value) {
  return /^(pk|sk|pn)_/i.test(String(value || ""));
}

async function requireOwnerSession(request, env, json, origin) {
  const authz = String(request.headers.get("authorization") || "");
  const bearer = authz.replace(/^Bearer\s+/i, "").trim();
  if (request.headers.get("x-api-key") || isApiKeyLike(bearer)) {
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

/**
 * Authenticate a gateway secret key. Publishable keys are rejected by the
 * caller with route-specific codes before this is consulted for access.
 */
async function authenticateGatewayKey(request, env) {
  const key = presentedKey(request);
  if (!key) return { ok: false, status: 401, code: "missing_api_key", error: "Secret API key required" };
  const match = key.match(KEY_RE);
  if (!match) return { ok: false, status: 401, code: "invalid_api_key", error: "Invalid API key" };
  const [, kindPrefix, mode, keyId] = match;
  const keyHash = await sha256Hex(key);
  const row = await env.DB.prepare(
    `SELECT k.id,k.app_id,k.kind,k.mode,k.key_id,k.key_hash,k.revoked_at,a.name AS app_name,
            a.allowed_origins_json,a.return_urls_json
       FROM gateway_api_keys k JOIN gateway_apps a ON a.id=k.app_id
      WHERE k.key_hash=? LIMIT 1`
  ).bind(keyHash).first();
  if (!row || row.key_id !== keyId || row.mode !== mode ||
      row.kind !== (kindPrefix === "pk" ? "publishable" : "secret")) {
    return { ok: false, status: 401, code: "invalid_api_key", error: "Invalid API key" };
  }
  if (row.revoked_at) {
    return { ok: false, status: 401, code: "api_key_revoked", error: "API key has been revoked" };
  }
  await env.DB.prepare("UPDATE gateway_api_keys SET last_used_at=datetime('now') WHERE id=?")
    .bind(row.id).run().catch(() => {});
  return {
    ok: true,
    keyRowId: row.id,
    keyHash,
    kind: row.kind,
    mode: row.mode,
    app: {
      id: row.app_id,
      name: row.app_name,
      allowed_origins: parseJsonArray(row.allowed_origins_json),
      return_urls: parseJsonArray(row.return_urls_json)
    }
  };
}

// ------------------------------------------------------------- validation

function isLocalhost(hostname) {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

function parseAllowedOrigin(value) {
  try {
    const url = new URL(String(value || "").trim());
    if (url.username || url.password) return null;
    if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocalhost(url.hostname))) return null;
    return url.origin;
  } catch {
    return null;
  }
}

function parseAllowedReturnUrl(value) {
  try {
    const url = new URL(String(value || "").trim());
    if (url.username || url.password || url.hash) return null;
    if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocalhost(url.hostname))) return null;
    return url.origin + url.pathname;
  } catch {
    return null;
  }
}

function validateStringList(value, maxItems, parseOne, field) {
  if (value === undefined || value === null) return { ok: true, values: [] };
  if (!Array.isArray(value) || value.length > maxItems) {
    return { ok: false, error: field + " must be an array of at most " + maxItems + " URLs" };
  }
  const values = [];
  for (const item of value) {
    const parsed = parseOne(item);
    if (!parsed) return { ok: false, error: "Invalid URL in " + field + ": " + text(item, 120) };
    if (!values.includes(parsed)) values.push(parsed);
  }
  return { ok: true, values };
}

/**
 * A return/cancel URL is allowed only when its origin exactly matches an
 * allowlisted return URL origin AND its path is under that entry's path
 * prefix. With no return_urls configured, allowed_origins origins match.
 */
function returnUrlAllowed(app, candidate) {
  let url;
  try {
    url = new URL(String(candidate || "").trim());
  } catch {
    return false;
  }
  if (url.username || url.password || url.hash) return false;
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocalhost(url.hostname))) return false;
  const returnUrls = app.return_urls || [];
  if (returnUrls.length > 0) {
    return returnUrls.some((entry) => {
      try {
        const allowed = new URL(entry);
        if (allowed.origin !== url.origin) return false;
        const prefix = allowed.pathname;
        if (prefix === "/" || prefix === "") return true;
        if (url.pathname === prefix) return true;
        const base = prefix.endsWith("/") ? prefix : prefix + "/";
        return url.pathname.startsWith(base);
      } catch {
        return false;
      }
    });
  }
  return (app.allowed_origins || []).includes(url.origin);
}

function isPrivateOrLocalHost(hostname) {
  const host = String(hostname || "").toLowerCase();
  if (isLocalhost(host) || host.endsWith(".local") || host.endsWith(".internal")) return true;
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 10 || a === 127 || a === 0 || (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168) || (a === 169 && b === 254)) return true;
  }
  if (host.startsWith("[") && (host.includes("::1") || host.startsWith("[fc") || host.startsWith("[fd") || host.startsWith("[fe80"))) return true;
  return false;
}

function parseWebhookUrl(value) {
  try {
    const url = new URL(String(value || "").trim());
    if (url.username || url.password || url.hash) return null;
    if (url.protocol !== "https:") return null;
    if (isPrivateOrLocalHost(url.hostname)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ views

function appView(row) {
  return {
    id: row.id,
    name: row.name,
    allowed_origins: parseJsonArray(row.allowed_origins_json),
    return_urls: parseJsonArray(row.return_urls_json),
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

function keyView(row) {
  return {
    id: row.id,
    app_id: row.app_id,
    kind: row.kind,
    mode: row.mode,
    scopes: parseJsonArray(row.scopes_json),
    prefix: row.prefix,
    last4: row.last4,
    revoked_at: row.revoked_at || null,
    last_used_at: row.last_used_at || null,
    created_at: row.created_at
  };
}

function orderView(row) {
  let metadata = null;
  if (row.metadata_json) {
    try { metadata = JSON.parse(row.metadata_json); } catch { metadata = null; }
  }
  return {
    id: row.id,
    reference: row.reference,
    amount_minor: Number(row.payable_amount_minor),
    currency: row.currency || "INR",
    status: row.status,
    mode: row.mode || "live",
    receipt: row.receipt || null,
    customer_ref: row.customer_ref || null,
    note: row.note || null,
    metadata,
    expires_at: row.expires_at,
    created_at: row.created_at,
    confirmed_at: row.confirmed_at || null,
    confirmation_label: row.confirmation_label || null,
    base_amount_minor: Number(row.base_amount_minor),
    offset_paise: Number(row.offset_paise || 0),
    bank_verified: false
  };
}

async function getOwnerProfile(env) {
  const row = await env.DB.prepare("SELECT * FROM owner_profile WHERE id='owner' LIMIT 1").first().catch(() => null);
  if (!row) {
    return {
      configured: false, upi_id: "", payee_name: "", collection_enabled: false,
      daily_cap_minor: 200000, monthly_cap_minor: 2000000,
      max_order_minor: 200000, max_open_orders: 20, merchant_id: OWNER_MERCHANT_ID
    };
  }
  return {
    configured: true,
    upi_id: row.upi_id,
    payee_name: row.payee_name,
    collection_enabled: Boolean(row.collection_enabled),
    daily_cap_minor: Number(row.daily_cap_minor),
    monthly_cap_minor: Number(row.monthly_cap_minor),
    max_order_minor: Number(row.max_order_minor),
    max_open_orders: Number(row.max_open_orders),
    merchant_id: row.merchant_id || OWNER_MERCHANT_ID
  };
}

async function expireStaleOrders(env, merchantId) {
  await env.DB.prepare(
    "UPDATE owner_orders SET status='expired', updated_at=datetime('now') WHERE merchant_id=? AND status='pending' AND datetime(expires_at)<=datetime('now')"
  ).bind(merchantId).run().catch(() => {});
}

// ------------------------------------------------- owner: apps/keys/hooks

async function createApiKey(env, appId, kind, mode) {
  const keyId = randomHex(8); // 16 hex chars, embedded in the key
  const secretPart = randomB64url(32); // 43 b64url chars
  const fullKey = (kind === "publishable" ? "pk" : "sk") + "_" + mode + "_" + keyId + "_" + secretPart;
  const id = crypto.randomUUID();
  const prefix = (kind === "publishable" ? "pk" : "sk") + "_" + mode + "_" + keyId.slice(0, 8);
  const scopes = kind === "publishable"
    ? []
    : ["orders:create", "orders:read", "orders:cancel", "verify"];
  await env.DB.prepare(
    `INSERT INTO gateway_api_keys (id,app_id,kind,mode,scopes_json,key_id,key_hash,prefix,last4)
     VALUES (?,?,?,?,?,?,?,?,?)`
  ).bind(id, appId, kind, mode, JSON.stringify(scopes), keyId, await sha256Hex(fullKey), prefix, fullKey.slice(-4)).run();
  const row = await env.DB.prepare("SELECT * FROM gateway_api_keys WHERE id=?").bind(id).first();
  return { fullKey, row };
}

function newWebhookSecret() {
  return "whsec_" + randomB64url(32);
}

async function getWebhookEndpoint(env, appId, mode) {
  return env.DB.prepare(
    "SELECT * FROM gateway_webhook_endpoints WHERE app_id=? AND mode=? LIMIT 1"
  ).bind(appId, mode).first();
}

function webhookView(row) {
  if (!row) return null;
  return {
    id: row.id,
    app_id: row.app_id,
    mode: row.mode,
    url: row.url,
    events: parseJsonArray(row.events_json),
    enabled: Boolean(row.enabled),
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

async function handleOwnerGatewayRequest(request, env, origin, json, path, url) {
  const auth = await requireOwnerSession(request, env, json, origin);
  if (!auth.ok) return auth.response;

  // POST/GET /api/v1/owner/gateway/apps
  if (path === "/api/v1/owner/gateway/apps" && request.method === "POST") {
    const body = await readJsonBody(request);
    if (!body) return json({ error: "Invalid JSON body", code: "invalid_body" }, 400, origin);
    const name = text(body.name, 80);
    if (!name) return json({ error: "App name is required", code: "invalid_name" }, 400, origin);
    const origins = validateStringList(body.allowed_origins, 10, parseAllowedOrigin, "allowed_origins");
    if (!origins.ok) return json({ error: origins.error, code: "invalid_allowed_origins" }, 400, origin);
    const returnUrls = validateStringList(body.return_urls, 10, parseAllowedReturnUrl, "return_urls");
    if (!returnUrls.ok) return json({ error: returnUrls.error, code: "invalid_return_urls" }, 400, origin);
    const id = crypto.randomUUID();
    await env.DB.prepare(
      "INSERT INTO gateway_apps (id,name,allowed_origins_json,return_urls_json) VALUES (?,?,?,?)"
    ).bind(id, name, JSON.stringify(origins.values), JSON.stringify(returnUrls.values)).run();
    const row = await env.DB.prepare("SELECT * FROM gateway_apps WHERE id=?").bind(id).first();
    return json({ app: appView(row), bank_verified: false }, 201, origin);
  }
  if (path === "/api/v1/owner/gateway/apps" && request.method === "GET") {
    const rows = await env.DB.prepare("SELECT * FROM gateway_apps ORDER BY created_at DESC LIMIT 100").all();
    return json({ apps: (rows.results || []).map(appView), bank_verified: false }, 200, origin);
  }

  // POST /api/v1/owner/gateway/webhooks/retry-due
  if (path === "/api/v1/owner/gateway/webhooks/retry-due" && request.method === "POST") {
    const result = await retryDueWebhooks(env);
    return json({ ok: true, ...result, bank_verified: false }, 200, origin);
  }

  const appMatch = path.match(/^\/api\/v1\/owner\/gateway\/apps\/([A-Za-z0-9-]{8,64})(?:\/(keys|webhook)(?:\/(rotate))?)?$/);
  if (appMatch) {
    const appId = appMatch[1];
    const section = appMatch[2] || "";
    const subAction = appMatch[3] || "";
    const app = await env.DB.prepare("SELECT * FROM gateway_apps WHERE id=? LIMIT 1").bind(appId).first();
    if (!app) return json({ error: "Gateway app not found", code: "not_found" }, 404, origin);

    if (!section && request.method === "GET") {
      return json({ app: appView(app), bank_verified: false }, 200, origin);
    }

    if (section === "keys" && !subAction && request.method === "POST") {
      const body = await readJsonBody(request);
      if (!body) return json({ error: "Invalid JSON body", code: "invalid_body" }, 400, origin);
      const kind = text(body.kind, 20);
      const mode = text(body.mode, 10);
      if (!["publishable", "secret"].includes(kind)) {
        return json({ error: "kind must be publishable or secret", code: "invalid_kind" }, 400, origin);
      }
      if (!["test", "live"].includes(mode)) {
        return json({ error: "mode must be test or live", code: "invalid_mode" }, 400, origin);
      }
      const { fullKey, row } = await createApiKey(env, appId, kind, mode);
      return json({
        api_key: fullKey,
        shown_once: true,
        key: {
          id: row.id, kind: row.kind, mode: row.mode,
          prefix: row.prefix, last4: row.last4, created_at: row.created_at
        },
        bank_verified: false
      }, 201, origin);
    }

    if (section === "keys" && !subAction && request.method === "GET") {
      const rows = await env.DB.prepare(
        "SELECT id,app_id,kind,mode,scopes_json,prefix,last4,revoked_at,last_used_at,created_at FROM gateway_api_keys WHERE app_id=? ORDER BY created_at DESC LIMIT 100"
      ).bind(appId).all();
      return json({ keys: (rows.results || []).map(keyView), bank_verified: false }, 200, origin);
    }

    if (section === "webhook" && !subAction && request.method === "GET") {
      const mode = text(url.searchParams.get("mode") || "live", 10);
      if (!["test", "live"].includes(mode)) {
        return json({ error: "mode must be test or live", code: "invalid_mode" }, 400, origin);
      }
      const endpoint = await getWebhookEndpoint(env, appId, mode);
      return json({ webhook: webhookView(endpoint), bank_verified: false }, 200, origin);
    }

    if (section === "webhook" && !subAction && request.method === "PUT") {
      const body = await readJsonBody(request);
      if (!body) return json({ error: "Invalid JSON body", code: "invalid_body" }, 400, origin);
      const mode = text(body.mode || "live", 10);
      if (!["test", "live"].includes(mode)) {
        return json({ error: "mode must be test or live", code: "invalid_mode" }, 400, origin);
      }
      const webhookUrl = parseWebhookUrl(body.url);
      if (!webhookUrl) {
        return json({ error: "Webhook URL must be a public https URL", code: "invalid_webhook_url" }, 400, origin);
      }
      const enabled = body.enabled === undefined ? true : Boolean(body.enabled);
      const existing = await getWebhookEndpoint(env, appId, mode);
      if (existing) {
        await env.DB.prepare(
          "UPDATE gateway_webhook_endpoints SET url=?, enabled=?, updated_at=datetime('now') WHERE id=?"
        ).bind(webhookUrl, enabled ? 1 : 0, existing.id).run();
        const row = await getWebhookEndpoint(env, appId, mode);
        return json({
          webhook: webhookView(row),
          webhook_secret: null,
          secret_shown: false,
          note: "Secret unchanged. Use POST webhook/rotate to issue a new secret.",
          bank_verified: false
        }, 200, origin);
      }
      if (!env.WEBHOOK_ENCRYPTION_KEY) {
        return json({ error: "Webhook secret encryption is not configured", code: "webhook_encryption_not_configured" }, 503, origin);
      }
      const secret = newWebhookSecret();
      const id = crypto.randomUUID();
      await env.DB.prepare(
        `INSERT INTO gateway_webhook_endpoints (id,app_id,mode,url,secret_encrypted,events_json,enabled)
         VALUES (?,?,?,?,?,?,?)`
      ).bind(id, appId, mode, webhookUrl, await encryptSecret(secret, env.WEBHOOK_ENCRYPTION_KEY),
        JSON.stringify(["order.confirmed"]), enabled ? 1 : 0).run();
      const row = await getWebhookEndpoint(env, appId, mode);
      return json({
        webhook: webhookView(row),
        webhook_secret: secret,
        secret_shown: true,
        shown_once: true,
        bank_verified: false
      }, 201, origin);
    }

    if (section === "webhook" && subAction === "rotate" && request.method === "POST") {
      const body = await readJsonBody(request);
      if (!body) return json({ error: "Invalid JSON body", code: "invalid_body" }, 400, origin);
      const mode = text(body.mode || "live", 10);
      if (!["test", "live"].includes(mode)) {
        return json({ error: "mode must be test or live", code: "invalid_mode" }, 400, origin);
      }
      const existing = await getWebhookEndpoint(env, appId, mode);
      if (!existing) return json({ error: "Webhook endpoint not configured for this mode", code: "not_found" }, 404, origin);
      if (!env.WEBHOOK_ENCRYPTION_KEY) {
        return json({ error: "Webhook secret encryption is not configured", code: "webhook_encryption_not_configured" }, 503, origin);
      }
      const secret = newWebhookSecret();
      await env.DB.prepare(
        "UPDATE gateway_webhook_endpoints SET secret_encrypted=?, updated_at=datetime('now') WHERE id=?"
      ).bind(await encryptSecret(secret, env.WEBHOOK_ENCRYPTION_KEY), existing.id).run();
      const row = await getWebhookEndpoint(env, appId, mode);
      return json({
        webhook: webhookView(row),
        webhook_secret: secret,
        secret_shown: true,
        shown_once: true,
        bank_verified: false
      }, 200, origin);
    }
  }

  const keyActionMatch = path.match(/^\/api\/v1\/owner\/gateway\/keys\/([A-Za-z0-9-]{8,64})\/(revoke|rotate)$/);
  if (keyActionMatch && request.method === "POST") {
    const keyRow = await env.DB.prepare("SELECT * FROM gateway_api_keys WHERE id=? LIMIT 1").bind(keyActionMatch[1]).first();
    if (!keyRow) return json({ error: "API key not found", code: "not_found" }, 404, origin);
    if (keyActionMatch[2] === "revoke") {
      const alreadyRevoked = Boolean(keyRow.revoked_at);
      if (!alreadyRevoked) {
        await env.DB.prepare(
          "UPDATE gateway_api_keys SET revoked_at=datetime('now') WHERE id=? AND revoked_at IS NULL"
        ).bind(keyRow.id).run();
      }
      return json({ ok: true, revoked: true, already_revoked: alreadyRevoked, key_id: keyRow.id, bank_verified: false }, 200, origin);
    }
    // rotate: issue a replacement of the same kind+mode, revoke the old key.
    if (keyRow.revoked_at) {
      return json({ error: "Cannot rotate a revoked key; create a new key instead", code: "key_revoked" }, 409, origin);
    }
    const { fullKey, row } = await createApiKey(env, keyRow.app_id, keyRow.kind, keyRow.mode);
    await env.DB.prepare(
      "UPDATE gateway_api_keys SET revoked_at=datetime('now') WHERE id=? AND revoked_at IS NULL"
    ).bind(keyRow.id).run();
    return json({
      api_key: fullKey,
      shown_once: true,
      rotated_from: keyRow.id,
      key: {
        id: row.id, kind: row.kind, mode: row.mode,
        prefix: row.prefix, last4: row.last4, created_at: row.created_at
      },
      bank_verified: false
    }, 201, origin);
  }

  return json({ error: "Owner gateway route not found", code: "not_found" }, 404, origin);
}

// ------------------------------------------------------- secret-key API

async function reserveIdempotency(env, scope, key, requestHash) {
  const keyHash = await sha256Hex(key);
  const fence = "pending:" + crypto.randomUUID();
  await env.DB.prepare(
    "DELETE FROM owner_idempotency_keys WHERE scope=? AND key_hash=? AND (resource_id='pending' OR resource_id LIKE 'pending:%') AND datetime(created_at)<=datetime('now','-60 seconds')"
  ).bind(scope, keyHash).run().catch(() => {});
  const res = await env.DB.prepare(
    "INSERT OR IGNORE INTO owner_idempotency_keys (scope,key_hash,request_hash,resource_id,response_json) VALUES (?,?,?,?,'')"
  ).bind(scope, keyHash, requestHash, fence).run();
  if (Number(res.meta?.changes || 0) === 1) return { reserved: true, keyHash, fence };
  const existing = await env.DB.prepare(
    "SELECT request_hash,resource_id,response_json FROM owner_idempotency_keys WHERE scope=? AND key_hash=? LIMIT 1"
  ).bind(scope, keyHash).first();
  if (!existing) return { reserved: false, status: 409, body: { error: "Idempotency conflict", code: "idempotency_conflict" } };
  if (existing.request_hash !== requestHash) {
    return { reserved: false, status: 409, body: { error: "Idempotency-Key reused with different request parameters", code: "idempotency_conflict" } };
  }
  if (!existing.response_json || String(existing.resource_id || "").startsWith("pending")) {
    return { reserved: false, status: 409, body: { error: "Request with this Idempotency-Key is already in progress", code: "idempotency_in_progress" } };
  }
  let stored = null;
  try { stored = JSON.parse(existing.response_json); } catch { stored = null; }
  if (!stored || typeof stored !== "object") {
    return { reserved: false, status: 409, body: { error: "Stored idempotent response is unreadable", code: "idempotency_conflict" } };
  }
  return { reserved: false, status: 200, body: { ...stored, idempotent_replay: true } };
}

async function checkLiveCaps(env, profile, amountMinor) {
  const merchantId = profile.merchant_id;
  await expireStaleOrders(env, merchantId);
  // Caps count LIVE orders only; test orders never consume collection room.
  const openRow = await env.DB.prepare(
    "SELECT COUNT(*) AS cnt FROM owner_orders WHERE merchant_id=? AND COALESCE(mode,'live')='live' AND status IN ('pending','observed_paid')"
  ).bind(merchantId).first();
  if (Number(openRow?.cnt || 0) >= profile.max_open_orders) {
    return { status: 429, body: { error: "Too many open orders", code: "too_many_open_orders" } };
  }
  const dailyRow = await env.DB.prepare(
    "SELECT COALESCE(SUM(payable_amount_minor),0) AS minor FROM owner_orders WHERE merchant_id=? AND COALESCE(mode,'live')='live' AND status IN ('pending','observed_paid','confirmed') AND date(datetime(created_at,'+330 minutes'))=date(datetime('now','+330 minutes'))"
  ).bind(merchantId).first();
  if (Number(dailyRow?.minor || 0) + amountMinor > profile.daily_cap_minor) {
    return { status: 429, body: { error: "Daily collection cap reached", code: "daily_cap_reached" } };
  }
  const monthlyRow = await env.DB.prepare(
    "SELECT COALESCE(SUM(payable_amount_minor),0) AS minor FROM owner_orders WHERE merchant_id=? AND COALESCE(mode,'live')='live' AND status IN ('pending','observed_paid','confirmed') AND strftime('%Y-%m',datetime(created_at,'+330 minutes'))=strftime('%Y-%m',datetime('now','+330 minutes'))"
  ).bind(merchantId).first();
  if (Number(monthlyRow?.minor || 0) + amountMinor > profile.monthly_cap_minor) {
    return { status: 429, body: { error: "Monthly collection cap reached", code: "monthly_cap_reached" } };
  }
  return null;
}

async function handleCreateGatewayOrder(request, env, origin, json, auth) {
  const idempotencyKey = String(request.headers.get("idempotency-key") || "").trim();
  if (!idempotencyKey || idempotencyKey.length > 200 || !/^[!-~]+$/.test(idempotencyKey)) {
    return json({ error: "Idempotency-Key header is required", code: "idempotency_key_required" }, 400, origin);
  }
  const body = await readJsonBody(request);
  if (!body) return json({ error: "Invalid JSON body", code: "invalid_body" }, 400, origin);

  const mode = auth.mode;
  const profile = await getOwnerProfile(env);
  const amountMinor = Number(body.amount_minor);
  const maxAmount = mode === "live" ? profile.max_order_minor : 100000000;
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 100 || amountMinor > maxAmount) {
    return json({ error: "amount_minor must be integer paise between 100 and " + maxAmount, code: "invalid_amount" }, 400, origin);
  }
  const receipt = body.receipt === undefined || body.receipt === null || body.receipt === ""
    ? null : text(body.receipt, 80);
  if (receipt !== null && !RECEIPT_RE.test(receipt)) {
    return json({ error: "receipt must be 1-80 chars of A-Za-z0-9._-", code: "invalid_receipt" }, 400, origin);
  }
  const customerRef = text(body.customer_ref, 120) || null;
  const note = text(body.note, 200) || null;
  const returnUrl = body.return_url ? text(body.return_url, 500) : null;
  const cancelUrl = body.cancel_url ? text(body.cancel_url, 500) : null;
  if (returnUrl && !returnUrlAllowed(auth.app, returnUrl)) {
    return json({ error: "return_url is not in this app's allowlist", code: "return_url_not_allowed" }, 400, origin);
  }
  if (cancelUrl && !returnUrlAllowed(auth.app, cancelUrl)) {
    return json({ error: "cancel_url is not in this app's allowlist", code: "cancel_url_not_allowed" }, 400, origin);
  }
  let metadataJson = null;
  if (body.metadata !== undefined && body.metadata !== null) {
    if (typeof body.metadata !== "object" || Array.isArray(body.metadata)) {
      return json({ error: "metadata must be an object", code: "invalid_metadata" }, 400, origin);
    }
    metadataJson = JSON.stringify(body.metadata);
    if (metadataJson.length > 4096) {
      return json({ error: "metadata is too large (max 4KB)", code: "invalid_metadata" }, 400, origin);
    }
  }
  let expiryMinutes = 30;
  if (body.expiry_minutes !== undefined && body.expiry_minutes !== null) {
    const parsed = Number(body.expiry_minutes);
    if (!Number.isSafeInteger(parsed) || parsed < 5 || parsed > 1440) {
      return json({ error: "expiry_minutes must be an integer between 5 and 1440", code: "invalid_expiry" }, 400, origin);
    }
    expiryMinutes = parsed;
  }

  if (mode === "live" &&
      (!profile.configured || !profile.collection_enabled || !profile.upi_id || !profile.payee_name)) {
    return json({ error: "Confirm your UPI setup before creating live gateway orders", code: "collection_not_confirmed" }, 409, origin);
  }
  // Master: pause mode blocks new LIVE collection (test mode unaffected),
  // blocked customers cannot create live orders.
  const masterSettings = mode === "live" ? await getOwnerSettings(env, profile.merchant_id) : null;
  if (mode === "live" && masterSettings.paused) {
    return json({ error: "Collection is paused by the owner", code: "collection_paused", bank_verified: false }, 409, origin);
  }
  if (mode === "live" && customerRef && await isCustomerBlocked(env, profile.merchant_id, customerRef)) {
    return json({ error: "Customer is blocked", code: "customer_blocked", bank_verified: false }, 403, origin);
  }
  // Test mode deliberately bypasses collection setup and all caps so an app
  // can be integrated before live UPI collection is switched on. Test orders
  // can never be paid, confirmed into the ledger, or webhooked.

  const scope = "gateway:" + auth.app.id;
  const requestHash = await sha256Hex(JSON.stringify({
    mode, amountMinor, receipt, customerRef, note, returnUrl, cancelUrl,
    metadata: metadataJson, expiryMinutes
  }));
  const reservation = await reserveIdempotency(env, scope, idempotencyKey, requestHash);
  if (!reservation.reserved) return json(reservation.body, reservation.status, origin);
  const releaseFence = () => env.DB.prepare(
    "DELETE FROM owner_idempotency_keys WHERE scope=? AND key_hash=? AND resource_id=?"
  ).bind(scope, reservation.keyHash, reservation.fence).run().catch(() => {});

  // Stateful checks run after reservation (replays already returned above)
  // and release the fence on failure so the key is not burned.
  // Paise offset (optional, OFF by default) is server-calculated only;
  // any client-supplied offset is ignored.
  let offsetPaise = 0;
  let payableMinor = amountMinor;
  if (mode === "live") {
    const allocated = await allocatePaiseOffset(env, profile.merchant_id, amountMinor, masterSettings);
    if (allocated.error) {
      await releaseFence();
      return json({ error: "All paise-offset slots for this amount are in use; retry shortly", code: allocated.error, bank_verified: false }, 409, origin);
    }
    offsetPaise = allocated.offset_paise;
    payableMinor = allocated.payable_amount_minor;
    const capError = await checkLiveCaps(env, profile, payableMinor);
    if (capError) {
      await releaseFence();
      return json(capError.body, capError.status, origin);
    }
  }
  if (receipt) {
    const existingReceipt = await env.DB.prepare(
      "SELECT id FROM owner_orders WHERE app_id=? AND receipt=? LIMIT 1"
    ).bind(auth.app.id, receipt).first();
    if (existingReceipt) {
      await releaseFence();
      return json({ error: "An order with this receipt already exists for this app", code: "receipt_exists", order_id: existingReceipt.id }, 409, origin);
    }
  }

  const id = crypto.randomUUID();
  const reference = orderReference();
  const checkoutToken = randomB64url(32);
  const expiresAt = new Date(Date.now() + expiryMinutes * 60000).toISOString();
  // Merchant Intent Mode snapshot for NEW live orders; issued orders
  // keep theirs. Test orders never collect to a real VPA.
  const merchantCfg = masterSettings?.merchant_intent;
  const merchantMode = Boolean(mode === "live" && merchantCfg?.enabled &&
    merchantCfg.vpa && merchantCfg.name && merchantCfg.mcc);
  const collectionMode = merchantMode ? "merchant_intent" : "personal_qr";
  const orderUpi = merchantMode ? merchantCfg.vpa : profile.upi_id || "";
  const orderPayee = merchantMode ? merchantCfg.name : profile.payee_name || "";
  try {
    try {
      await env.DB.prepare(
        `INSERT INTO owner_orders
           (id,merchant_id,reference,upi_id,payee_name,base_amount_minor,offset_paise,payable_amount_minor,
            currency,note,customer_ref,status,bank_verified,expires_at,app_id,mode,receipt,metadata_json,
            return_url,cancel_url,checkout_token_hash,collection_mode,merchant_mcc,merchant_orgid)
         VALUES (?,?,?,?,?,?,?,?,'INR',?,?,'pending',0,?,?,?,?,?,?,?,?,?,?)`
      ).bind(
        id, profile.merchant_id, reference, orderUpi, orderPayee,
        amountMinor, offsetPaise, payableMinor, note, customerRef, expiresAt,
        auth.app.id, mode, receipt, metadataJson, returnUrl, cancelUrl,
        await sha256Hex(checkoutToken), collectionMode,
        merchantMode ? merchantCfg.mcc : null, merchantMode ? merchantCfg.orgid : null
      ).run();
    } catch (err) {
      if (!/no such column|has no column/i.test(String(err?.message || err))) throw err;
      // Pre-0047 schema.
      await env.DB.prepare(
        `INSERT INTO owner_orders
           (id,merchant_id,reference,upi_id,payee_name,base_amount_minor,offset_paise,payable_amount_minor,
            currency,note,customer_ref,status,bank_verified,expires_at,app_id,mode,receipt,metadata_json,
            return_url,cancel_url,checkout_token_hash)
         VALUES (?,?,?,?,?,?,?,?,'INR',?,?,'pending',0,?,?,?,?,?,?,?,?)`
      ).bind(
        id, profile.merchant_id, reference, orderUpi, orderPayee,
        amountMinor, offsetPaise, payableMinor, note, customerRef, expiresAt,
        auth.app.id, mode, receipt, metadataJson, returnUrl, cancelUrl,
        await sha256Hex(checkoutToken)
      ).run();
    }
  } catch (err) {
    await releaseFence();
    if (/UNIQUE/i.test(String(err?.message || err))) {
      return json({ error: "An order with this receipt already exists for this app", code: "receipt_exists" }, 409, origin);
    }
    throw err;
  }

  if (merchantMode && merchantCfg.sign) {
    await env.DB.prepare("UPDATE owner_orders SET merchant_sign=? WHERE id=?")
      .bind(merchantCfg.sign, id).run().catch(() => {});
  }
  let row = await env.DB.prepare("SELECT * FROM owner_orders WHERE id=?").bind(id).first();
  if (mode === "live" && row) {
    const linked = await attemptAutoLinkUnmatched(env, row).catch(() => null);
    if (linked) row = await env.DB.prepare("SELECT * FROM owner_orders WHERE id=?").bind(id).first() || row;
  }
  const payload = {
    order: {
      id: row.id,
      reference: row.reference,
      amount_minor: Number(row.payable_amount_minor),
      base_amount_minor: Number(row.base_amount_minor),
      offset_paise: Number(row.offset_paise || 0),
      confirmation_label: row.confirmation_label || null,
      collection_mode: row.collection_mode || collectionMode,
      currency: "INR",
      status: row.status,
      mode: row.mode,
      receipt: row.receipt || null,
      expires_at: row.expires_at
    },
    checkout_url: "/c/" + checkoutToken,
    bank_verified: false
  };
  const upd = await env.DB.prepare(
    "UPDATE owner_idempotency_keys SET resource_id=?, response_json=? WHERE scope=? AND key_hash=? AND resource_id=?"
  ).bind(id, JSON.stringify(payload), scope, reservation.keyHash, reservation.fence).run();
  if (Number(upd.meta?.changes || 0) !== 1) {
    // Lost the completion race: cancel this loser so it can never be paid
    // or confirmed as a duplicate, then replay the winner if readable.
    const latest = await env.DB.prepare(
      "SELECT request_hash,resource_id,response_json FROM owner_idempotency_keys WHERE scope=? AND key_hash=? LIMIT 1"
    ).bind(scope, reservation.keyHash).first();
    if (!latest || latest.resource_id !== id) {
      await env.DB.prepare(
        "UPDATE owner_orders SET status='cancelled', updated_at=datetime('now') WHERE id=? AND status='pending'"
      ).bind(id).run().catch(() => {});
    }
    if (latest && latest.request_hash === requestHash && latest.response_json &&
        !String(latest.resource_id || "").startsWith("pending")) {
      try {
        return json({ ...JSON.parse(latest.response_json), idempotent_replay: true }, 200, origin);
      } catch { /* fall through */ }
    }
    return json({ error: "Idempotency conflict", code: "idempotency_conflict" }, 409, origin);
  }
  return json(payload, 201, origin);
}

async function handleVerifySignature(request, env, origin, json, auth) {
  const body = await readJsonBody(request);
  if (!body) return json({ error: "Invalid JSON body", code: "invalid_body" }, 400, origin);
  const orderId = text(body.order_id, 64);
  const status = text(body.status, 40);
  const timestamp = Number(body.timestamp);
  const signature = text(body.signature, 128).toLowerCase();
  if (!orderId || !status || !Number.isSafeInteger(timestamp) || !/^[a-f0-9]{64}$/.test(signature)) {
    return json({ valid: false, reason: "invalid_request", bank_verified: false }, 400, origin);
  }
  const now = Math.floor(Date.now() / 1000);
  if (Math.abs(now - timestamp) > SIGNATURE_WINDOW_SECONDS) {
    return json({ valid: false, reason: "timestamp_out_of_window", bank_verified: false }, 200, origin);
  }
  const order = await env.DB.prepare(
    "SELECT id,status,mode FROM owner_orders WHERE id=? AND app_id=? AND mode=? LIMIT 1"
  ).bind(orderId, auth.app.id, auth.mode).first();
  if (!order) {
    return json({ valid: false, reason: "order_not_found", bank_verified: false }, 200, origin);
  }
  const message = orderId + "." + status + "." + timestamp;
  // Form (a): HMAC keyed by sha256(full secret key) hex == stored key_hash.
  const expectedFromKey = await hmacSha256Hex(auth.keyHash, message);
  if (timingSafeEqualHex(expectedFromKey, signature)) {
    return json({ valid: true, order_id: orderId, status, bank_verified: false }, 200, origin);
  }
  // Form (b): HMAC keyed by the app+mode enabled webhook secret (redirects).
  const webhookSecret = await getEnabledWebhookSecret(env, auth.app.id, auth.mode);
  if (!webhookSecret) {
    return json({ valid: false, reason: "no_signing_secret", bank_verified: false }, 200, origin);
  }
  const expectedFromWebhook = await hmacSha256Hex(webhookSecret, message);
  if (timingSafeEqualHex(expectedFromWebhook, signature)) {
    return json({ valid: true, order_id: orderId, status, bank_verified: false }, 200, origin);
  }
  return json({ valid: false, reason: "signature_mismatch", bank_verified: false }, 200, origin);
}

async function handleGatewayApiRequest(request, env, origin, json, path) {
  const presented = presentedKey(request);
  const isPublishable = /^pk_/i.test(presented);

  if (path === "/api/v1/gateway/orders" && request.method === "POST") {
    if (isPublishable) {
      return json({ error: "Publishable keys cannot create orders or set amounts; use a secret key from your server", code: "publishable_cannot_create" }, 403, origin);
    }
    const auth = await authenticateGatewayKey(request, env);
    if (!auth.ok) return json({ error: auth.error, code: auth.code }, auth.status, origin);
    if (auth.kind !== "secret") {
      return json({ error: "Publishable keys cannot create orders or set amounts; use a secret key from your server", code: "publishable_cannot_create" }, 403, origin);
    }
    return handleCreateGatewayOrder(request, env, origin, json, auth);
  }

  if (/^\/api\/v1\/gateway\/orders\/[A-Za-z0-9-]{8,64}\/confirm$/.test(path) && request.method === "POST") {
    return json({
      error: "Only the owner can confirm a payment after checking their UPI account; API keys cannot confirm orders",
      code: isPublishable ? "publishable_cannot_confirm" : "owner_only",
      bank_verified: false
    }, 403, origin);
  }

  const orderMatch = path.match(/^\/api\/v1\/gateway\/orders\/([A-Za-z0-9-]{8,64})(\/cancel)?$/);
  if (orderMatch && ((request.method === "GET" && !orderMatch[2]) || (request.method === "POST" && orderMatch[2]))) {
    if (isPublishable) {
      return json({ error: "Publishable keys cannot read or cancel orders; use a secret key from your server", code: "publishable_cannot_read" }, 403, origin);
    }
    const auth = await authenticateGatewayKey(request, env);
    if (!auth.ok) return json({ error: auth.error, code: auth.code }, auth.status, origin);
    if (auth.kind !== "secret") {
      return json({ error: "Publishable keys cannot read or cancel orders; use a secret key from your server", code: "publishable_cannot_read" }, 403, origin);
    }
    const profile = await getOwnerProfile(env);
    await expireStaleOrders(env, profile.merchant_id);
    // Own app + own mode only; anything else is indistinguishable from 404.
    const order = await env.DB.prepare(
      "SELECT * FROM owner_orders WHERE id=? AND app_id=? AND mode=? LIMIT 1"
    ).bind(orderMatch[1], auth.app.id, auth.mode).first();
    if (!order) return json({ error: "Order not found", code: "not_found" }, 404, origin);
    if (request.method === "GET") {
      return json({ order: orderView(order), bank_verified: false }, 200, origin);
    }
    const res = await env.DB.prepare(
      "UPDATE owner_orders SET status='cancelled', updated_at=datetime('now') WHERE id=? AND app_id=? AND mode=? AND status='pending'"
    ).bind(order.id, auth.app.id, auth.mode).run();
    if (Number(res.meta?.changes || 0) !== 1) {
      return json({ error: "Only pending orders can be cancelled", code: "invalid_state" }, 409, origin);
    }
    const updated = await env.DB.prepare("SELECT * FROM owner_orders WHERE id=?").bind(order.id).first();
    return json({ ok: true, status: "cancelled", order: orderView(updated), bank_verified: false }, 200, origin);
  }

  if (path === "/api/v1/gateway/verify-signature" && request.method === "POST") {
    if (isPublishable) {
      return json({ error: "Publishable keys cannot verify signatures; use a secret key from your server", code: "publishable_cannot_verify" }, 403, origin);
    }
    const auth = await authenticateGatewayKey(request, env);
    if (!auth.ok) return json({ error: auth.error, code: auth.code }, auth.status, origin);
    if (auth.kind !== "secret") {
      return json({ error: "Publishable keys cannot verify signatures; use a secret key from your server", code: "publishable_cannot_verify" }, 403, origin);
    }
    return handleVerifySignature(request, env, origin, json, auth);
  }

  return json({ error: "Gateway route not found", code: "not_found" }, 404, origin);
}

// ---------------------------------------------------------------- webhooks

async function getEnabledWebhookSecret(env, appId, mode) {
  try {
    const endpoint = await env.DB.prepare(
      "SELECT secret_encrypted FROM gateway_webhook_endpoints WHERE app_id=? AND mode=? AND enabled=1 LIMIT 1"
    ).bind(appId, mode).first();
    if (!endpoint || !env.WEBHOOK_ENCRYPTION_KEY) return null;
    return await decryptSecret(endpoint.secret_encrypted, env.WEBHOOK_ENCRYPTION_KEY);
  } catch {
    return null;
  }
}

/**
 * Build a signed return/cancel redirect URL. Signature uses the app+mode
 * enabled webhook secret (see signing model at top of file). Returns the
 * bare URL with order params but no signature when no signing secret exists.
 */
async function signedRedirectUrl(env, order, targetUrl) {
  const url = new URL(targetUrl);
  const timestamp = Math.floor(Date.now() / 1000);
  url.searchParams.set("order_id", order.id);
  url.searchParams.set("status", order.status);
  url.searchParams.set("timestamp", String(timestamp));
  const secret = await getEnabledWebhookSecret(env, order.app_id, order.mode || "live");
  if (secret) {
    const signature = await hmacSha256Hex(secret, order.id + "." + order.status + "." + timestamp);
    url.searchParams.set("signature", signature);
  }
  return url.toString();
}

async function attemptWebhookDelivery(env, deliveryId) {
  const row = await env.DB.prepare(
    `SELECT d.id AS delivery_id,d.attempt,d.status AS delivery_status,d.updated_at AS delivery_updated_at,
            e.id AS event_id,e.event_type,e.payload_json,
            ep.id AS endpoint_id,ep.url,ep.secret_encrypted,ep.enabled
       FROM gateway_webhook_deliveries d
       JOIN gateway_webhook_events e ON e.id=d.event_id
       JOIN gateway_webhook_endpoints ep ON ep.id=d.endpoint_id
      WHERE d.id=? LIMIT 1`
  ).bind(deliveryId).first();
  if (!row) return { delivered: false, reason: "delivery_not_found" };
  if (row.delivery_status === "delivered") return { delivered: true, already_delivered: true };
  if (!row.enabled) return { delivered: false, reason: "endpoint_disabled" };
  if (!env.WEBHOOK_ENCRYPTION_KEY) return { delivered: false, reason: "webhook_encryption_not_configured" };

  // Claim the delivery so concurrent confirm/retry calls cannot double-send.
  // A claim stuck in 'delivering' for over 10 minutes may be reclaimed.
  const claim = await env.DB.prepare(
    `UPDATE gateway_webhook_deliveries
        SET status='delivering', attempt=attempt+1, updated_at=datetime('now')
      WHERE id=? AND (status IN ('queued','failed')
        OR (status='delivering' AND datetime(updated_at) <= datetime('now','-10 minutes')))`
  ).bind(deliveryId).run();
  if (Number(claim.meta?.changes || 0) !== 1) {
    return { delivered: false, reason: "delivery_in_progress" };
  }
  const attempt = Number(row.attempt || 0) + 1;
  const rawBody = row.payload_json;
  let responseStatus = null;
  let delivered = false;
  try {
    const secret = await decryptSecret(row.secret_encrypted, env.WEBHOOK_ENCRYPTION_KEY);
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = await hmacSha256Hex(secret, timestamp + "." + rawBody);
    const fetchOptions = {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-paynex-signature": "t=" + timestamp + ",v1=" + signature,
        "x-paynex-event-id": row.event_id,
        "x-paynex-event-type": row.event_type,
        "user-agent": "PAYNEX-Webhooks/1.0"
      },
      body: rawBody,
      redirect: "manual"
    };
    if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
      fetchOptions.signal = AbortSignal.timeout(10000);
    }
    const response = await fetch(row.url, fetchOptions);
    responseStatus = response.status;
    delivered = response.status >= 200 && response.status < 300;
    // Drain the body so the connection can close cleanly; never log it.
    await response.text().catch(() => "");
  } catch {
    delivered = false;
  }

  if (delivered) {
    await env.DB.prepare(
      "UPDATE gateway_webhook_deliveries SET status='delivered', response_status=?, next_retry_at=NULL, updated_at=datetime('now') WHERE id=?"
    ).bind(responseStatus, deliveryId).run();
    return { delivered: true, attempt, response_status: responseStatus };
  }
  const backoff = WEBHOOK_BACKOFF_SECONDS[attempt - 1];
  if (backoff === undefined) {
    await env.DB.prepare(
      "UPDATE gateway_webhook_deliveries SET status='dead', response_status=?, next_retry_at=NULL, updated_at=datetime('now') WHERE id=?"
    ).bind(responseStatus, deliveryId).run();
    return { delivered: false, attempt, response_status: responseStatus, dead: true };
  }
  const nextRetryAt = new Date(Date.now() + backoff * 1000).toISOString();
  await env.DB.prepare(
    "UPDATE gateway_webhook_deliveries SET status='failed', response_status=?, next_retry_at=?, updated_at=datetime('now') WHERE id=?"
  ).bind(responseStatus, nextRetryAt, deliveryId).run();
  return { delivered: false, attempt, response_status: responseStatus, next_retry_at: nextRetryAt };
}

/**
 * Enqueue (once) and attempt the order.confirmed webhook for a live gateway
 * order. Called from owner-stage1 after a successful owner confirm,
 * including already_confirmed replays. Never throws: a webhook problem must
 * never fail or roll back the owner's confirmation.
 */
export async function enqueueConfirmedWebhook(env, order) {
  try {
    if (!order || !order.id || !order.app_id || (order.mode || "live") !== "live") {
      return { enqueued: false, reason: "not_live_gateway_order" };
    }
    const fresh = await env.DB.prepare("SELECT * FROM owner_orders WHERE id=? LIMIT 1").bind(order.id).first();
    if (!fresh || !fresh.app_id || (fresh.mode || "live") !== "live" || fresh.status !== "confirmed") {
      return { enqueued: false, reason: "order_not_confirmed" };
    }
    const eventId = crypto.randomUUID();
    const payload = {
      id: eventId,
      type: "order.confirmed",
      mode: "live",
      bank_verified: false,
      verification: "owner_attested",
      fulfilment_allowed: true,
      order: {
        id: fresh.id,
        reference: fresh.reference,
        amount_minor: Number(fresh.payable_amount_minor),
        status: "confirmed",
        receipt: fresh.receipt || null
      },
      created_at: new Date().toISOString()
    };
    await env.DB.prepare(
      `INSERT OR IGNORE INTO gateway_webhook_events (id,app_id,order_id,event_type,payload_json)
       VALUES (?,?,?,'order.confirmed',?)`
    ).bind(eventId, fresh.app_id, fresh.id, JSON.stringify(payload)).run();
    const event = await env.DB.prepare(
      "SELECT * FROM gateway_webhook_events WHERE order_id=? AND event_type='order.confirmed' LIMIT 1"
    ).bind(fresh.id).first();
    if (!event) return { enqueued: false, reason: "event_not_stored" };

    const endpoint = await getWebhookEndpoint(env, fresh.app_id, "live");
    if (!endpoint) {
      return { enqueued: true, event_id: event.id, delivered: false, reason: "no_webhook_endpoint" };
    }
    const deliveryId = crypto.randomUUID();
    await env.DB.prepare(
      `INSERT OR IGNORE INTO gateway_webhook_deliveries (id,event_id,endpoint_id,status,next_retry_at)
       VALUES (?,?,?,'queued',datetime('now'))`
    ).bind(deliveryId, event.id, endpoint.id).run();
    const delivery = await env.DB.prepare(
      "SELECT id,status FROM gateway_webhook_deliveries WHERE event_id=? AND endpoint_id=? LIMIT 1"
    ).bind(event.id, endpoint.id).first();
    if (!delivery) return { enqueued: true, event_id: event.id, delivered: false, reason: "delivery_not_stored" };
    if (delivery.status === "delivered") {
      return { enqueued: true, event_id: event.id, delivered: true, already_delivered: true };
    }
    if (delivery.status === "dead") {
      return { enqueued: true, event_id: event.id, delivered: false, reason: "delivery_dead" };
    }
    if (!endpoint.enabled) {
      return { enqueued: true, event_id: event.id, delivered: false, reason: "endpoint_disabled" };
    }
    const result = await attemptWebhookDelivery(env, delivery.id);
    return { enqueued: true, event_id: event.id, ...result };
  } catch (err) {
    if (isGatewaySchemaMissing(err)) return { enqueued: false, reason: "gateway_not_provisioned" };
    return { enqueued: false, reason: "webhook_enqueue_failed" };
  }
}

/**
 * Retry due webhook deliveries. Also backfills delivery rows for confirmed
 * events that had no endpoint at confirm time but have one now. Invoked by
 * the owner via POST /api/v1/owner/gateway/webhooks/retry-due (no cron is
 * wired in index.js routing; see delivery notes).
 */
/** Retry one delivery now (owner webhook-logs). Dead/failed rows are re-queued first. */
export async function retryWebhookDelivery(env, deliveryId) {
  const row = await env.DB.prepare(
    "SELECT id,status FROM gateway_webhook_deliveries WHERE id=? LIMIT 1"
  ).bind(deliveryId).first().catch(() => null);
  if (!row) return { delivered: false, reason: "delivery_not_found" };
  if (row.status === "delivered") return { delivered: true, already_delivered: true };
  if (row.status === "dead" || row.status === "failed") {
    await env.DB.prepare(
      "UPDATE gateway_webhook_deliveries SET status='queued', attempt=0, next_retry_at=datetime('now'), updated_at=datetime('now') WHERE id=?"
    ).bind(deliveryId).run();
  }
  return attemptWebhookDelivery(env, deliveryId);
}

export async function retryDueWebhooks(env, limit = 50) {
  const cappedLimit = Math.max(1, Math.min(200, Number(limit) || 50));
  await env.DB.prepare(
    `INSERT OR IGNORE INTO gateway_webhook_deliveries (id,event_id,endpoint_id,status,next_retry_at)
     SELECT lower(hex(randomblob(16))), e.id, ep.id, 'queued', datetime('now')
       FROM gateway_webhook_events e
       JOIN gateway_webhook_endpoints ep ON ep.app_id=e.app_id AND ep.mode='live' AND ep.enabled=1
      WHERE e.event_type='order.confirmed'
        AND NOT EXISTS (
          SELECT 1 FROM gateway_webhook_deliveries d
           WHERE d.event_id=e.id AND d.endpoint_id=ep.id
        )`
  ).run().catch(() => {});

  const due = await env.DB.prepare(
    `SELECT d.id FROM gateway_webhook_deliveries d
       JOIN gateway_webhook_endpoints ep ON ep.id=d.endpoint_id AND ep.enabled=1
      WHERE d.status='queued'
         OR (d.status='failed' AND d.next_retry_at IS NOT NULL AND datetime(d.next_retry_at)<=datetime('now'))
         OR (d.status='delivering' AND datetime(d.updated_at)<=datetime('now','-10 minutes'))
      ORDER BY d.created_at ASC LIMIT ?`
  ).bind(cappedLimit).all();

  let delivered = 0;
  let failed = 0;
  let dead = 0;
  const rows = due.results || [];
  for (const row of rows) {
    const result = await attemptWebhookDelivery(env, row.id);
    if (result.delivered) delivered++;
    else if (result.dead) dead++;
    else failed++;
  }
  return { checked: rows.length, delivered, failed, dead };
}

// --------------------------------------------------------- hosted checkout

async function getCheckoutOrder(env, token) {
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(String(token || ""))) return null;
  const tokenHash = await sha256Hex(token);
  const order = await env.DB.prepare(
    "SELECT * FROM owner_orders WHERE checkout_token_hash=? LIMIT 1"
  ).bind(tokenHash).first();
  if (!order) return null;
  if (order.status === "pending" && parseDbTime(order.expires_at) <= Date.now()) {
    await env.DB.prepare(
      "UPDATE owner_orders SET status='expired', updated_at=datetime('now') WHERE id=? AND status='pending'"
    ).bind(order.id).run().catch(() => {});
    order.status = "expired";
  }
  return order;
}

const CHECKOUT_GUIDANCE = CHECKOUT_INTENT_NOTICE;

function checkoutPageShell(title, bodyHtml, scriptHtml = "") {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${esc(title)}</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;color:#fff;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;
    background:radial-gradient(circle at 5% 20%,#0d6e85 0,transparent 40%),radial-gradient(circle at 100% 55%,#3b6a3a 0,transparent 38%),radial-gradient(circle at 10% 90%,#173f7a 0,transparent 45%),#07192e;
    display:flex;align-items:center;justify-content:center;padding:20px 14px}
  .card{width:100%;max-width:430px;padding:20px;background:linear-gradient(160deg,rgba(255,255,255,.15),rgba(255,255,255,.03) 60%,rgba(0,208,255,.16));border:1px solid rgba(255,255,255,.18);border-radius:22px;box-shadow:inset 0 1px 0 rgba(255,255,255,.35),0 10px 24px rgba(0,8,20,.35);backdrop-filter:blur(22px) saturate(160%);-webkit-backdrop-filter:blur(22px) saturate(160%)}
  .logo{display:flex;align-items:center;gap:12px;margin-bottom:16px}
  .logo img{width:42px;height:42px;border-radius:12px;object-fit:cover}
  .muted{color:#A9C1D1;font-size:13px;line-height:1.5}
  .amount{font-size:40px;font-weight:800;margin:8px 0 2px;font-variant-numeric:tabular-nums;letter-spacing:.5px}
  .badge{display:inline-block;padding:4px 11px;border-radius:999px;font-size:12px;font-weight:600;
    background:rgba(242,184,75,.14);color:#F2B84B;border:1px solid rgba(242,184,75,.4);margin:10px 0 14px}
  .test-banner{border-radius:14px;padding:12px 14px;margin-bottom:14px;font-weight:800;letter-spacing:.4px;
    background:repeating-linear-gradient(45deg,rgba(242,184,75,.22) 0 14px,rgba(242,184,75,.10) 14px 28px);
    border:1px solid rgba(242,184,75,.55);color:#FFD27A;text-align:center}
  .qr-wrap{background:#fff;border-radius:18px;padding:14px;display:flex;align-items:center;justify-content:center;margin:6px auto 14px;max-width:292px}
  .qr-wrap svg{width:100%;height:auto;display:block}
  .qr-fallback{color:#07192E;font-size:13px;text-align:center;padding:24px 8px;line-height:1.5}
  .info{padding:13px 14px;border-radius:16px;background:rgba(255,255,255,.055);
    border:1px solid rgba(255,255,255,.09);font-size:14px;line-height:1.65;word-break:break-all}
  .row{display:flex;gap:10px;margin-top:12px}
  .row .btn{margin-top:0}
  .btn{display:flex;align-items:center;justify-content:center;width:100%;min-height:52px;border:0;border-radius:16px;
    background:linear-gradient(180deg,#5FE6FF,#00C4F5);color:#032038;font-weight:800;font-size:16px;
    cursor:pointer;margin-top:12px;text-decoration:none;padding:10px 14px;text-align:center}
  .btn.secondary{background:rgba(0,208,255,.08);color:#5FE6FF;border:1px solid rgba(0,208,255,.55);font-size:14px;min-height:46px}
  .btn[disabled]{opacity:.45;cursor:not-allowed}
  .input{width:100%;padding:13px 14px;border-radius:14px;border:1px solid rgba(0,208,255,.3);
    background:rgba(3,11,22,.65);color:#fff;font-size:15px;margin-top:14px}
  .guidance{margin-top:14px;padding:12px 14px;border-radius:14px;font-size:13px;line-height:1.55;
    background:rgba(242,184,75,.09);border:1px solid rgba(242,184,75,.32);color:#FFE1A8}
  .status{margin-top:14px;padding:12px 14px;border-radius:14px;font-size:14px;line-height:1.55;
    background:rgba(255,255,255,.055);border:1px solid rgba(255,255,255,.1)}
  .status.ok{background:rgba(166,226,46,.12);border-color:rgba(166,226,46,.45);color:#D8F7A8}
  .status.err{background:rgba(255,107,107,.12);border-color:rgba(255,107,107,.45);color:#FFC4C4}
  .foot{margin-top:16px;font-size:12px;color:#8FA9BE;line-height:1.55;text-align:center}
${CHECKOUT_SUCCESS_CSS}
</style>
</head>
<body>
  <main class="card">${bodyHtml}</main>
${scriptHtml}
</body>
</html>`;
}

async function renderCheckoutPage(env, token, order) {
  const isTest = (order.mode || "live") === "test";
  const masterSettings = await getOwnerSettings(env, order.merchant_id).catch(() => null);
  const pausedLive = !isTest && Boolean(masterSettings?.paused) && order.status === "pending";
  const amount = amountText(order.payable_amount_minor);
  const terminal = ["confirmed", "cancelled", "rejected", "expired"].includes(order.status);
  const payable = !terminal && !pausedLive;
  const merchantIntent = !isTest && order.collection_mode === "merchant_intent";

  let qrHtml = "";
  let intent = null;
  let openIntent = null;
  let openVariants = null;
  if (payable && isTest) {
    const qrSvg = await generateQrSvgSafe("PAYNEX TEST - NO REAL PAYMENT\nReference: " + order.reference);
    qrHtml = `<div class="qr-wrap">${qrSvg || `<div class="qr-fallback">PAYNEX TEST - NO REAL PAYMENT<br>Reference: ${esc(order.reference)}</div>`}</div>`;
  } else if (payable) {
    try {
      intent = buildIntentForOrder({
        upiId: order.upi_id,
        payeeName: order.payee_name,
        amountMinor: Number(order.payable_amount_minor),
        currency: "INR",
        reference: order.reference,
        note: order.note || undefined,
        collectionMode: order.collection_mode || "personal_qr",
        mcc: order.merchant_mcc || null,
        orgid: order.merchant_orgid || null,
        sign: order.merchant_sign || null
      });
    } catch {
      intent = null;
    }
    // QR payload: NPCI mode 01/02; Open-UPI-App intent: mode 04/05.
    let qrPayload = intent;
    if (intent && order.collection_mode === "merchant_intent") {
      try {
        qrPayload = buildIntentForOrder({
          upiId: order.upi_id, payeeName: order.payee_name,
          amountMinor: Number(order.payable_amount_minor), currency: "INR",
          reference: order.reference, note: order.note || undefined,
          collectionMode: "merchant_intent", mcc: order.merchant_mcc || null,
          orgid: order.merchant_orgid || null, sign: order.merchant_sign || null,
          channel: "qr"
        });
      } catch { qrPayload = intent; }
    }
    const qrSvg = qrPayload ? await generateQrSvgSafe(qrPayload) : null;
    // QR (primary, device-proven) keeps the full intent. Open UPI App
    // is secondary: NPCI disallows P2P intent to personal VPAs since
    // 1 Apr 2024, so it may be blocked in any app and is labelled so.
    // It gets the no-pn pa/am/cu variant; others live in the fallback.
    openIntent = intent ? simplifyUpiIntent(intent) : null;
    openVariants = intent ? upiOpenVariantsFromIntent(intent) : null;
    qrHtml = `<div class="qr-wrap" data-px-qr>${qrSvg || `<div class="qr-fallback">QR unavailable right now.<br>Copy the UPI ID and exact amount below and pay manually.</div>`}</div>`;
  }

  const statusLine = pausedLive
    ? "Collection is temporarily paused by the owner. Please try again later."
    : {
    pending: "Waiting for payment confirmation — 1) notification first (instant), 2) UTR ID if the notification fails, 3) screenshot if the UTR has a problem.",
    observed_paid: "Payment observed. Waiting — 1) notification first, 2) UTR, 3) screenshot. Bank verified: No.",
    confirmed: order.confirmation_label
      ? order.confirmation_label + ". Thank you!"
      : "Payment confirmed by the owner. Thank you!",
    cancelled: "This payment was cancelled.",
    rejected: "This payment was rejected by the owner.",
    expired: "This payment link has expired. Please start again from the app or website."
  }[order.status] || order.status;

  const recommendedApps = payable && !isTest
    ? (await getIntentTestMatrix(env, order.merchant_id).catch(() => null))
        ?.recommended_apps || []
    : [];
  const body = `
    <div class="logo">
      <img src="/assets/paynex-logo.png" alt="PAYNEX">
      <div>
        <div style="font-weight:800;font-size:18px">PAYNEX Checkout</div>
        <div class="muted">${esc(masterSettings?.branding?.headline || "Pay • Manage • Grow")}</div>
      </div>
    </div>
    ${isTest ? `<div class="test-banner">TEST MODE — NO REAL PAYMENT</div>` : ""}
    <div class="muted">${isTest ? "Test amount (not payable)" : "Amount to pay exactly"}</div>
    <div class="amount">₹${esc(amount)}</div>
    <div class="badge">${isTest ? "Test order • No money moves" : merchantIntent ? "Merchant UPI • Bank verified: No" : "Personal UPI • Bank verified: No"}</div>
    ${qrHtml}
    ${payable && !isTest ? checkoutVerifyHtml({ amountText: amount }) : ""}
    <div class="info" style="margin-top:14px">
      ${isTest ? "" : `<div>Payee: <strong>${esc(order.payee_name)}</strong></div>
      <div>UPI ID: <strong id="upiIdText">${esc(order.upi_id)}</strong></div>`}
      <div>Reference: <strong>${esc(order.reference)}</strong></div>
      ${order.note ? `<div>Note: ${esc(order.note)}</div>` : ""}
    </div>
    ${payable && !isTest ? `
    ${checkoutPrimaryHtml({ upiId: order.upi_id, payeeName: order.payee_name, amountText: amount, merchantIntent, openIntent, recommendedApps })}
    ${!merchantIntent && openIntent ? `<a class="btn secondary" id="openUpiBtn" href="${esc(openIntent)}">3. Open UPI App (may be blocked)</a>` : ""}
    <div class="guidance">${esc(merchantIntent ? MERCHANT_INTENT_NOTICE : CHECKOUT_GUIDANCE)}</div>
    ${checkoutFallbackHtml({ upiId: order.upi_id, payeeName: order.payee_name, amountText: amount, variants: openVariants, merchantIntent })}` : ""}
    ${payable && isTest ? `
    <button class="btn" type="button" disabled>Open UPI App unavailable in test mode</button>
    <div class="guidance">This is a test checkout. The QR code contains test text only and cannot be paid. No UTR claim is accepted for test orders. Create a live order with a live secret key to collect a real payment.</div>` : ""}
    <div class="status ${order.status === "confirmed" ? "ok" : terminal ? "err" : ""}" id="statusBox">${esc(statusLine)}</div>
    ${order.return_url ? `<a class="btn" id="returnBtn" href="/api/v1/gateway/checkout/${esc(token)}/return" ${order.status === "confirmed" ? "" : `style="display:none"`}>Return to app / website</a>` : ""}
    ${order.cancel_url && payable ? `<a class="btn secondary" href="/api/v1/gateway/checkout/${esc(token)}/return?to=cancel">Cancel and return</a>` : ""}
    <div class="foot">${isTest
      ? "Test orders never reach the owner's ledger or webhooks."
      : "Money goes directly to the owner's UPI account. PAYNEX never holds funds and cannot bank-verify this payment; it auto-confirms by notification first, then UTR, then screenshot — any one exactly once — or by the owner."}</div>
    ${isTest ? "" : checkoutSuccessHtml()}`;

  const script = `<script>
${CHECKOUT_SUCCESS_JS}
const token = ${JSON.stringify(token)};
const upiId = ${JSON.stringify(isTest ? "" : order.upi_id || "")};
const amount = ${JSON.stringify(amount)};
let currentStatus = ${JSON.stringify(order.status)};
function setStatus(text, cls) {
  const box = document.getElementById("statusBox");
  if (!box) return;
  box.className = "status" + (cls ? " " + cls : "");
  box.textContent = text;
}
async function copyText(value, btn, label) {
  try {
    await navigator.clipboard.writeText(value);
  } catch (e) {
    const ta = document.createElement("textarea");
    ta.value = value;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
  if (btn) {
    const old = btn.textContent;
    btn.textContent = label + " copied";
    setTimeout(() => { btn.textContent = old; }, 1600);
  }
}
function successLabel(label, autoConfirmed) {
  if (label) return label;
  return autoConfirmed
    ? "Auto-confirmed \u2022 Notification matched"
    : "Confirmed by owner";
}
const merchantIntent = ${JSON.stringify(merchantIntent)};
function armReturnFallback() {
  // Payer tapped Open UPI: if they come back and the order is still
  // unpaid, poll at once and show QR/copy/variant fallbacks instantly.
  window.armPaynexUpiReturn(async () => {
    await pollStatus(true);
    if (!["confirmed","cancelled","rejected","expired"].includes(currentStatus)) {
      window.showPaynexFallback();
      setStatus(merchantIntent
        ? "Still waiting for payment. If your app declined, scan the QR or copy the merchant UPI ID and exact amount above."
        : "Still waiting for payment. App-to-app requests to a personal UPI ID may be blocked (NPCI rule) — scan or save/share the QR, or copy the UPI ID and exact amount above.");
    }
  });
}
const openUpiBtn = document.getElementById("openUpiBtn");
if (openUpiBtn) openUpiBtn.addEventListener("click", armReturnFallback);
window.wirePaynexFallback(armReturnFallback);
if (currentStatus === "confirmed") {
  // Already confirmed when the page opened: celebrate once (visual
  // always; chime plays if allowed, else on the payer's next tap).
  setTimeout(() => window.showPaynexSuccess("\u20B9" + amount, successLabel(${JSON.stringify(order.confirmation_label || null)}, ${/auto-confirmed/i.test(order.confirmation_label || "")})), 350);
}
window.wirePaynexVerify({
  utrUrl: "/api/v1/gateway/checkout/" + encodeURIComponent(token) + "/utr-claim",
  screenshotUrl: "/api/v1/gateway/checkout/" + encodeURIComponent(token) + "/screenshot",
  payeeVpa: upiId,
  onResult: async (data, ok) => {
    if (data.auto_confirmed || data.status === "confirmed" || data.order_status === "confirmed") {
      currentStatus = "confirmed";
      const label = successLabel(data.confirmation_label, data.auto_confirmed);
      setStatus(label + ". Thank you! Bank verified: No.", "ok");
      window.showPaynexSuccess("\u20B9" + amount, label);
      await pollStatus(true);
      return;
    }
    if (ok) setStatus(data.note || "Recorded. Waiting — 1) notification first, 2) UTR, 3) screenshot (Bank verified: No).", "ok");
    else setStatus(data.error || "Could not verify. Please check and try again.", "err");
  }
});
async function pollStatus(immediate) {
  if (["confirmed","cancelled","rejected","expired"].includes(currentStatus)) return;
  try {
    const res = await fetch("/api/v1/gateway/checkout/" + encodeURIComponent(token) + "/status");
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.status && data.status !== currentStatus) {
      currentStatus = data.status;
      if (data.status === "confirmed") {
        const confirmedMsg = data.confirmation_label
          ? data.confirmation_label + ". Thank you!"
          : data.auto_confirmed
            ? "Auto-confirmed \u2022 Notification matched. Thank you!"
            : "Payment confirmed by the owner. Thank you!";
        setStatus(confirmedMsg, "ok");
        window.showPaynexSuccess("\u20B9" + amount, successLabel(data.confirmation_label, data.auto_confirmed));
        const returnBtn = document.getElementById("returnBtn");
        if (returnBtn) {
          returnBtn.style.display = "flex";
          setStatus(confirmedMsg + " Returning you in a few seconds\u2026", "ok");
          setTimeout(() => { window.location.href = returnBtn.href; }, 6500);
        }
        return;
      }
      if (data.status === "observed_paid") setStatus("Payment observed. Waiting — 1) notification first, 2) UTR, 3) screenshot. Bank verified: No.");
      if (["cancelled","rejected","expired"].includes(data.status)) {
        setStatus("This payment is " + data.status + ".", "err");
        return;
      }
    }
  } catch (e) { /* keep polling */ }
  setTimeout(pollStatus, 5000);
}
setTimeout(pollStatus, 5000);
</script>`;

  return checkoutPageShell("PAYNEX Checkout — ₹" + amount, body, script);
}

function htmlResponse(html, status = 200) {
  return new Response(html, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }
  });
}

async function handlePublicCheckoutRequest(request, env, origin, json, path) {
  const pageMatch = path.match(/^\/c\/([A-Za-z0-9_-]{20,80})$/);
  if (pageMatch && request.method === "GET") {
    const order = await getCheckoutOrder(env, pageMatch[1]);
    if (!order) {
      return htmlResponse(checkoutPageShell("PAYNEX Checkout",
        `<div style="font-weight:800;font-size:20px;margin-bottom:8px">Checkout not found</div>
         <div class="muted">This payment link is invalid. Please start again from the app or website.</div>`), 404);
    }
    return htmlResponse(await renderCheckoutPage(env, pageMatch[1], order));
  }

  const apiMatch = path.match(/^\/api\/v1\/gateway\/checkout\/([A-Za-z0-9_-]{20,80})\/(status|utr-claim|screenshot|return)$/);
  if (apiMatch) {
    const token = apiMatch[1];
    const action = apiMatch[2];
    const order = await getCheckoutOrder(env, token);
    if (!order) return json({ error: "Checkout not found", code: "not_found" }, 404, origin);

    if (action === "status" && request.method === "GET") {
      let returnUrl = null;
      if (order.return_url) {
        try { returnUrl = await signedRedirectUrl(env, order, order.return_url); } catch { returnUrl = null; }
      }
      return json({
        order_id: order.id,
        reference: order.reference,
        status: order.status,
        mode: order.mode || "live",
        amount_minor: Number(order.payable_amount_minor),
        currency: "INR",
        expires_at: order.expires_at,
        confirmed_at: order.confirmed_at || null,
        confirmation_label: order.confirmation_label || null,
        confirmation_source: order.confirmation_source || null,
        auto_confirmed: Boolean(order.confirmation_label &&
          /auto-confirmed/i.test(order.confirmation_label)),
        return_url: returnUrl,
        bank_verified: false
      }, 200, origin);
    }

    if (action === "return" && request.method === "GET") {
      const url = new URL(request.url);
      const target = url.searchParams.get("to") === "cancel" && order.cancel_url
        ? order.cancel_url : order.return_url;
      if (!target) return json({ error: "No return URL configured for this order", code: "no_return_url" }, 404, origin);
      const signed = await signedRedirectUrl(env, order, target);
      return new Response(null, {
        status: 302,
        headers: { location: signed, "cache-control": "no-store", "referrer-policy": "no-referrer" }
      });
    }

    if (action === "utr-claim" && request.method === "POST") {
      const body = await readJsonBody(request, 262144);
      if (!body) return json({ error: "Invalid JSON body", code: "invalid_body" }, 400, origin);
      // Screenshot/UTR verification: exact amount + unique 12-digit
      // UTR + payee auto-confirms (toggle ON by owner decision);
      // mismatch/duplicate/toggle-OFF goes to observed review.
      const verification = await submitPaymentVerification(env,
        order.merchant_id || OWNER_MERCHANT_ID, {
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

    if (action === "screenshot" && request.method === "POST") {
      if ((order.mode || "live") === "test") {
        return json({ error: "Screenshot verification is not accepted for test orders; no real payment exists", code: "test_mode", bank_verified: false }, 400, origin);
      }
      const body = await readJsonBody(request, 1024 * 1024);
      if (!body) return json({ error: "Invalid or oversized JSON body", code: "invalid_body" }, 413, origin);
      const merchantId = order.merchant_id || OWNER_MERCHANT_ID;
      const stored = await storeScreenshotProof(env, merchantId, order.id, body, "checkout");
      if (!stored.ok) {
        return json({ error: stored.error, code: stored.code, bank_verified: false },
          stored.status, origin);
      }
      // Checkout does no OCR: with a typed UTR it verifies now; without
      // one the screenshot is stored for owner-app ML Kit OCR review.
      const verification = await submitPaymentVerification(env, merchantId, {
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
      void webhook;
      return json({ screenshot: stored.screenshot, ...view, bank_verified: false },
        verification.auto_confirmed ? 200 : 201, origin);
    }
  }

  return null;
}

// ------------------------------------------------------------------- entry

/**
 * Route gateway traffic. Returns null when the path is not gateway-owned so
 * index.js can fall through to the Stage 1 owner handler.
 */
export async function handleGatewayRequest(request, env, origin, json) {
  const url = new URL(request.url);
  const path = url.pathname;
  const isOwnerGateway = path.startsWith("/api/v1/owner/gateway/");
  const isGatewayApi = path.startsWith("/api/v1/gateway/");
  const isCheckoutPage = /^\/c\/[A-Za-z0-9_-]{20,80}$/.test(path);
  if (!isOwnerGateway && !isGatewayApi && !isCheckoutPage) return null;
  try {
    if (isOwnerGateway) return await handleOwnerGatewayRequest(request, env, origin, json, path, url);
    if (isCheckoutPage || path.startsWith("/api/v1/gateway/checkout/")) {
      return await handlePublicCheckoutRequest(request, env, origin, json, path);
    }
    return await handleGatewayApiRequest(request, env, origin, json, path);
  } catch (err) {
    if (isGatewaySchemaMissing(err)) {
      return json({
        error: "Gateway is not provisioned. Apply migration 0044_gateway.sql first.",
        code: "gateway_not_provisioned",
        bank_verified: false
      }, 503, origin);
    }
    throw err;
  }
}
