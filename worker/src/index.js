import { initiatePaytmPayment, fetchPaytmPaymentStatus, verifyPaytmCallbackFields } from "./providers/paytm.js";
import { buildUpiIntent } from "./providers/upi-intent.js";
import { createCheckoutSessionToken, chooseUniquePaiseOffset, buildCheckoutStatusPayload, TERMINAL_CHECKOUT_STATES } from "./checkout-session.js";
import { getPaymentAdapter } from "./providers/registry.js";
import { matchesIdempotentPaymentRequest } from "./idempotency.js";
import { validateMerchantUpiId } from "./merchant-upi.js";
import { createPaynexAuth } from "./auth.js";
import { calculateSaasFee } from "./payments-core.js";
import { redactPublicConfig } from "./public-config.js";
import { buildMerchantCollectionJournal, isBalancedJournal } from "./ledger.js";
import { PROVIDER_ADAPTERS } from "./provider-adapters.js";
import { parseBankStatementCsv } from "./statement-csv.js";
import { getPhaseCapabilitySnapshot } from "./phase-gates.js";
const json = (data, status = 200, origin = "*") => new Response(JSON.stringify(data), {
  status,
  headers: {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "GET,POST,OPTIONS",
    "access-control-allow-headers": "content-type,authorization,x-api-key,idempotency-key",
    "access-control-max-age": "600",
    "vary": "Origin",
    "cache-control": "no-store"
  }
});
const makeId = () => crypto.randomUUID();
const sha256 = async (value) => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
};
async function enforceRateLimit(env, request, url) {
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  const routeClass = url.pathname === "/api/admin/key-login" ? "admin-key-login" : url.pathname === "/api/checkout-sessions" ? "checkout-session" : url.pathname.startsWith("/api/checkout-sessions/") && url.pathname.endsWith("/events") ? "checkout-events" : url.pathname.startsWith("/api/pay/") && url.pathname.endsWith("/initiate") ? "payment-initiate" : "api";
  const limit = routeClass === "admin-key-login" ? 5 : routeClass === "payment-initiate" ? 20 : routeClass === "checkout-session" ? 12 : routeClass === "checkout-events" ? 60 : 120;
  const windowSeconds = 60;
  const key = await sha256(routeClass + ":" + ip);
  try {
    const row = await env.DB.prepare(
      "INSERT INTO rate_limits (key,window_started_at,request_count) VALUES (?,unixepoch(),1) ON CONFLICT(key) DO UPDATE SET request_count=CASE WHEN window_started_at <= unixepoch()-? THEN 1 ELSE request_count+1 END, window_started_at=CASE WHEN window_started_at <= unixepoch()-? THEN unixepoch() ELSE window_started_at END RETURNING request_count"
    ).bind(key, windowSeconds, windowSeconds).first();
    const count = Number(row?.request_count || 0);
    return count > limit ? { limited: true, retryAfter: windowSeconds } : { limited: false };
  } catch {
    return { limited: routeClass === "admin-key-login", unavailable: true };
  }
}
const ADMIN_KEY_COOKIE = "__Host-paynex_admin_key";
const ADMIN_KEY_SESSION_SECONDS = 8 * 60 * 60;
function cookieValue(request, name) {
  const cookies = String(request.headers.get("cookie") || "").split(";");
  for (const item of cookies) {
    const index = item.indexOf("=");
    if (index < 0) continue;
    if (item.slice(0, index).trim() === name) return item.slice(index + 1).trim();
  }
  return "";
}
async function secretMatches(candidate, configured) {
  const encoder = new TextEncoder();
  const [left, right] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(candidate)),
    crypto.subtle.digest("SHA-256", encoder.encode(configured))
  ]);
  const a = new Uint8Array(left), b = new Uint8Array(right);
  let difference = 0;
  for (let index = 0; index < a.length; index++) difference |= a[index] ^ b[index];
  return difference === 0;
}
async function signAdminKeySession(payload, secret) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload)));
  return btoa(String.fromCharCode(...signature)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
async function verifyAdminKeySession(request, env) {
  const secret = String(env.ADMIN_ACCESS_KEY || "");
  if (!/^[0-9a-f]{64}$/i.test(secret)) return false;
  const token = cookieValue(request, ADMIN_KEY_COOKIE);
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [expiresText, nonce, signature] = parts;
  const expires = Number(expiresText);
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(expires) || expires <= now || expires > now + ADMIN_KEY_SESSION_SECONDS + 60 || !/^[0-9a-f-]{36}$/i.test(nonce) || !/^[A-Za-z0-9_-]{40,50}$/.test(signature)) return false;
  try {
    const payload = expiresText + "." + nonce;
    const expected = await signAdminKeySession(payload, secret);
    return await secretMatches(signature, expected);
  } catch {
    return false;
  }
}
function adminKeyCookie(value, maxAge) {
  return ADMIN_KEY_COOKIE + "=" + value + "; Path=/; Max-Age=" + maxAge + "; HttpOnly; Secure; SameSite=Strict";
}
function sameOriginAdminRequest(request, url) {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try { return new URL(origin).origin === url.origin; } catch { return false; }
}
async function authenticateAdmin(request, env) {
  if (await verifyAdminKeySession(request, env)) return { ok: true, email: "admin-secret-key", authMethod: "secret_key" };
  const allowedEmail = String(env.ADMIN_EMAIL || "").trim().toLowerCase();
  if (!allowedEmail) return { ok: false, status: 503, error: "Admin email allowlist is not configured" };
  try {
    const auth = createPaynexAuth(env);
    const session = await auth.api.getSession({ headers: request.headers });
    const email = String(session?.user?.email || "").trim().toLowerCase();
    if (!email || session?.user?.emailVerified !== true) {
      return { ok: false, status: 401, error: "A verified Google/email session is required" };
    }
    if (email !== allowedEmail) {
      return { ok: false, status: 403, error: "This account is not authorised for the PAYNEX Admin Portal" };
    }
    const googleAccount = await env.DB.prepare(
      "SELECT id FROM account WHERE userId=? AND providerId='google' LIMIT 1"
    ).bind(session.user.id).first();
    if (!googleAccount) {
      return { ok: false, status: 403, error: "Link and sign in with the authorised Google account to access the Admin Portal" };
    }
    return { ok: true, email, authMethod: "google" };
  } catch {
    return { ok: false, status: 401, error: "Admin session could not be verified" };
  }
}
async function getVerifiedSession(request, env) {
  try {
    const auth = createPaynexAuth(env);
    const session = await auth.api.getSession({ headers: request.headers });
    const email = String(session?.user?.email || "").trim().toLowerCase();
    if (!email || session?.user?.emailVerified !== true) return null;
    return { email, name: String(session.user.name || "").slice(0, 100) };
  } catch {
    return null;
  }
}
async function authenticateLimitedMerchant(request, env) {
  try {
    const auth = createPaynexAuth(env);
    const session = await auth.api.getSession({ headers: request.headers });
    const email = String(session?.user?.email || "").trim().toLowerCase();
    if (!email || session?.user?.emailVerified !== true) return null;
    return await env.DB.prepare("SELECT m.id,m.business_name,m.email,m.currency,m.status FROM merchants m JOIN merchant_limited_access a ON a.merchant_id=m.id WHERE lower(m.email)=? AND a.revoked_at IS NULL LIMIT 1").bind(email).first();
  } catch { return null; }
}
async function authenticate(request, env) {
  let key = request.headers.get("x-api-key") || request.headers.get("authorization") || "";
  if (key.toLowerCase().startsWith("bearer ")) key = key.slice(7);
  if (key) {
    const keyHash = await sha256(key);
    const row = await env.DB.prepare(
      "SELECT k.merchant_id FROM api_keys k JOIN merchants m ON m.id=k.merchant_id WHERE k.key_hash = ? AND k.revoked_at IS NULL AND m.status = 'active'"
    ).bind(keyHash).first();
    if (row) {
      await env.DB.prepare("UPDATE api_keys SET last_used_at = datetime('now') WHERE key_hash = ?")
        .bind(keyHash).run();
      return row.merchant_id;
    }
  }

  // Browser dashboard authentication: require a valid Better Auth session
  // and a verified email that exactly matches an active merchant record.
  try {
    const auth = createPaynexAuth(env);
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session?.user?.email || session.user.emailVerified !== true) return null;
    const merchant = await env.DB.prepare(
      "SELECT id FROM merchants WHERE lower(email)=lower(?) AND status='active' LIMIT 1"
    ).bind(session.user.email).first();
    return merchant?.id || null;
  } catch {
    return null;
  }
}
async function encryptSecret(value, masterKey) {
  if (!masterKey) throw new Error("WEBHOOK_ENCRYPTION_KEY is not configured");
  const raw = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(masterKey));
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(value)));
  const packed = new Uint8Array(iv.length + encrypted.length);
  packed.set(iv); packed.set(encrypted, iv.length);
  return btoa(String.fromCharCode(...packed));
}
async function decryptSecret(value, masterKey) {
  if (!masterKey) throw new Error("WEBHOOK_ENCRYPTION_KEY is not configured");
  const raw = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(masterKey));
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
  const packed = Uint8Array.from(atob(value), ch => ch.charCodeAt(0));
  const iv = packed.slice(0, 12);
  const ciphertext = packed.slice(12);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ciphertext);
  return new TextDecoder().decode(plain);
}
async function signWebhook(secret, timestamp, body) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(timestamp + "." + body)));
  return [...signature].map(byte => byte.toString(16).padStart(2, "0")).join("");
}
async function verifyHmacSha256Hex(secret, payload, suppliedHex) {
  if (!secret || !/^[a-f0-9]{64}$/i.test(suppliedHex || "")) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const expected = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload)));
  const supplied = Uint8Array.from((suppliedHex.match(/.{2}/g) || []).map(x => parseInt(x, 16)));
  if (expected.length !== supplied.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected[i] ^ supplied[i];
  return diff === 0;
}
async function enqueueVerifiedTransactionEvent(env, transactionId, eventType) {
  const allowedEvents = new Set(["payment.succeeded", "payment.failed", "payment.refunded"]);
  if (!allowedEvents.has(eventType)) throw new Error("Unsupported webhook event type");
  const tx = await env.DB.prepare("SELECT id,merchant_id,status FROM transactions WHERE id=?")
    .bind(transactionId).first();
  if (!tx || tx.status !== "verified" && eventType === "payment.succeeded") {
    throw new Error("Only verified transactions can emit payment.succeeded");
  }
  if (!tx) throw new Error("Transaction not found");
  const endpoints = await env.DB.prepare("SELECT id FROM webhook_endpoints WHERE merchant_id=? AND enabled=1")
    .bind(tx.merchant_id).all();
  for (const endpoint of endpoints.results || []) {
    const deliveryId = makeId();
    await env.DB.prepare(
      "INSERT OR IGNORE INTO webhook_deliveries (id,endpoint_id,transaction_id,event_type,status,next_attempt_at) VALUES (?,?,?,?,'queued',datetime('now'))"
    ).bind(deliveryId, endpoint.id, transactionId, eventType).run();
  }
}
async function fulfillVerifiedTransaction(env, transactionId) {
 const row = await env.DB.prepare("SELECT t.id,t.merchant_id,f.customer_ref,f.customer_email,f.status AS fulfillment_status,o.id AS offer_id,o.kind,o.duration_days,o.metadata_json FROM transactions t JOIN payment_fulfillments f ON f.transaction_id=t.id JOIN offer_catalog o ON o.id=f.offer_id WHERE t.id=? AND t.status='verified'").bind(transactionId).first();
 if (!row) return { fulfilled:false, reason:'no_active_offer' };
 if (row.fulfillment_status === "fulfilled") return {fulfilled:true,already_fulfilled:true,kind:row.kind,offer_id:row.offer_id};
 const statements = [];
 if (row.kind === "subscription" || row.kind === "membership") {
  const days=Number(row.duration_days||0);
  if(!Number.isInteger(days)||days<1||days>3660) throw new Error("Invalid subscription duration");
  const renewalFilter="merchant_id=? AND offer_id=? AND status='active' AND expires_at>datetime('now') AND ((? IS NOT NULL AND customer_ref=?) OR (? IS NOT NULL AND lower(customer_email)=lower(?)))";
  const renewalArgs=[row.merchant_id,row.offer_id,row.customer_ref,row.customer_ref,row.customer_email,row.customer_email];
  statements.push(env.DB.prepare("INSERT OR IGNORE INTO subscriptions (id,merchant_id,offer_id,transaction_id,customer_ref,customer_email,status,starts_at,expires_at) SELECT ?,?,?,?,?,?,'active',COALESCE((SELECT MAX(expires_at) FROM subscriptions WHERE "+renewalFilter+"),datetime('now')),datetime(COALESCE((SELECT MAX(expires_at) FROM subscriptions WHERE "+renewalFilter+"),datetime('now')),'+' || ? || ' days')").bind(makeId(),row.merchant_id,row.offer_id,transactionId,row.customer_ref,row.customer_email,...renewalArgs,...renewalArgs,days));
 }
 if(row.kind==="booking"){
  statements.push(env.DB.prepare("INSERT OR IGNORE INTO booking_reservations (id,merchant_id,offer_id,transaction_id,customer_ref,customer_email,booking_details_json,status) VALUES (?,?,?,?,?,?,?,'pending_schedule')").bind(makeId(),row.merchant_id,row.offer_id,transactionId,row.customer_ref,row.customer_email,row.metadata_json || "{}"));
 }
 const needsReview=row.kind==="wallet_topup" || row.kind==="digital_product";
 const purchaseStatus=needsReview?"review":"fulfilled";
 statements.push(env.DB.prepare("INSERT OR IGNORE INTO purchase_records (id,merchant_id,offer_id,transaction_id,customer_ref,customer_email,kind,status,fulfilled_at) VALUES (?,?,?,?,?,?,?, ?,CASE WHEN ?='fulfilled' THEN datetime('now') ELSE NULL END)").bind(makeId(),row.merchant_id,row.offer_id,transactionId,row.customer_ref,row.customer_email,row.kind,purchaseStatus,purchaseStatus));
 statements.push(env.DB.prepare("UPDATE payment_fulfillments SET status=?,fulfilled_at=CASE WHEN ?='fulfilled' THEN COALESCE(fulfilled_at,datetime('now')) ELSE NULL END WHERE transaction_id=? AND status='pending'").bind(purchaseStatus,purchaseStatus,transactionId));
 const results=await env.DB.batch(statements);
 const claimed=results[results.length-1]?.meta?.changes===1;
 if(claimed) await env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,action,resource_type,resource_id,metadata_json) VALUES (?,?,?,'transaction',?,?)").bind(makeId(),row.merchant_id,"purchase.fulfilled",transactionId,JSON.stringify({offer_id:row.offer_id,kind:row.kind})).run();
 return {fulfilled:!needsReview,requires_review:needsReview,already_fulfilled:!claimed,kind:row.kind,offer_id:row.offer_id};
}
async function postMerchantCollectionLedger(env, transactionId, evidenceType, evidenceReferenceHash) {
  const tx = await env.DB.prepare("SELECT id,merchant_id,amount_minor,currency,status FROM transactions WHERE id=?").bind(transactionId).first();
  if (!tx || tx.status !== "verified") throw new Error("Only verified merchant transactions can be posted to the ledger");
  const journal = buildMerchantCollectionJournal({
    transactionId: tx.id, merchantId: tx.merchant_id, amountMinor: Number(tx.amount_minor),
    currency: tx.currency, evidenceType, evidenceReferenceHash
  });
  const existing = await env.DB.prepare("SELECT id,total_minor,currency,merchant_id FROM ledger_journals WHERE transaction_id=?").bind(tx.id).first();
  const journalId = existing?.id || makeId();
  if (existing && (existing.merchant_id !== tx.merchant_id || Number(existing.total_minor) !== Number(tx.amount_minor) || existing.currency !== tx.currency)) throw new Error("Existing ledger journal does not match the verified transaction");
  await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO ledger_accounts (merchant_id,account_code,account_name,account_type,currency) VALUES (?, 'merchant_bank_cash','Merchant bank / UPI account (external)', 'asset', ?)").bind(tx.merchant_id,tx.currency),
    env.DB.prepare("INSERT OR IGNORE INTO ledger_accounts (merchant_id,account_code,account_name,account_type,currency) VALUES (?, 'merchant_collection_clearing','Merchant collection clearing','liability',?)").bind(tx.merchant_id,tx.currency),
    env.DB.prepare("INSERT OR IGNORE INTO ledger_journals (id,merchant_id,transaction_id,source,evidence_type,evidence_reference_hash,currency,total_minor) VALUES (?,?,?,?,?,?,?,?)").bind(journalId,tx.merchant_id,tx.id,journal.source,journal.evidenceType,journal.evidenceReferenceHash,journal.currency,journal.amountMinor)
  ]);
  await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO ledger_entries (id,journal_id,merchant_id,account_code,currency,side,amount_minor) VALUES (?,?,?,'merchant_bank_cash',?,'debit',?)").bind(makeId(),journalId,tx.merchant_id,tx.currency,tx.amount_minor),
    env.DB.prepare("INSERT OR IGNORE INTO ledger_entries (id,journal_id,merchant_id,account_code,currency,side,amount_minor) VALUES (?,?,?,'merchant_collection_clearing',?,'credit',?)").bind(makeId(),journalId,tx.merchant_id,tx.currency,tx.amount_minor)
  ]);
  const rows = await env.DB.prepare("SELECT account_code,side,amount_minor FROM ledger_entries WHERE journal_id=? AND merchant_id=? ORDER BY account_code").bind(journalId,tx.merchant_id).all();
  if (!isBalancedJournal(rows.results || []) || (rows.results || []).length !== 2 || (rows.results || []).some(row => Number(row.amount_minor) !== Number(tx.amount_minor))) throw new Error("Ledger journal is incomplete or unbalanced");
  return { journal_id: journalId, posted: true, already_posted: Boolean(existing), total_minor: Number(tx.amount_minor), currency: tx.currency };
}
async function runLedgerRepair(env) {
  const rows = await env.DB.prepare("SELECT t.id,t.verification_source,v.evidence_hash FROM transactions t JOIN verification_attempts v ON v.transaction_id=t.id AND v.outcome='verified' AND v.evidence_hash IS NOT NULL WHERE t.status='verified' AND NOT EXISTS (SELECT 1 FROM ledger_journals j WHERE j.transaction_id=t.id) ORDER BY t.verified_at ASC LIMIT 50").all();
  let posted = 0, failed = 0;
  for (const row of rows.results || []) {
    try { await postMerchantCollectionLedger(env,row.id,row.verification_source || "verified_provider_evidence",row.evidence_hash); posted++; }
    catch (error) {
      failed++;
      await env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,actor,action,resource_type,resource_id,metadata_json) SELECT ?,merchant_id,'system','ledger.posting_retry_failed','transaction',?,? FROM transactions WHERE id=?")
        .bind(makeId(),row.id,JSON.stringify({reason:String(error?.message || "ledger_post_failed").slice(0,180)}),row.id).run();
    }
  }
  return { checked: rows.results?.length || 0, posted, failed };
}
async function deliverWebhookBatch(env) {
  const maxAttempts = 8;
  const batch = await env.DB.prepare(
    "SELECT d.id AS delivery_id,d.event_type,d.attempts,t.id AS transaction_id,t.merchant_id,t.amount_minor,t.currency,t.status,t.payment_link_id,t.created_at AS transaction_created,e.id AS endpoint_id,e.url,e.secret_encrypted FROM webhook_deliveries d JOIN webhook_endpoints e ON e.id=d.endpoint_id JOIN transactions t ON t.id=d.transaction_id WHERE d.status='queued' AND (d.next_attempt_at IS NULL OR d.next_attempt_at <= datetime('now')) AND e.enabled=1 AND d.attempts < ? ORDER BY d.created_at ASC LIMIT 20"
  ).bind(maxAttempts).all();
  const allowedHosts = (env.WEBHOOK_ALLOWED_HOSTS || "").split(",").map(x => x.trim().toLowerCase()).filter(Boolean);
  for (const item of batch.results || []) {
    const attempt = item.attempts + 1;
    let responseCode = null;
    let delivered = false;
    try {
      const target = new URL(item.url);
      if (target.protocol !== "https:" || target.username || target.password || (target.port && target.port !== "443") || !allowedHosts.includes(target.hostname.toLowerCase())) {
        throw new Error("Webhook destination is not on the configured HTTPS host allowlist");
      }
      const secret = await decryptSecret(item.secret_encrypted, env.WEBHOOK_ENCRYPTION_KEY);
      const timestamp = Math.floor(Date.now() / 1000).toString();
      const event = {
        id: item.delivery_id,
        type: item.event_type,
        created_at: item.transaction_created,
        data: {
          transaction_id: item.transaction_id,
          merchant_id: item.merchant_id,
          payment_link_id: item.payment_link_id,
          amount_minor: item.amount_minor,
          currency: item.currency,
          status: item.status
        }
      };
      const body = JSON.stringify(event);
      const signature = await signWebhook(secret, timestamp, body);
      const response = await fetch(target.toString(), {
        method: "POST",
        redirect: "manual",
        headers: {
          "content-type": "application/json",
          "user-agent": "PAYNEX-Webhooks/1.0",
          "x-paynex-event": item.event_type,
          "x-paynex-delivery": item.delivery_id,
          "x-paynex-timestamp": timestamp,
          "x-paynex-signature": "v1=" + signature
        },
        body,
        signal: AbortSignal.timeout(10000)
      });
      responseCode = response.status;
      delivered = response.status >= 200 && response.status < 300;
    } catch {
      delivered = false;
    }
    if (delivered) {
      await env.DB.prepare("UPDATE webhook_deliveries SET status='delivered',attempts=?,last_response_code=?,next_attempt_at=NULL WHERE id=? AND status='queued'")
        .bind(attempt, responseCode, item.delivery_id).run();
    } else if (attempt >= maxAttempts) {
      await env.DB.prepare("UPDATE webhook_deliveries SET status='failed',attempts=?,last_response_code=?,next_attempt_at=NULL WHERE id=? AND status='queued'")
        .bind(attempt, responseCode, item.delivery_id).run();
    } else {
      const delaySeconds = Math.min(3600, 30 * (2 ** (attempt - 1)));
      await env.DB.prepare("UPDATE webhook_deliveries SET attempts=?,last_response_code=?,next_attempt_at=datetime('now', ?) WHERE id=? AND status='queued'")
        .bind(attempt, responseCode, "+" + delaySeconds + " seconds", item.delivery_id).run();
    }
  }
}


function getPaytmConfig(env) {
  return { mid: env.PAYTM_MID || "", merchantKey: env.PAYTM_MERCHANT_KEY || "", environment: env.PAYTM_ENVIRONMENT || "staging", websiteName: env.PAYTM_WEBSITE_NAME || "" };
}
async function resolvePaytmReconciliation(env, transactionId, note) {
  const result = await env.DB.prepare("UPDATE reconciliation_cases SET status='resolved',resolution_note=?,last_checked_at=datetime('now'),updated_at=datetime('now') WHERE transaction_id=? AND status IN ('open','investigating')").bind(note, transactionId).run();
  const flags = await env.DB.prepare("UPDATE transaction_risk_flags SET status='reviewed' WHERE transaction_id=? AND flag_code='payment_confirmation_delayed' AND status='open'").bind(transactionId).run();
  if (result.meta?.changes || flags.meta?.changes) {
    await env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,actor,action,resource_type,resource_id,metadata_json) SELECT ?,merchant_id,'provider','reconciliation.auto_resolved','transaction',?,? FROM transactions WHERE id=?")
      .bind(makeId(), transactionId, JSON.stringify({note,source:'paytm_v3_order_status'}), transactionId).run();
  }
}

async function appendBillingJournal(env, eventKey, merchantId, currency, lines, metadata = {}, extraStatements = []) {
  const prior = await env.DB.prepare("SELECT entry_hash FROM billing_journal_entries WHERE event_key=?").bind(eventKey).first();
  if (prior) { if(extraStatements.length) await env.DB.batch(extraStatements); return { appended:false, duplicate:true, entry_hash:prior.entry_hash }; }
  const debit = lines.reduce((n,x)=>n+Number(x.debit_minor||0),0);
  const credit = lines.reduce((n,x)=>n+Number(x.credit_minor||0),0);
  if (!Number.isSafeInteger(debit) || debit<1 || debit!==credit || !lines.length) throw new Error("Billing journal must balance exactly");
  const state = await env.DB.prepare("SELECT last_hash FROM billing_journal_state WHERE id=1").first();
  if (!state?.last_hash) throw new Error("Billing journal chain state is unavailable");
  const payload = {event_key:eventKey,merchant_id:merchantId,currency,metadata,lines};
  const payloadJson = JSON.stringify(payload);
  const entryHash = await sha256(state.last_hash + "." + payloadJson);
  const entryId = makeId();
  const statements = [
    env.DB.prepare("INSERT INTO billing_journal_entries (id,event_key,previous_hash,entry_hash,payload_json) VALUES (?,?,?,?,?)").bind(entryId,eventKey,state.last_hash,entryHash,payloadJson),
    ...lines.map(line=>env.DB.prepare("INSERT INTO billing_journal_lines (id,entry_id,merchant_id,account_code,debit_minor,credit_minor,currency) VALUES (?,?,?,?,?,?,?)").bind(makeId(),entryId,merchantId,line.account_code,Number(line.debit_minor||0),Number(line.credit_minor||0),currency)),
    env.DB.prepare("UPDATE billing_journal_state SET last_hash=? WHERE id=1 AND last_hash=?").bind(entryHash,state.last_hash)
  ];
  await env.DB.batch(statements);
  return {appended:true,entry_hash:entryHash};
}

async function recordCommissionAccrual(env, transactionId) {
  // Separate-invoice accrual only. Provider split remains unavailable until Phase 3.
  const settings = await env.DB.prepare("SELECT commission_basis_points,commission_collection_mode FROM platform_commercial_settings WHERE id=1").first();
  const rate = Number(settings?.commission_basis_points || 0);
  if (settings?.commission_collection_mode !== "separate_invoice" || ![100,200].includes(rate)) return { accrued:false, reason:"collection_not_configured_for_invoicing" };
  const tx = await env.DB.prepare("SELECT id,merchant_id,amount_minor,currency,status FROM transactions WHERE id=?").bind(transactionId).first();
  if (!tx || tx.status !== "verified") throw new Error("Only verified transactions can accrue a commission");
  const feeMinor = Math.floor((Number(tx.amount_minor) * rate + 5000) / 10000);
  if (!Number.isSafeInteger(feeMinor) || feeMinor < 1) return { accrued:false, reason:"fee_below_one_minor_unit" };
  const existing = await env.DB.prepare("SELECT id FROM commission_ledger WHERE transaction_id=?").bind(tx.id).first();
  const extra = existing ? [] : [env.DB.prepare("INSERT OR IGNORE INTO commission_ledger (id,merchant_id,transaction_id,gross_amount_minor,commission_basis_points,commission_amount_minor,currency,collection_mode,status) VALUES (?,?,?,?,?,?,?,'separate_invoice','pending')")
    .bind(makeId(),tx.merchant_id,tx.id,tx.amount_minor,rate,feeMinor,tx.currency)];
  await appendBillingJournal(env,"commission-accrual:"+tx.id,tx.merchant_id,tx.currency,[
    {account_code:"commission_receivable",debit_minor:feeMinor,credit_minor:0},
    {account_code:"fee_revenue",debit_minor:0,credit_minor:feeMinor}
  ],{transaction_id:tx.id,gross_amount_minor:tx.amount_minor,commission_basis_points:rate},extra);
  return { accrued:!existing, duplicate:Boolean(existing), fee_amount_minor:feeMinor, currency:tx.currency };
}

async function reverseCommissionAccrual(env, transactionId) {
  const ledger=await env.DB.prepare("SELECT id,merchant_id,commission_amount_minor,currency,status FROM commission_ledger WHERE transaction_id=?").bind(transactionId).first();
  if(!ledger || ledger.status==="failed") return {reversed:false,reason:"no_reversible_accrual"};
  if(ledger.status==="waived"){
    await appendBillingJournal(env,"commission-reversal:"+transactionId,ledger.merchant_id,ledger.currency,[{account_code:"fee_revenue",debit_minor:ledger.commission_amount_minor,credit_minor:0},{account_code:"commission_receivable",debit_minor:0,credit_minor:ledger.commission_amount_minor}],{transaction_id:transactionId,reason:"provider_confirmed_full_refund"});
    return {reversed:true,duplicate:true,amount_minor:ledger.commission_amount_minor,currency:ledger.currency};
  }
  if(ledger.status==="collected"){
    await env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,actor,action,resource_type,resource_id,metadata_json) VALUES (?,?,'provider','billing.refund_after_invoice_paid_review','commission',?,?)").bind(makeId(),ledger.merchant_id,ledger.id,JSON.stringify({transaction_id:transactionId,commission_amount_minor:ledger.commission_amount_minor,requires_manual_credit_note:true})).run();
    return {reversed:false,requires_manual_credit_note:true};
  }
  if(ledger.status==="invoiced"){
    const item=await env.DB.prepare("SELECT x.id,x.invoice_id,CASE WHEN c.invoice_item_id IS NULL THEN 'active' ELSE 'credited' END AS item_status,i.status AS invoice_status,i.subtotal_minor FROM billing_invoice_items x JOIN billing_invoices i ON i.id=x.invoice_id LEFT JOIN billing_invoice_item_credits c ON c.invoice_item_id=x.id WHERE x.commission_ledger_id=?").bind(ledger.id).first();
    if(item?.invoice_status==="paid"){
      await env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,actor,action,resource_type,resource_id,metadata_json) VALUES (?,?,'provider','billing.refund_after_invoice_paid_review','commission',?,?)").bind(makeId(),ledger.merchant_id,ledger.id,JSON.stringify({transaction_id:transactionId,commission_amount_minor:ledger.commission_amount_minor,invoice_id:item.invoice_id,requires_manual_credit_note:true})).run();
      return {reversed:false,requires_manual_credit_note:true};
    }
    if(item?.invoice_status==="open" && item.item_status==="active"){
      const adjusted=await env.DB.batch([
        env.DB.prepare("UPDATE billing_invoices SET subtotal_minor=CASE WHEN subtotal_minor-?<=0 THEN subtotal_minor ELSE subtotal_minor-? END,status=CASE WHEN subtotal_minor-?<=0 THEN 'void' ELSE status END,updated_at=datetime('now') WHERE id=? AND status='open' AND EXISTS (SELECT 1 FROM billing_invoice_items x WHERE x.id=? AND NOT EXISTS (SELECT 1 FROM billing_invoice_item_credits c WHERE c.invoice_item_id=x.id))").bind(ledger.commission_amount_minor,ledger.commission_amount_minor,ledger.commission_amount_minor,item.invoice_id,item.id),
        env.DB.prepare("INSERT OR IGNORE INTO billing_invoice_item_credits (invoice_item_id,reason) VALUES (?,'provider_confirmed_full_refund')").bind(item.id)
      ]);
      if(adjusted[0]?.meta?.changes!==1) return {reversed:false,requires_manual_credit_note:true};
    }
  }
  await env.DB.prepare("UPDATE commission_ledger SET status='waived',updated_at=datetime('now') WHERE id=? AND status IN ('pending','invoiced')").bind(ledger.id).run();
  await appendBillingJournal(env,"commission-reversal:"+transactionId,ledger.merchant_id,ledger.currency,[
    {account_code:"fee_revenue",debit_minor:ledger.commission_amount_minor,credit_minor:0},
    {account_code:"commission_receivable",debit_minor:0,credit_minor:ledger.commission_amount_minor}
  ],{transaction_id:transactionId,reason:"provider_confirmed_full_refund"});
  return {reversed:true,amount_minor:ledger.commission_amount_minor,currency:ledger.currency};
}

async function generateCommissionInvoices(env, periodStart, periodEnd, dueDays = 7) {
  const groups = await env.DB.prepare("SELECT c.merchant_id,c.currency FROM commission_ledger c JOIN transactions t ON t.id=c.transaction_id WHERE c.status='pending' AND t.status='verified' AND date(c.created_at)>=date(?) AND date(c.created_at)<=date(?) GROUP BY c.merchant_id,c.currency").bind(periodStart,periodEnd).all();
  const generated=[];
  for (const group of groups.results||[]) {
    const rows=await env.DB.prepare("SELECT c.id,c.commission_amount_minor FROM commission_ledger c JOIN transactions t ON t.id=c.transaction_id WHERE c.merchant_id=? AND c.currency=? AND c.status='pending' AND t.status='verified' AND date(c.created_at)>=date(?) AND date(c.created_at)<=date(?) ORDER BY c.created_at,c.id").bind(group.merchant_id,group.currency,periodStart,periodEnd).all();
    const items=rows.results||[];
    const total=items.reduce((sum,item)=>sum+Number(item.commission_amount_minor||0),0);
    if(!items.length || !Number.isSafeInteger(total) || total<1) continue;
    const invoiceId=makeId();
    const dueAt=new Date(Date.now()+dueDays*86400000).toISOString().slice(0,10);
    const statements=[
      env.DB.prepare("INSERT OR IGNORE INTO billing_invoices (id,merchant_id,period_start,period_end,subtotal_minor,currency,status,due_at) VALUES (?,?,?,?,?,?,'open',?)").bind(invoiceId,group.merchant_id,periodStart,periodEnd,total,group.currency,dueAt),
      ...items.flatMap(item=>[
        env.DB.prepare("INSERT INTO billing_invoice_items (id,invoice_id,commission_ledger_id,amount_minor) VALUES (?,?,?,?)").bind(makeId(),invoiceId,item.id,item.commission_amount_minor),
        env.DB.prepare("UPDATE commission_ledger SET status='invoiced',updated_at=datetime('now') WHERE id=? AND status='pending'").bind(item.id)
      ]),
      env.DB.prepare("INSERT INTO audit_logs (id,actor,action,resource_type,resource_id,metadata_json) VALUES (?,'system','billing.invoice_generated','billing_invoice',?,?)").bind(makeId(),invoiceId,JSON.stringify({merchant_id:group.merchant_id,period_start:periodStart,period_end:periodEnd,subtotal_minor:total,currency:group.currency}))
    ];
    try {
      await env.DB.batch(statements);
      generated.push({invoice_id:invoiceId,merchant_id:group.merchant_id,amount_minor:total,currency:group.currency});
    } catch {
      // A unique period invoice already exists or the batch failed; keep ledger entries pending for reconciliation.
    }
  }
  return generated;
}

async function applyPaytmStatus(env, tx) {
  const config = getPaytmConfig(env);
  const result = await fetchPaytmPaymentStatus({ ...config, orderId: tx.provider_order_id, expectedAmountMinor: Number(tx.amount_minor) });
  const evidenceHash = await sha256(JSON.stringify(result.evidence || result));
  if (result.status === "succeeded") {
    const changed = await env.DB.prepare("UPDATE transactions SET status='verified',method='paytm_pg',provider_reference=?,verification_source='paytm_v3_order_status',verified_at=datetime('now'),updated_at=datetime('now') WHERE id=? AND status='pending' AND provider_code='paytm' AND provider_order_id=? AND amount_minor=? AND currency='INR'")
      .bind(result.providerTransactionId, tx.id, tx.provider_order_id, tx.amount_minor).run();
    if (changed.meta?.changes === 1) {
      await env.DB.prepare("INSERT INTO verification_attempts (id,transaction_id,provider,attempt_type,outcome,provider_reference,evidence_hash,reason_code) VALUES (?,?,'paytm','status_api','verified',?,?,?)").bind(makeId(), tx.id, result.providerTransactionId, evidenceHash, 'paytm_txn_success_amount_order_mid_checksum_verified').run();
      await env.DB.prepare("INSERT OR IGNORE INTO provider_events (provider,provider_event_id,transaction_id) VALUES ('paytm',?,?)").bind('status:' + tx.provider_order_id + ':' + result.providerTransactionId, tx.id).run();
      await resolvePaytmReconciliation(env, tx.id, "Automatically resolved after Paytm confirmed successful payment.");
      await recordCommissionAccrual(env, tx.id);
      await postMerchantCollectionLedger(env, tx.id, "paytm_v3_order_status", evidenceHash);
      const fulfillment = await fulfillVerifiedTransaction(env, tx.id);
      await enqueueVerifiedTransactionEvent(env, tx.id, "payment.succeeded");
      await env.DB.prepare("UPDATE provider_health SET last_success_at=datetime('now'),consecutive_errors=0,updated_at=datetime('now') WHERE provider='paytm'").run();
      return { status: 'verified', fulfillment };
    }
    const current = await env.DB.prepare("SELECT status,provider_reference FROM transactions WHERE id=?").bind(tx.id).first();
    if (current?.status === 'verified' && current.provider_reference === result.providerTransactionId) return { status: 'verified', duplicate: true };
    await env.DB.prepare("INSERT INTO verification_attempts (id,transaction_id,provider,attempt_type,outcome,evidence_hash,reason_code) VALUES (?,?,'paytm','status_api','mismatch',?,?)").bind(makeId(), tx.id, evidenceHash, 'transaction_state_changed_before_verification').run();
    return { status: 'pending', reason: 'transaction_state_changed' };
  }
  if (result.status === "failed") {
    await env.DB.prepare("UPDATE transactions SET status='failed',verification_source='paytm_v3_order_status',updated_at=datetime('now') WHERE id=? AND status='pending' AND provider_code='paytm' AND provider_order_id=?").bind(tx.id, tx.provider_order_id).run();
    await env.DB.prepare("INSERT INTO verification_attempts (id,transaction_id,provider,attempt_type,outcome,evidence_hash,reason_code) VALUES (?,?,'paytm','status_api','rejected',?,?)").bind(makeId(), tx.id, evidenceHash, 'paytm_txn_failure').run();
    await env.DB.prepare("INSERT OR IGNORE INTO provider_events (provider,provider_event_id,transaction_id) VALUES ('paytm',?,?)").bind('failed:' + tx.provider_order_id, tx.id).run();
    await resolvePaytmReconciliation(env, tx.id, "Automatically resolved after Paytm confirmed final transaction failure.");
    await enqueueVerifiedTransactionEvent(env, tx.id, "payment.failed");
    return { status: 'failed' };
  }
  await env.DB.prepare("INSERT INTO verification_attempts (id,transaction_id,provider,attempt_type,outcome,evidence_hash,reason_code) VALUES (?,?,'paytm','status_api','pending',?,?)").bind(makeId(), tx.id, evidenceHash, 'paytm_status_not_final').run();
  return { status: 'pending' };
}
async function pollPaytmPendingTransactions(env) {
  if (!env.PAYTM_MID || !env.PAYTM_MERCHANT_KEY) return { checked: 0 };
  const rows = await env.DB.prepare("SELECT t.id,t.amount_minor,t.currency,t.provider_order_id FROM transactions t WHERE t.provider_code='paytm' AND t.status='pending' AND t.provider_order_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM verification_attempts v WHERE v.transaction_id=t.id AND v.attempt_type='status_api' AND v.created_at>datetime('now','-45 seconds')) ORDER BY t.created_at ASC LIMIT 20").all();
  let checked = 0;
  for (const tx of rows.results || []) {
    checked++;
    try { await applyPaytmStatus(env, tx); }
    catch (error) {
      await env.DB.prepare("INSERT INTO verification_attempts (id,transaction_id,provider,attempt_type,outcome,reason_code) VALUES (?,?,'paytm','status_api','error',?)").bind(makeId(), tx.id, String(error?.message || 'paytm_status_error').slice(0,180)).run();
      await env.DB.prepare("UPDATE provider_health SET last_error_at=datetime('now'),consecutive_errors=consecutive_errors+1,updated_at=datetime('now') WHERE provider='paytm'").run();
    }
  }
  return { checked };
}

async function runVerificationMonitor(env) {
  // Query the provider's authoritative status before opening delayed-payment cases.
  await pollPaytmPendingTransactions(env);
  // A stale pending transaction is a reconciliation signal, never proof of payment.
  const stale = await env.DB.prepare(
    "SELECT t.id,t.merchant_id,t.method,t.provider_code FROM transactions t WHERE t.status='pending' AND t.created_at <= datetime('now','-5 minutes') AND NOT EXISTS (SELECT 1 FROM reconciliation_cases c WHERE c.transaction_id=t.id) ORDER BY t.created_at ASC LIMIT 100"
  ).all();
  for (const tx of stale.results || []) {
    const providerCode = String(tx.provider_code || '').toLowerCase();
    const provider = ['paytm','phonepe','cashfree'].includes(providerCode) ? providerCode : 'unassigned';
    await env.DB.batch([
      env.DB.prepare("INSERT OR IGNORE INTO reconciliation_cases (id,transaction_id,merchant_id,provider,reason_code,status) VALUES (?,?,?,?,?,'open')")
        .bind(makeId(), tx.id, tx.merchant_id, provider, 'pending_confirmation_timeout'),
      env.DB.prepare("INSERT INTO verification_attempts (id,transaction_id,provider,attempt_type,outcome,reason_code) VALUES (?,?,?,'reconciliation','pending','authoritative_provider_status_not_configured')")
        .bind(makeId(), tx.id, provider),
      env.DB.prepare("INSERT OR IGNORE INTO transaction_risk_flags (id,transaction_id,flag_code,severity,details_json) VALUES (?,?,?,'medium',?)")
        .bind(makeId(), tx.id, 'payment_confirmation_delayed', JSON.stringify({ age_minutes: 5, provider, action: 'await_authoritative_provider_confirmation' }))
    ]);
  }
  return { stale_pending_detected: stale.results?.length || 0 };
}

function corsOrigin(request, env) {
  const origin = request.headers.get("origin") || "*";
  const configured = (env.CORS_ORIGIN || "").split(",").map(x => x.trim()).filter(Boolean);
  return origin && configured.includes(origin) ? origin : "null";
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/auth/")) {
      try {
        const auth = createPaynexAuth(env);
        return await auth.handler(request);
      } catch (error) {
        // Do not expose secrets or provider configuration values in responses.
        return json({ error: "Authentication service is not configured", detail: String(error?.message || "auth_unavailable").slice(0, 180) }, 503);
      }
    }
    const origin = corsOrigin(request, env);
    if (request.method === "GET" && url.pathname === "/api/config") {
      return json({ auth: { google: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET), emailPassword: Boolean(env.RESEND_FROM_EMAIL) }, environment: String(env.APP_ENV || "unknown"), capabilities: getPhaseCapabilitySnapshot() }, 200, "*");
    }
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "access-control-allow-origin": origin,
          "access-control-allow-methods": "GET,POST,OPTIONS",
          "access-control-allow-headers": "content-type,authorization,x-api-key,idempotency-key",
          "access-control-max-age": "600",
          "vary": "Origin"
        }
      });
    }
    if (request.method === "GET" && ["/admin", "/admin/", "/admin.html"].includes(url.pathname) && env.ASSETS) {
      const assetUrl = new URL("/admin.html", request.url);
      return env.ASSETS.fetch(new Request(assetUrl, request));
    }
    if (request.method === "GET" && ["/", "/dashboard", "/dashboard/"].includes(url.pathname) && env.ASSETS) {
      const assetUrl = new URL("/index.html", request.url);
      return env.ASSETS.fetch(new Request(assetUrl, request));
    }
    if (url.pathname.startsWith("/api/")) {
      const rate = await enforceRateLimit(env, request, url);
      if (rate.unavailable && url.pathname === "/api/admin/key-login") {
        return json({ error: "Admin login rate limiter is temporarily unavailable. Try again shortly." }, 503, origin);
      }
      if (rate.limited) {
        return new Response(JSON.stringify({ error: "Rate limit exceeded", retry_after_seconds: rate.retryAfter }), {
          status: 429,
          headers: {
            "content-type": "application/json; charset=utf-8",
            "retry-after": String(rate.retryAfter || 60),
            "cache-control": "no-store",
            "access-control-allow-origin": origin,
            "vary": "Origin"
          }
        });
      }
    }
    if (request.method === "POST" && url.pathname === "/api/admin/key-login") {
      if (!sameOriginAdminRequest(request, url)) return json({ error: "A same-origin request is required." }, 403, origin);
      const configured = String(env.ADMIN_ACCESS_KEY || "");
      if (!/^[0-9a-f]{64}$/i.test(configured)) return json({ error: "Admin secret-key login is not configured. Set ADMIN_ACCESS_KEY as a Worker secret containing exactly 64 hexadecimal characters (32 bytes)." }, 503, origin);
      const rawBody = await request.text();
      if (rawBody.length > 4096) return json({ error: "Invalid request." }, 413, origin);
      let body;
      try { body = JSON.parse(rawBody); } catch { body = null; }
      const candidate = typeof body?.key === "string" ? body.key.trim() : "";
      if (!/^[0-9a-f]{64}$/i.test(candidate) || !(await secretMatches(candidate, configured))) {
        return json({ error: "Invalid admin secret key." }, 401, origin);
      }
      const expires = Math.floor(Date.now() / 1000) + ADMIN_KEY_SESSION_SECONDS;
      const nonce = crypto.randomUUID();
      const payload = expires + "." + nonce;
      const signature = await signAdminKeySession(payload, configured);
      const response = json({ authenticated: true, auth_method: "secret_key", expires_in: ADMIN_KEY_SESSION_SECONDS }, 200, origin);
      response.headers.append("set-cookie", adminKeyCookie(payload + "." + signature, ADMIN_KEY_SESSION_SECONDS));
      return response;
    }
    if (request.method === "POST" && url.pathname === "/api/admin/key-logout") {
      if (!sameOriginAdminRequest(request, url)) return json({ error: "A same-origin request is required." }, 403, origin);
      const response = json({ ok: true }, 200, origin);
      response.headers.append("set-cookie", adminKeyCookie("", 0));
      return response;
    }
    try {
      if (request.method === "POST" && url.pathname === "/api/applications") {
        const applicant = await getVerifiedSession(request, env);
        if (!applicant) return json({ error: "A verified PAYNEX account session is required" }, 401, origin);
        const body = await request.json().catch(() => ({}));
        const businessName = String(body.business_name || "").trim().slice(0, 100);
        const businessType = String(body.business_type || "").trim().slice(0, 80);
        const website = String(body.website || "").trim().slice(0, 500) || null;
        const country = String(body.country || "India").trim().slice(0, 60);
        const monthlyVolume = String(body.monthly_volume || "Below ₹1 lakh").trim().slice(0, 80);
        const useCase = String(body.use_case || "").trim().slice(0, 2000);
        if (businessName.length < 2 || businessType.length < 2 || useCase.length < 10) {
          return json({ error: "Business name, business type and a payment use case of at least 10 characters are required" }, 400, origin);
        }
        if (website && (!/^https:\/\//i.test(website) || website.length > 500)) {
          return json({ error: "Website must be a valid HTTPS URL" }, 400, origin);
        }
        const existing = await env.DB.prepare(
          "SELECT id,status FROM gateway_applications WHERE lower(applicant_email)=? AND status IN ('submitted','under_review','more_info_required') ORDER BY created_at DESC LIMIT 1"
        ).bind(applicant.email).first();
        if (existing) return json({ error: "You already have an application awaiting review", application_id: existing.id, status: existing.status }, 409, origin);
        const id = makeId();
        await env.DB.prepare(
          "INSERT INTO gateway_applications (id,applicant_email,applicant_name,business_name,business_type,website,country,monthly_volume,use_case,status) VALUES (?,?,?,?,?,?,?,?,?,'submitted')"
        ).bind(id, applicant.email, applicant.name, businessName, businessType, website, country, monthlyVolume, useCase).run();
        await env.DB.prepare(
          "INSERT INTO audit_logs (id,merchant_id,actor,action,resource_type,resource_id,metadata_json) VALUES (?,NULL,?,'gateway_application.submitted','gateway_application',?,?)"
        ).bind(makeId(), applicant.email, id, JSON.stringify({ business_name: businessName })).run();
        return json({ application: { id, status: "submitted", business_name: businessName, created_at: new Date().toISOString() } }, 201, origin);
      }
      if (request.method === "GET" && url.pathname === "/api/merchant/applications") {
        const applicant = await getVerifiedSession(request, env);
        if (!applicant) return json({ error: "A verified PAYNEX account session is required" }, 401, origin);
        const rows = await env.DB.prepare(
          "SELECT id,business_name,business_type,website,country,monthly_volume,use_case,status,gateway_status,review_note,created_at,updated_at FROM gateway_applications WHERE lower(applicant_email)=? ORDER BY created_at DESC LIMIT 50"
        ).bind(applicant.email).all();
        return json({ applications: rows.results || [] }, 200, origin);
      }
      if (url.pathname.startsWith("/api/admin/")) {
        const adminAuth = await authenticateAdmin(request, env);
        if (!adminAuth.ok) return json({ error: adminAuth.error }, adminAuth.status, origin);
        const limitedAccessRoute = url.pathname.match(/^\/api\/admin\/merchants\/([0-9a-f-]{36})\/limited-access$/i);
        if (request.method === "POST" && limitedAccessRoute) {
          const merchantId = limitedAccessRoute[1];
          const body = await request.json().catch(() => ({}));
          const action = String(body.action || "");
          const reason = String(body.reason || "").trim().slice(0, 1000);
          if (!["grant","revoke"].includes(action)) return json({error:"action must be grant or revoke"},400,origin);
          if (reason.length < 5) return json({error:"A reason of at least 5 characters is required"},400,origin);
          const merchant = await env.DB.prepare("SELECT id,status FROM merchants WHERE id=?").bind(merchantId).first();
          if (!merchant) return json({error:"Merchant not found"},404,origin);
          if (merchant.status === "suspended") return json({error:"Suspended merchants cannot receive limited access"},409,origin);
          if (action === "grant") {
            await env.DB.prepare("INSERT INTO merchant_limited_access (merchant_id,granted_by,reason,granted_at,revoked_by,revoked_at) VALUES (?,?,?,datetime('now'),NULL,NULL) ON CONFLICT(merchant_id) DO UPDATE SET granted_by=excluded.granted_by,reason=excluded.reason,granted_at=datetime('now'),revoked_by=NULL,revoked_at=NULL").bind(merchantId,adminAuth.email,reason).run();
          } else {
            const active = await env.DB.prepare("SELECT merchant_id FROM merchant_limited_access WHERE merchant_id=? AND revoked_at IS NULL").bind(merchantId).first();
            if (!active) return json({error:"No active limited-access grant exists"},409,origin);
            await env.DB.prepare("UPDATE merchant_limited_access SET revoked_by=?,revoked_at=datetime('now') WHERE merchant_id=? AND revoked_at IS NULL").bind(adminAuth.email,merchantId).run();
          }
          await env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,actor,action,resource_type,resource_id,metadata_json) VALUES (?,?,?,?,?,?,?)").bind(makeId(),merchantId,adminAuth.email,"merchant.limited_access."+action,"merchant",merchantId,JSON.stringify({reason})).run();
          return json({merchant_id:merchantId,limited_access:action==="grant",action,note:"Limited workspace only. Live collection, live API keys and verified payment status remain disabled."},200,origin);
        }
      if (url.pathname.startsWith("/api/v1/limited/")) {
        const merchant = await authenticateLimitedMerchant(request,env);
        if (!merchant) return json({error:"A verified account with an active limited-access grant is required"},401,origin);
        if (request.method === "GET" && url.pathname === "/api/v1/limited/profile") {
          const workspace = await env.DB.prepare("SELECT display_name,description,support_email,updated_at FROM merchant_limited_workspace WHERE merchant_id=?").bind(merchant.id).first();
          const sandbox = await env.DB.prepare("SELECT id,merchant_reference,amount_minor,currency,payment_method,simulated_outcome,created_at FROM merchant_sandbox_checkouts WHERE merchant_id=? ORDER BY created_at DESC LIMIT 20").bind(merchant.id).all();
          return json({merchant:{id:merchant.id,business_name:merchant.business_name,email:merchant.email,live_status:merchant.status},workspace:workspace||null,sandbox_checkouts:sandbox.results||[],access_mode:"limited",capabilities:{dashboard:true,storefront_draft:true,sandbox_checkout:true,live_collection:false,live_api_keys:false,refunds:false,verified_ledger_posting:false},note:"This workspace is not live payment approval. Sandbox outcomes are simulated and never mark a live order paid."},200,origin);
        }
        if (request.method === "GET" && url.pathname === "/api/v1/limited/sandbox-checkouts") {
          const rows=await env.DB.prepare("SELECT id,merchant_reference,amount_minor,currency,payment_method,simulated_outcome,created_at FROM merchant_sandbox_checkouts WHERE merchant_id=? ORDER BY created_at DESC LIMIT 100").bind(merchant.id).all();
          return json({environment:"sandbox",checkouts:rows.results||[]},200,origin);
        }
        if (request.method === "POST" && url.pathname === "/api/v1/limited/sandbox-checkouts") {
          const body=await request.json().catch(()=>({}));
          const reference=String(body.merchant_reference||"").trim().slice(0,100);
          const amount=Number(body.amount_minor);
          const method=String(body.payment_method||"");
          const outcome=String(body.simulated_outcome||"pending");
          if(!/^[A-Za-z0-9._:-]{3,100}$/.test(reference)) return json({error:"merchant_reference must be 3-100 safe characters"},400,origin);
          if(!Number.isSafeInteger(amount)||amount<1||amount>100000000) return json({error:"amount_minor must be an integer between 1 and 100000000"},400,origin);
          if(!["upi_qr","upi_intent","card","netbanking","wallet"].includes(method)) return json({error:"Unsupported sandbox payment method"},400,origin);
          if(!["pending","success_simulated","failed_simulated"].includes(outcome)) return json({error:"Unsupported simulated outcome"},400,origin);
          const id=makeId();
          try {
            await env.DB.prepare("INSERT INTO merchant_sandbox_checkouts (id,merchant_id,merchant_reference,amount_minor,currency,payment_method,simulated_outcome,environment) VALUES (?,?,?,?,'INR',?,?,'sandbox')").bind(id,merchant.id,reference,amount,method,outcome).run();
          } catch {
            return json({error:"Reference already exists or sandbox record could not be saved"},409,origin);
          }
          await env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,actor,action,resource_type,resource_id,metadata_json) VALUES (?,?,?,'sandbox_checkout.created','sandbox_checkout',?,?)").bind(makeId(),merchant.id,merchant.email,id,JSON.stringify({amount_minor:amount,payment_method:method,simulated_outcome:outcome,environment:"sandbox"})).run();
          return json({id,merchant_reference:reference,amount_minor:amount,currency:"INR",payment_method:method,simulated_outcome:outcome,environment:"sandbox",note:"Simulation only. No money was requested or moved; no live order, transaction, subscription or ledger was changed."},201,origin);
        }
        if (request.method === "GET" && url.pathname === "/api/v1/limited/storefront") {
          const row = await env.DB.prepare("SELECT display_name,description,support_email,updated_at FROM merchant_limited_workspace WHERE merchant_id=?").bind(merchant.id).first();
          return json({storefront:row||{display_name:merchant.business_name,description:"",support_email:merchant.email},publish_mode:"draft_only"},200,origin);
        }
        if (request.method === "POST" && url.pathname === "/api/v1/limited/storefront") {
          const body = await request.json().catch(()=>({}));
          const displayName=String(body.display_name||merchant.business_name).trim().slice(0,100);
          const description=String(body.description||"").trim().slice(0,1000);
          const supportEmail=String(body.support_email||merchant.email).trim().toLowerCase().slice(0,254);
          if(displayName.length<2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(supportEmail)) return json({error:"A storefront name and valid support email are required"},400,origin);
          await env.DB.prepare("INSERT INTO merchant_limited_workspace (merchant_id,display_name,description,support_email,updated_at) VALUES (?,?,?,?,datetime('now')) ON CONFLICT(merchant_id) DO UPDATE SET display_name=excluded.display_name,description=excluded.description,support_email=excluded.support_email,updated_at=datetime('now')").bind(merchant.id,displayName,description,supportEmail).run();
          await env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,actor,action,resource_type,resource_id,metadata_json) VALUES (?,?,?,'limited_storefront.draft_updated','merchant',?,?)").bind(makeId(),merchant.id,merchant.email,merchant.id,JSON.stringify({display_name:displayName})).run();
          return json({saved:true,publish_mode:"draft_only",storefront:{display_name:displayName,description,support_email:supportEmail},note:"Saved as a draft. Public live payment collection is disabled."},200,origin);
        }
        return json({error:"This route is not available in limited access mode"},403,origin);
      }
        if (request.method === "GET" && url.pathname === "/api/admin/session") {
          return json({ authenticated: true, auth_method: adminAuth.authMethod || "google", email: adminAuth.authMethod === "google" ? adminAuth.email : undefined }, 200, origin);
        }
        if (request.method === "GET" && url.pathname === "/api/admin/applications") {
          const status = url.searchParams.get("status") || "submitted";
          const allowed = ["submitted","under_review","more_info_required","approved","rejected","all"];
          if (!allowed.includes(status)) return json({ error: "Invalid application status" }, 400, origin);
          const query = "SELECT id,applicant_email,applicant_name,business_name,business_type,website,country,monthly_volume,use_case,status,gateway_status,review_note,merchant_id,created_at,updated_at FROM gateway_applications " + (status === "all" ? "" : "WHERE status=? ") + "ORDER BY created_at DESC LIMIT 100";
          const rows = status === "all" ? await env.DB.prepare(query).all() : await env.DB.prepare(query).bind(status).all();
          return json({ applications: rows.results || [] }, 200, origin);
        }
        const applicationDecision = url.pathname.match(/^\/api\/admin\/applications\/([0-9a-f-]{36})\/decision$/i);
        if (request.method === "POST" && applicationDecision) {
          const [, applicationId] = applicationDecision;
          const body = await request.json().catch(() => ({}));
          const decision = String(body.decision || "");
          const note = String(body.note || "").trim().slice(0, 500);
          if (!["approved","rejected","more_info_required","under_review"].includes(decision)) {
            return json({ error: "Invalid application decision" }, 400, origin);
          }
          const application = await env.DB.prepare("SELECT * FROM gateway_applications WHERE id=?").bind(applicationId).first();
          if (!application) return json({ error: "Gateway application not found" }, 404, origin);
          if (["approved","rejected"].includes(application.status)) return json({ error: "Application has already received a final decision" }, 409, origin);
          let merchantId = application.merchant_id || null;
          if (decision === "approved") {
            const existingMerchant = await env.DB.prepare("SELECT id FROM merchants WHERE lower(email)=lower(?) LIMIT 1").bind(application.applicant_email).first();
            merchantId = existingMerchant?.id || makeId();
            if (!existingMerchant) {
              await env.DB.prepare("INSERT INTO merchants (id,business_name,email,currency,status) VALUES (?,?,?,'INR','pending')")
                .bind(merchantId, application.business_name, application.applicant_email).run();
            }
          }
          const nextGatewayStatus = decision === "approved" ? "provider_pending" : application.gateway_status;
          await env.DB.prepare(
            "UPDATE gateway_applications SET status=?,gateway_status=?,review_note=?,reviewed_by=?,merchant_id=?,updated_at=datetime('now') WHERE id=?"
          ).bind(decision, nextGatewayStatus, note || null, adminAuth.email, merchantId, applicationId).run();
          await env.DB.prepare(
            "INSERT INTO audit_logs (id,merchant_id,actor,action,resource_type,resource_id,metadata_json) VALUES (?,?,? ,?,'gateway_application',?,?)"
          ).bind(makeId(), merchantId, adminAuth.email, "gateway_application."+decision, applicationId, JSON.stringify({ note: note || null })).run();
          return json({ application_id: applicationId, status: decision, gateway_status: nextGatewayStatus, merchant_id: merchantId, merchant_access: decision === "approved" ? "pending_admin_approval" : null, api_key_issued: false }, 200, origin);
        }
        if (request.method === "GET" && url.pathname === "/api/admin/reconciliation") {
          const status = url.searchParams.get("status") || "open";
          if (!["open","investigating","resolved","ignored"].includes(status)) return json({error:"Invalid case status"},400,origin);
          const rows = await env.DB.prepare("SELECT c.id,c.transaction_id,c.merchant_id,m.business_name,c.provider,c.reason_code,c.status,c.last_checked_at,c.created_at,t.amount_minor,t.currency,t.method,t.created_at AS transaction_created FROM reconciliation_cases c JOIN merchants m ON m.id=c.merchant_id JOIN transactions t ON t.id=c.transaction_id WHERE c.status=? ORDER BY c.created_at ASC LIMIT 100").bind(status).all();
          return json({cases:rows.results || []},200,origin);
        }
        if (request.method === "GET" && url.pathname === "/api/admin/risk-flags") {
          const rows = await env.DB.prepare("SELECT f.id,f.transaction_id,f.flag_code,f.severity,f.details_json,f.status,f.created_at,t.merchant_id,m.business_name FROM transaction_risk_flags f JOIN transactions t ON t.id=f.transaction_id JOIN merchants m ON m.id=t.merchant_id WHERE f.status='open' ORDER BY CASE f.severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,f.created_at DESC LIMIT 100").all();
          return json({flags:rows.results || []},200,origin);
        }
        if (request.method === "GET" && url.pathname === "/api/admin/verification-attempts") {
          const transactionId = String(url.searchParams.get("transaction_id") || "");
          if (!/^[0-9a-f-]{36}$/i.test(transactionId)) return json({error:"A valid transaction_id is required"},400,origin);
          const rows = await env.DB.prepare("SELECT id,transaction_id,provider,attempt_type,outcome,provider_reference,evidence_hash,reason_code,created_at FROM verification_attempts WHERE transaction_id=? ORDER BY created_at DESC LIMIT 100").bind(transactionId).all();
          return json({attempts:rows.results || []},200,origin);
        }
        const reconciliationAction = url.pathname.match(/^\/api\/admin\/reconciliation\/([0-9a-f-]{36})\/(investigate|resolve|ignore)$/i);
        if (request.method === "POST" && reconciliationAction) {
          const [,caseId,action] = reconciliationAction;
          const body = await request.json().catch(()=>({}));
          const note = String(body.note || "").trim().slice(0,500);
          if (!note) return json({error:"A non-empty audit note is required"},400,origin);
          const next = action === "investigate" ? "investigating" : action === "resolve" ? "resolved" : "ignored";
          const changed = await env.DB.prepare("UPDATE reconciliation_cases SET status=?,resolution_note=?,last_checked_at=datetime('now'),updated_at=datetime('now') WHERE id=? AND status IN ('open','investigating')").bind(next,note,caseId).run();
          if (!changed.meta?.changes) return json({error:"Open reconciliation case not found or already closed"},409,origin);
          const item = await env.DB.prepare("SELECT merchant_id,transaction_id FROM reconciliation_cases WHERE id=?").bind(caseId).first();
          await env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,actor,action,resource_type,resource_id,metadata_json) VALUES (?,?,'admin',?,'reconciliation_case',?,?)").bind(makeId(),item.merchant_id,"reconciliation."+action,caseId,JSON.stringify({transaction_id:item.transaction_id,note})).run();
          return json({id:caseId,status:next},200,origin);
        }
        const riskAction = url.pathname.match(/^\/api\/admin\/risk-flags\/([0-9a-f-]{36})\/(review|dismiss)$/i);
        if (request.method === "POST" && riskAction) {
          const [,flagId,action] = riskAction;
          const body = await request.json().catch(()=>({}));
          const note = String(body.note || "").trim().slice(0,500);
          if (!note) return json({error:"A non-empty audit note is required"},400,origin);
          const next = action === "review" ? "reviewed" : "dismissed";
          const changed = await env.DB.prepare("UPDATE transaction_risk_flags SET status=? WHERE id=? AND status='open'").bind(next,flagId).run();
          if (!changed.meta?.changes) return json({error:"Open risk flag not found or already reviewed"},409,origin);
          const item = await env.DB.prepare("SELECT t.merchant_id,f.transaction_id FROM transaction_risk_flags f JOIN transactions t ON t.id=f.transaction_id WHERE f.id=?").bind(flagId).first();
          await env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,actor,action,resource_type,resource_id,metadata_json) VALUES (?,?,'admin',?,'risk_flag',?,?)").bind(makeId(),item.merchant_id,"risk_flag."+action,flagId,JSON.stringify({transaction_id:item.transaction_id,note})).run();
          return json({id:flagId,status:next},200,origin);
        }
        if (request.method === "POST" && url.pathname === "/api/admin/merchants") {
          const body = await request.json().catch(() => ({}));
          const businessName = String(body.business_name || "").trim().slice(0,100);
          const email = String(body.email || "").trim().toLowerCase().slice(0,254);
          const upiId = String(body.upi_id || "").trim().slice(0,256) || null;
          if (businessName.length < 2) return json({error:"Business name must contain at least 2 characters"},400,origin);
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({error:"A valid contact email is required"},400,origin);
          if (upiId && !/^[A-Za-z0-9._-]{2,128}@[A-Za-z0-9.-]{2,128}$/.test(upiId)) return json({error:"Invalid UPI ID"},400,origin);
          const existing = await env.DB.prepare("SELECT id FROM merchants WHERE lower(email)=lower(?) LIMIT 1").bind(email).first();
          if (existing) return json({error:"A merchant with this email already exists"},409,origin);
          const merchantId = makeId();
          await env.DB.prepare("INSERT INTO merchants (id,business_name,email,upi_id,currency,status) VALUES (?,?,?,?,'INR','pending')").bind(merchantId,businessName,email,upiId).run();
          await env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,actor,action,resource_type,resource_id,metadata_json) VALUES (?,?,'admin','merchant.created','merchant',?,?)").bind(makeId(),merchantId,merchantId,JSON.stringify({source:"admin_dashboard"})).run();
          return json({merchant_id:merchantId,business_name:businessName,email,status:"pending",next_step:"Admin approval is required before an API key is issued."},201,origin);
        }
        if (request.method === "GET" && url.pathname === "/api/admin/merchants") {
          const status = url.searchParams.get("status") || "pending";
          if (!["pending", "active", "suspended"].includes(status)) return json({ error: "Invalid merchant status" }, 400, origin);
          const rows = await env.DB.prepare(
            "SELECT m.id,m.business_name,m.email,m.upi_id,m.currency,m.status,m.created_at,(SELECT COUNT(*) FROM api_keys k WHERE k.merchant_id=m.id AND k.revoked_at IS NULL) AS active_key_count,EXISTS(SELECT 1 FROM merchant_limited_access a WHERE a.merchant_id=m.id AND a.revoked_at IS NULL) AS limited_access FROM merchants m WHERE m.status=? ORDER BY m.created_at DESC LIMIT 100"
          ).bind(status).all();
          return json({ merchants: rows.results || [] }, 200, origin);
        }
        const merchantReviewRoute = url.pathname.match(/^\/api\/admin\/merchants\/([0-9a-f-]{36})\/reviews$/i);
        if (request.method === "GET" && merchantReviewRoute) {
          const rows = await env.DB.prepare("SELECT id,review_type,status,reviewer_id,evidence_ref,notes,reviewed_at,created_at FROM merchant_review_records WHERE merchant_id=? ORDER BY created_at DESC").bind(merchantReviewRoute[1]).all();
          return json({reviews:rows.results || []},200,origin);
        }
        if (request.method === "POST" && merchantReviewRoute) {
          const body = await request.json().catch(() => ({}));
          const reviewType = String(body.review_type || "");
          const reviewStatus = String(body.status || "pending");
          if (!["identity","business","bank_ownership","risk"].includes(reviewType) || !["pending","approved","rejected","expired"].includes(reviewStatus)) return json({error:"Invalid review_type or status"},400,origin);
          const merchant = await env.DB.prepare("SELECT id,upi_id,upi_account_type FROM merchants WHERE id=?").bind(merchantReviewRoute[1]).first();
          if (!merchant) return json({error:"Merchant not found"},404,origin);
          if (reviewType === "bank_ownership" && reviewStatus === "approved" && (merchant.upi_account_type !== "business" || !merchant.upi_id)) return json({error:"Only a configured business UPI profile can pass bank ownership review"},409,origin);
          const id = makeId();
          await env.DB.prepare("INSERT INTO merchant_review_records (id,merchant_id,review_type,status,reviewer_id,evidence_ref,notes,reviewed_at) VALUES (?,?,?,?,?,?,?,CASE WHEN ? IN ('approved','rejected','expired') THEN datetime('now') ELSE NULL END)")
            .bind(id,merchant.id,reviewType,reviewStatus,adminAuth.email,String(body.evidence_ref||"").slice(0,500)||null,String(body.notes||"").slice(0,1000)||null,reviewStatus).run();
          if (reviewType === "bank_ownership") {
            await env.DB.prepare("UPDATE merchants SET upi_ownership_verified=CASE WHEN upi_account_type='business' AND upi_id IS NOT NULL AND ?='approved' THEN 1 ELSE 0 END WHERE id=?")
              .bind(reviewStatus,merchant.id).run();
          }
          await env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,actor,action,resource_type,resource_id,metadata_json) VALUES (?,? ,?,'merchant_review.created','merchant_review',?,?)")
            .bind(makeId(),merchant.id,adminAuth.email,id,JSON.stringify({review_type:reviewType,status:reviewStatus})).run();
          return json({id,merchant_id:merchant.id,review_type:reviewType,status:reviewStatus},201,origin);
        }
        const match = url.pathname.match(/^\/api\/admin\/merchants\/([0-9a-f-]{36})\/(approve|suspend|reactivate)$/i);
        if (request.method === "POST" && match) {
          const [, merchantId, action] = match;
          if (action === "approve") {
            const reviews = await env.DB.prepare("SELECT review_type,status FROM merchant_review_records WHERE merchant_id=? AND review_type IN ('identity','business','bank_ownership')").bind(merchantId).all();
            const approved = new Set((reviews.results || []).filter(x => x.status === "approved").map(x => x.review_type));
            if (!["identity","business","bank_ownership"].every(x => approved.has(x))) return json({error:"Merchant approval requires approved identity, business and bank ownership reviews.",required_reviews:["identity","business","bank_ownership"]},409,origin);
          }
          const nextStatus = action === "approve" || action === "reactivate" ? "active" : "suspended";
          const expectedStatus = action === "approve" ? "pending" : action === "suspend" ? "active" : "suspended";
          const updated = await env.DB.prepare("UPDATE merchants SET status=? WHERE id=? AND status=?")
            .bind(nextStatus, merchantId, expectedStatus).run();
          if (!updated.meta?.changes) return json({ error: "Merchant not found or status has changed" }, 409, origin);
          let issuedKey = null;
          if (action === "approve") {
            issuedKey = "pn_live_" + Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, "0")).join("");
            await env.DB.prepare("INSERT INTO api_keys (id,merchant_id,key_hash,label) VALUES (?,?,?,'Initial admin-approved key')")
              .bind(makeId(), merchantId, await sha256(issuedKey)).run();
          }
          await env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,actor,action,resource_type,resource_id) VALUES (?,?,'admin',?,'merchant',?)")
            .bind(makeId(), merchantId, "merchant." + action, merchantId).run();
          return json({ merchant_id: merchantId, status: nextStatus, ...(issuedKey ? { api_key: issuedKey, warning: "Copy this key now. It cannot be shown again." } : {}) }, 200, origin);
        }
        if (request.method === "POST" && url.pathname === "/api/admin/legacy-applications/import") {
          const rawBody = await request.text();
          if (rawBody.length > 1_000_000) return json({ error: "Legacy import file exceeds the 1 MB limit" }, 413, origin);
          const body = (() => { try { return JSON.parse(rawBody); } catch { return {}; } })();
          const items = Array.isArray(body) ? body : (body && typeof body === "object" ? body.applications : null);
          if (!Array.isArray(items) || items.length === 0) return json({ error: "A non-empty applications array is required" }, 400, origin);
          if (items.length > 500) return json({ error: "Import is limited to 500 applications per file" }, 413, origin);
          let imported = 0, skipped = 0, rejected = 0, merchantsCreated = 0;
          for (const item of items) {
            if (!item || typeof item !== "object") { rejected++; continue; }
            const legacyId = String(item.id || item.legacy_source_id || "").trim().slice(0, 120);
            const email = String(item.email || item.applicant_email || "").trim().toLowerCase().slice(0, 254);
            const businessName = String(item.businessName || item.business_name || "").trim().slice(0, 100);
            const businessType = String(item.businessType || item.business_type || "Legacy AppDeploy import").trim().slice(0, 80);
            const website = String(item.website || "").trim().slice(0, 500) || null;
            const country = String(item.country || "India").trim().slice(0, 60);
            const monthlyVolume = String(item.monthlyVolume || item.monthly_volume || "Not provided").trim().slice(0, 80);
            const useCase = String(item.useCase || item.use_case || "Imported from the legacy AppDeploy report; detailed payment use case was not included in the export.").trim().slice(0, 2000);
            if (!legacyId || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || businessName.length < 2) { rejected++; continue; }
            const existing = await env.DB.prepare("SELECT application_id FROM legacy_application_imports WHERE legacy_source_id=?").bind(legacyId).first();
            if (existing) { skipped++; continue; }
            const allowedStatuses = ["submitted","under_review","more_info_required","approved","rejected"];
            const candidateStatus = String(item.status || "submitted").toLowerCase();
            const status = allowedStatuses.includes(candidateStatus) ? candidateStatus : "submitted";
            const gatewayStatus = status === "approved" ? "provider_pending" : "not_configured";
            let merchantId = null;
            const existingMerchant = await env.DB.prepare("SELECT id FROM merchants WHERE lower(email)=lower(?) LIMIT 1").bind(email).first();
            if (existingMerchant) merchantId = existingMerchant.id;
            else if (status === "approved") {
              merchantId = makeId();
              await env.DB.prepare("INSERT INTO merchants (id,business_name,email,currency,status) VALUES (?,?,?,'INR','pending')").bind(merchantId,businessName,email).run();
              merchantsCreated++;
            }
            const applicantName = String(item.applicantName || item.applicant_name || "").trim().slice(0,100) || null;
            const reviewNote = String(item.reviewNote || item.review_note || "").trim().slice(0,500) || (status === "approved" ? "Imported as approved in legacy AppDeploy. Worker merchant access still requires separate manual approval." : null);
            const sourceDate = String(item.createdAt || item.created_at || "");
            const createdAt = sourceDate && !Number.isNaN(Date.parse(sourceDate)) ? new Date(sourceDate).toISOString() : new Date().toISOString();
            const id = makeId();
            await env.DB.prepare("INSERT INTO gateway_applications (id,applicant_email,applicant_name,business_name,business_type,website,country,monthly_volume,use_case,status,gateway_status,review_note,merchant_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
              .bind(id,email,applicantName,businessName,businessType,website,country,monthlyVolume,useCase,status,gatewayStatus,reviewNote,merchantId,createdAt,createdAt).run();
            await env.DB.prepare("INSERT INTO legacy_application_imports (legacy_source_id,application_id) VALUES (?,?)").bind(legacyId,id).run();
            await env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,actor,action,resource_type,resource_id,metadata_json) VALUES (?,?,?,'legacy_application.imported','gateway_application',?,?)")
              .bind(makeId(),merchantId,adminAuth.email,id,JSON.stringify({legacy_source_id:legacyId,legacy_status:status,api_key_issued:false})).run();
            imported++;
          }
          return json({ imported, skipped, rejected, merchants_created: merchantsCreated, api_keys_issued: 0, note: "Legacy application decisions were preserved; provider connection state was reset to pending/not configured for fresh verification, and no merchant API keys were issued. Approved legacy applications remain subject to separate Worker merchant approval." }, 200, origin);
        }
        if (request.method === "GET" && url.pathname === "/api/admin/overview") {
          const row = await env.DB.prepare(`SELECT
            (SELECT COUNT(*) FROM gateway_applications) AS applications_total,
            (SELECT COUNT(*) FROM gateway_applications WHERE status IN ('submitted','under_review','more_info_required')) AS applications_pending,
            (SELECT COUNT(*) FROM merchants WHERE status='pending') AS merchants_pending,
            (SELECT COUNT(*) FROM merchants WHERE status='active') AS merchants_active,
            (SELECT COUNT(*) FROM merchants WHERE status='suspended') AS merchants_suspended,
            (SELECT COUNT(*) FROM api_keys WHERE revoked_at IS NULL) AS active_api_keys,
            (SELECT COUNT(*) FROM refund_requests WHERE status='requested') AS refunds_pending,
            (SELECT COUNT(*) FROM reconciliation_cases WHERE status IN ('open','investigating')) AS reconciliation_open,
            (SELECT COUNT(*) FROM transaction_risk_flags WHERE status='open') AS risk_flags_open,
            (SELECT COUNT(*) FROM transactions) AS transactions_total`).first();
          return json({ environment: String(env.APP_ENV || "unknown"), provider_enabled: String(env.PAYTM_ENABLED || "false") === "true", counts: row || {} }, 200, origin);
        }
        if (request.method === "GET" && url.pathname === "/api/admin/health") {
          const result = await env.DB.prepare("SELECT COUNT(*) AS merchants FROM merchants").first();
          return json({ status: "ok", environment: String(env.APP_ENV || "unknown"), database: "connected", merchant_records: Number(result?.merchants || 0), payment_provider: String(env.PAYTM_ENABLED || "false") === "true" ? "configured_flag_enabled" : "not_enabled", google_auth: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET), email_auth: Boolean(env.RESEND_FROM_EMAIL), checked_at: new Date().toISOString() }, 200, origin);
        }
        if (request.method === "GET" && url.pathname === "/api/admin/audit") {
          const rows = await env.DB.prepare("SELECT a.id,a.merchant_id,a.actor,a.action,a.resource_type,a.resource_id,a.metadata_json,a.created_at,COALESCE(m.business_name,'PAYNEX Platform') AS business_name FROM audit_logs a LEFT JOIN merchants m ON m.id=a.merchant_id ORDER BY a.created_at DESC LIMIT 100").all();
          return json({ events: rows.results || [] }, 200, origin);
        }
        if (request.method === "GET" && url.pathname === "/api/admin/refunds") {
          const status=url.searchParams.get("status") || "requested";
          if(!["requested","approved_waiting_provider","rejected","settled"].includes(status)) return json({error:"Invalid refund status"},400,origin);
          const rows=await env.DB.prepare("SELECT r.id,r.transaction_id,r.merchant_id,m.business_name,r.amount_minor,r.currency,r.reason,r.status,r.provider_refund_id,r.created_at,r.updated_at FROM refund_requests r JOIN merchants m ON m.id=r.merchant_id WHERE r.status=? ORDER BY r.created_at ASC LIMIT 100").bind(status).all();
          return json({refunds:rows.results || []},200,origin);
        }
        const refundDecision=url.pathname.match(new RegExp("^/api/admin/refunds/([0-9a-f-]{36})/(approve|reject)$","i"));
        if(request.method==="POST" && refundDecision){
          const [,refundId,action]=refundDecision;
          const body=await request.json().catch(()=>({}));
          const reason=String(body.reason || "").trim().slice(0,300);
          const next=action==="approve"?"approved_waiting_provider":"rejected";
          const result=await env.DB.prepare("UPDATE refund_requests SET status=?,reviewed_by='admin',review_reason=?,updated_at=datetime('now') WHERE id=? AND status='requested'").bind(next,reason || null,refundId).run();
          if(!result.meta?.changes) return json({error:"Refund request not found or already reviewed"},409,origin);
          const refund=await env.DB.prepare("SELECT merchant_id,transaction_id FROM refund_requests WHERE id=?").bind(refundId).first();
          await env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,actor,action,resource_type,resource_id,metadata_json) VALUES (?,?,'admin',?,'refund',?,?)").bind(makeId(),refund.merchant_id,"refund."+action,refundId,JSON.stringify({reason:reason || null})).run();
          return json({id:refundId,status:next,provider_execution_required:action==="approve"},200,origin);
        }
        if (request.method === "GET" && url.pathname === "/api/admin/billing/journal/verify") {
          const entries=await env.DB.prepare("SELECT id,event_key,previous_hash,entry_hash,payload_json FROM billing_journal_entries ORDER BY created_at,id LIMIT 10001").all();
          const rows=entries.results||[];
          if(rows.length>10000) return json({verified:false,complete:false,entry_count:rows.length,error:"Journal exceeds the online verification limit; run an offline full-chain audit."},413,origin);
          const lineRows=await env.DB.prepare("SELECT entry_id,SUM(debit_minor) AS debits,SUM(credit_minor) AS credits FROM billing_journal_lines GROUP BY entry_id").all();
          const totals=new Map((lineRows.results||[]).map(x=>[x.entry_id,x]));
          const byPrevious=new Map(rows.map(x=>[x.previous_hash,x]));
          let cursor="0000000000000000000000000000000000000000000000000000000000000000";
          let verifiedCount=0,valid=true,reason=null;
          while(byPrevious.has(cursor)){
            const entry=byPrevious.get(cursor);
            const expected=await sha256(cursor+"."+entry.payload_json);
            const amounts=totals.get(entry.id);
            if(expected!==entry.entry_hash){valid=false;reason="hash_mismatch";break}
            if(!amounts || Number(amounts.debits)!==Number(amounts.credits) || Number(amounts.debits)<1){valid=false;reason="unbalanced_or_missing_lines";break}
            cursor=entry.entry_hash;verifiedCount++;
          }
          if(valid && verifiedCount!==rows.length){valid=false;reason="disconnected_or_forked_chain"}
          const state=await env.DB.prepare("SELECT last_hash FROM billing_journal_state WHERE id=1").first();
          if(valid && state?.last_hash!==cursor){valid=false;reason="chain_head_mismatch"}
          return json({verified:valid,complete:true,entry_count:rows.length,verified_entries:verifiedCount,chain_head:cursor,reason},200,origin);
        }
        if (request.method === "GET" && url.pathname === "/api/admin/billing/invoices") {
          const status = url.searchParams.get("status");
          if (status && !["open","paid","void"].includes(status)) return json({error:"Invalid invoice status"},400,origin);
          const rows = await env.DB.prepare("SELECT i.id,i.merchant_id,m.business_name,m.email,i.period_start,i.period_end,i.subtotal_minor,i.currency,i.status,i.due_at,i.paid_at,i.paid_reference,i.created_at,(SELECT COUNT(*) FROM billing_invoice_items x WHERE x.invoice_id=i.id) AS item_count FROM billing_invoices i JOIN merchants m ON m.id=i.merchant_id WHERE (? IS NULL OR i.status=?) ORDER BY i.created_at DESC LIMIT 200").bind(status||null,status||null).all();
          return json({invoices:rows.results||[]},200,origin);
        }
        if (request.method === "POST" && url.pathname === "/api/admin/billing/invoices/generate") {
          const body = await request.json().catch(()=>({}));
          const start = String(body.period_start||"");
          const end = String(body.period_end||"");
          const dueDays = Number(body.due_days ?? 7);
          const validBillingDate=value=>{if(!/^\\d{4}-\\d{2}-\\d{2}$/.test(value))return false;const parsed=new Date(value+"T00:00:00.000Z");return !Number.isNaN(parsed.getTime())&&parsed.toISOString().slice(0,10)===value;};
          if (!validBillingDate(start) || !validBillingDate(end) || start>end || !Number.isInteger(dueDays) || dueDays<1 || dueDays>60) return json({error:"Provide valid YYYY-MM-DD period dates and due_days from 1 to 60"},400,origin);
          const generated=await generateCommissionInvoices(env,start,end,dueDays);
          return json({generated:generated.length,invoices:generated,note:"Invoices record PAYNEX software fees separately; no customer payment or merchant settlement was altered."},200,origin);
        }
        const invoicePaidMatch=url.pathname.match(/^\/api\/admin\/billing\/invoices\/([0-9a-f-]{36})\/mark-paid$/i);
        if (request.method === "POST" && invoicePaidMatch) {
          const invoiceId=invoicePaidMatch[1];
          const body=await request.json().catch(()=>({}));
          const reference=String(body.payment_reference||"").trim().slice(0,160);
          const note=String(body.note||"").trim().slice(0,300);
          if(reference.length<4) return json({error:"A verifiable external payment reference (at least 4 characters) is required"},400,origin);
          const invoice=await env.DB.prepare("SELECT id,merchant_id,subtotal_minor,currency,status,paid_reference FROM billing_invoices WHERE id=?").bind(invoiceId).first();
          const duplicateReference=await env.DB.prepare("SELECT id FROM billing_invoices WHERE paid_reference=? AND id<>? LIMIT 1").bind(reference,invoiceId).first();
          if(duplicateReference) return json({error:"This external payment reference is already assigned to another invoice"},409,origin);
          if(!invoice || !["open","paid"].includes(invoice.status)) return json({error:"Invoice not found or void"},409,origin);
          if(invoice.status==="paid" && invoice.paid_reference!==reference) return json({error:"Invoice is already recorded as paid with a different reference"},409,origin);
          const extraStatements=invoice.status==="open"?[
            env.DB.prepare("UPDATE billing_invoices SET status='paid',paid_at=datetime('now'),paid_reference=?,paid_note=?,updated_at=datetime('now') WHERE id=? AND status='open'").bind(reference,note||null,invoiceId),
            env.DB.prepare("UPDATE commission_ledger SET status='collected',updated_at=datetime('now') WHERE id IN (SELECT commission_ledger_id FROM billing_invoice_items WHERE invoice_id=?) AND status='invoiced'").bind(invoiceId),
            env.DB.prepare("INSERT OR IGNORE INTO audit_logs (id,actor,action,resource_type,resource_id,metadata_json) VALUES (?,?,'billing.invoice_marked_paid','billing_invoice',?,?)").bind(makeId(),adminAuth.email,invoiceId,JSON.stringify({payment_reference:reference,note:note||null,amount_minor:invoice.subtotal_minor,currency:invoice.currency,manual_admin_attestation:true}))
          ]:[];
          const journal=await appendBillingJournal(env,"invoice-payment:"+invoiceId,invoice.merchant_id,invoice.currency,[
            {account_code:"cash_clearing",debit_minor:invoice.subtotal_minor,credit_minor:0},
            {account_code:"commission_receivable",debit_minor:0,credit_minor:invoice.subtotal_minor}
          ],{invoice_id:invoiceId,payment_reference:reference,manual_admin_attestation:true},extraStatements);
          if(!journal.appended && !journal.duplicate) return json({error:"Could not atomically record invoice payment"},500,origin);
          return json({invoice_id:invoiceId,status:"paid",payment_reference:reference,verification_mode:"manual_admin_attestation",note:"This records an administrator-confirmed external payment; it is not bank/UPI auto-verification."},200,origin);
        }
        if (request.method === "GET" && url.pathname === "/api/admin/commercial-settings") {
          const settings = await env.DB.prepare("SELECT settlement_model,commission_basis_points,commission_collection_mode,provider_split_approved,provider_name,provider_approval_reference,updated_by,updated_at FROM platform_commercial_settings WHERE id=1").first();
          return json({ settings: settings || { settlement_model:"direct_merchant",commission_basis_points:0,commission_collection_mode:"disabled",provider_split_approved:0,provider_name:null,provider_approval_reference:null }, safety: { live_collection_enabled:false, note:"A configured rate is not permission to collect. Provider split remains unavailable until an approved provider integration is implemented and independently verified." } },200,origin);
        }
        if (request.method === "GET" && url.pathname === "/api/admin/commercial-settings/preview") {
          const amountMinor = Number(url.searchParams.get("amount_minor"));
          const rate = Number(url.searchParams.get("commission_basis_points") || 0);
          if (!Number.isSafeInteger(amountMinor) || amountMinor < 1 || amountMinor > 10000000000 || ![0,100,200].includes(rate)) return json({error:"Provide a valid amount_minor and commission_basis_points of 0, 100 or 200"},400,origin);
          const feeMinor = Math.floor((amountMinor * rate + 5000) / 10000);
          return json({gross_amount_minor:amountMinor,commission_basis_points:rate,estimated_fee_minor:feeMinor,merchant_gross_settlement_minor:amountMinor,collection_status:"preview_only",money_moved:false,note:"Preview only. The merchant still receives the full gross amount in the current direct-settlement mode; no customer surcharge or deduction is applied."},200,origin);
        }
        if (request.method === "POST" && url.pathname === "/api/admin/commercial-settings") {
          const body = await request.json().catch(()=>({}));
          const settlement = String(body.settlement_model || "direct_merchant");
          const rate = Number(body.commission_basis_points ?? 0);
          const mode = String(body.commission_collection_mode || "disabled");
          const providerName = String(body.provider_name || "").trim().slice(0,100) || null;
          const approvalRef = String(body.provider_approval_reference || "").trim().slice(0,200) || null;
          const approved = body.provider_split_approved === true;
          if (!["direct_merchant","platform_managed"].includes(settlement) || ![0,100,200].includes(rate) || !["disabled","provider_split","separate_invoice"].includes(mode)) return json({error:"Invalid commercial settings"},400,origin);
          if (mode==="provider_split" && (!approved || !providerName || !approvalRef)) return json({error:"Provider split is locked. Record explicit provider approval, provider name and approval reference first."},409,origin);
          if (mode!=="disabled" && rate===0) return json({error:"A non-zero commission rate is required for a collection mode"},400,origin);
          if (settlement==="platform_managed") return json({error:"Platform-managed settlement is not enabled. Obtain the required authorised PA/provider arrangement and compliance review first; direct merchant settlement remains the supported default."},409,origin);
          await env.DB.prepare("UPDATE platform_commercial_settings SET settlement_model=?,commission_basis_points=?,commission_collection_mode=?,provider_split_approved=?,provider_name=?,provider_approval_reference=?,updated_by=?,updated_at=datetime('now') WHERE id=1")
            .bind(settlement,rate,mode,approved?1:0,providerName,approvalRef,adminAuth.email).run();
          await env.DB.prepare("INSERT INTO audit_logs (id,actor,action,resource_type,resource_id,metadata_json) VALUES (?,?,?,'platform_settings','commercial',?)")
            .bind(makeId(),adminAuth.email,"commercial_settings.updated",JSON.stringify({settlement_model:settlement,commission_basis_points:rate,commission_collection_mode:mode,provider_split_approved:approved,provider_name:providerName,provider_approval_reference:approvalRef})).run();
          const settings = await env.DB.prepare("SELECT settlement_model,commission_basis_points,commission_collection_mode,provider_split_approved,provider_name,provider_approval_reference,updated_by,updated_at FROM platform_commercial_settings WHERE id=1").first();
          return json({settings,live_collection_enabled:false,note:"Settings saved. Live commission collection is still disabled until a matching provider adapter, signed settlement evidence and end-to-end tests are implemented."},200,origin);
        }
        return json({ error: "Admin route not found" }, 404, origin);
      }

      if (request.method === "POST" && url.pathname === "/api/providers/paytm/callback") {
        const config = getPaytmConfig(env);
        if (!config.mid || !config.merchantKey) return json({error:"Paytm callback verification is not configured"},503,origin);
        const raw = await request.text();
        if (raw.length > 65536) return json({error:"Paytm callback too large"},413,origin);
        const params = Object.fromEntries(new URLSearchParams(raw).entries());
        if (!await verifyPaytmCallbackFields(params, config.merchantKey)) return json({error:"Invalid Paytm callback checksum"},401,origin);
        const orderId = String(params.ORDERID || params.ORDER_ID || "");
        if (!orderId) return json({error:"Paytm callback is missing ORDERID"},400,origin);
        const tx = await env.DB.prepare("SELECT id,amount_minor,currency,status,provider_order_id FROM transactions WHERE provider_code='paytm' AND provider_order_id=?").bind(orderId).first();
        if (!tx) return json({error:"PAYNEX transaction not found for Paytm order"},404,origin);
        if (tx.status === "verified") return json({received:true,duplicate:true,status:"verified"},200,origin);
        const result = await applyPaytmStatus(env, tx);
        return json({received:true,transaction_id:tx.id,status:result.status},200,origin);
      }
      if (request.method === "POST" && url.pathname === "/api/providers/upi-partner/webhook") {
        const secret=env.UPI_PROVIDER_WEBHOOK_SECRET || "";
        if(!secret) return json({error:"Authorised UPI partner webhook is not configured"},503,origin);
        const rawBody=await request.text();
        if(rawBody.length>1024*1024) return json({error:"Webhook payload too large"},413,origin);
        const signature=request.headers.get("x-paynex-bank-signature") || "";
        if(!await verifyHmacSha256Hex(secret,rawBody,signature)) return json({error:"Invalid bank/PSP signature"},401,origin);
        let payload;
        try{payload=JSON.parse(rawBody)}catch{return json({error:"Invalid JSON payload"},400,origin)}
        const eventId=request.headers.get("x-paynex-bank-event-id") || "";
        const payment=payload.data || {};
        const transactionId=String(payment.transaction_id || "");
        if(!eventId || eventId.length>200 || !transactionId || !Number.isSafeInteger(payment.amount_minor) || typeof payment.currency!=="string") return json({error:"Invalid signed payment event envelope"},400,origin);
        const prior=await env.DB.prepare("SELECT provider_event_id FROM provider_events WHERE provider='upi_partner' AND provider_event_id=?").bind(eventId).first();
        if(prior){
          if(payload.event==="refund.success" && payment.status==="settled") await reverseCommissionAccrual(env,transactionId);
          return json({received:true,duplicate:true},200,origin);
        }
        if(payload.event==="refund.success" && payment.status==="settled"){
          const refundId=String(payment.refund_id || "");
          if(!refundId) return json({error:"Settled refund event requires refund_id"},400,origin);
          const tx=await env.DB.prepare("SELECT id,amount_minor,currency,status FROM transactions WHERE id=?").bind(transactionId).first();
          if(!tx) return json({error:"PAYNEX transaction not found"},404,origin);
          if(tx.amount_minor!==payment.amount_minor || tx.currency!==payment.currency) return json({error:"Bank/PSP refund amount or currency mismatch; only full refunds are supported"},409,origin);
          const refund=await env.DB.prepare("SELECT id,status FROM refund_requests WHERE transaction_id=? AND merchant_id=(SELECT merchant_id FROM transactions WHERE id=?)").bind(transactionId,transactionId).first();
          if(!refund || refund.status!=="approved_waiting_provider" || tx.status!=="verified") return json({error:"Refund was not approved or transaction is not refundable"},409,origin);
          const changed=await env.DB.batch([
            env.DB.prepare("UPDATE transactions SET status='refunded',updated_at=datetime('now') WHERE id=? AND status='verified'").bind(transactionId),
            env.DB.prepare("UPDATE refund_requests SET status='settled',provider_refund_id=?,settled_at=datetime('now'),updated_at=datetime('now') WHERE id=? AND status='approved_waiting_provider'").bind(refundId,refund.id),
            env.DB.prepare("UPDATE purchase_records SET status='refunded',fulfilled_at=NULL WHERE transaction_id=?").bind(transactionId),
            env.DB.prepare("UPDATE subscriptions SET status='cancelled' WHERE transaction_id=? AND status='active'").bind(transactionId),
            env.DB.prepare("UPDATE booking_reservations SET status='cancelled',updated_at=datetime('now') WHERE transaction_id=? AND status IN ('pending_schedule','confirmed')").bind(transactionId),
            env.DB.prepare("INSERT OR IGNORE INTO provider_events (provider,provider_event_id,transaction_id) VALUES ('upi_partner',?,?)").bind(eventId,transactionId)
          ]);
          if(changed[0]?.meta?.changes!==1 || changed[1]?.meta?.changes!==1) return json({error:"Refund state changed during settlement processing"},409,origin);
          await reverseCommissionAccrual(env,transactionId);
          await enqueueVerifiedTransactionEvent(env,transactionId,"payment.refunded");
          await env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,actor,action,resource_type,resource_id) SELECT ?,merchant_id,'provider','refund.settled','refund',? FROM transactions WHERE id=?").bind(makeId(),refund.id,transactionId).run();
          return json({received:true,transaction_id:transactionId,status:"refunded"},200,origin);
        }
        if(payload.event!=="payment.success" || payment.status!=="settled" || !payment.payment_id) return json({error:"Expected a settled payment.success or refund.success event"},400,origin);
        const providerReference=String(payment.payment_id);
        const tx=await env.DB.prepare("SELECT id,amount_minor,currency,status,provider_reference FROM transactions WHERE id=?").bind(transactionId).first();
        if(!tx) return json({error:"PAYNEX transaction not found"},404,origin);
        if(tx.amount_minor!==payment.amount_minor || tx.currency!==payment.currency) return json({error:"Bank/PSP amount or currency mismatch"},409,origin);
        if(tx.status==="verified" && tx.provider_reference===providerReference){
          await recordCommissionAccrual(env,transactionId);
        const fulfillment=await fulfillVerifiedTransaction(env,transactionId);
          await env.DB.prepare("INSERT OR IGNORE INTO provider_events (provider,provider_event_id,transaction_id) VALUES ('upi_partner',?,?)").bind(eventId,transactionId).run();
          await enqueueVerifiedTransactionEvent(env,transactionId,"payment.succeeded");
          return json({received:true,duplicate:true,fulfillment},200,origin);
        }
        if(tx.status!=="pending" || tx.provider_reference && tx.provider_reference!==providerReference) return json({error:"Transaction is not eligible for verification"},409,origin);
        const evidenceHash=await sha256(rawBody);
        const updated=await env.DB.prepare("UPDATE transactions SET status='verified',method='upi_partner',provider_reference=?,verification_source='authorised_upi_partner_webhook',verified_at=datetime('now'),updated_at=datetime('now') WHERE id=? AND status='pending' AND amount_minor=? AND currency=?").bind(providerReference,transactionId,payment.amount_minor,payment.currency).run();
        if(!updated.meta?.changes) return json({error:"Transaction changed during verification"},409,origin);
        await postMerchantCollectionLedger(env,transactionId,"authorised_upi_partner_webhook",evidenceHash);
        const fulfillment=await fulfillVerifiedTransaction(env,transactionId);
        await env.DB.prepare("INSERT OR IGNORE INTO provider_events (provider,provider_event_id,transaction_id) VALUES ('upi_partner',?,?)").bind(eventId,transactionId).run();
        await enqueueVerifiedTransactionEvent(env,transactionId,"payment.succeeded");
        return json({received:true,transaction_id:transactionId,status:"verified",fulfillment},200,origin);
      }
      if (request.method === "GET" && url.pathname === "/health") {
        return json({ ok: true, service: "PAYNEX API", mode: "collection-only", payment_status_policy: "pending_until_authorised_verification" }, 200, origin);
      }
      if (request.method === "GET" && url.pathname.startsWith("/checkout/") && env.ASSETS) {
        const linkId = url.pathname.split("/").pop();
        if (!/^[a-f0-9]{32}$/i.test(linkId)) return json({error:"Invalid checkout link"},400,origin);
        const assetUrl = new URL("/checkout.html?link_id="+encodeURIComponent(linkId),request.url);
        return env.ASSETS.fetch(new Request(assetUrl,request));
      }
      if (request.method === "GET" && url.pathname.startsWith("/api/pay/status/")) {
        const transactionId = url.pathname.split("/").pop();
        const row = await env.DB.prepare("SELECT t.id,t.status,t.amount_minor,t.currency,t.verified_at,f.status AS fulfillment_status,s.expires_at AS subscription_expires_at FROM transactions t LEFT JOIN payment_fulfillments f ON f.transaction_id=t.id LEFT JOIN subscriptions s ON s.transaction_id=t.id WHERE t.id=?").bind(transactionId).first();
        if (!row) return json({error:"Transaction not found"},404,origin);
        return json({transaction_id:row.id,status:row.status,amount_minor:row.amount_minor,currency:row.currency,verified_at:row.verified_at,fulfillment_status:row.fulfillment_status || null,subscription_expires_at:row.subscription_expires_at || null},200,origin);
      }
      if (request.method === "GET" && url.pathname.startsWith("/api/pay/")) {
        const linkId = url.pathname.split("/").pop();
        const row = await env.DB.prepare(
          "SELECT p.id,p.title,p.description,p.amount_minor,p.currency,p.status,p.expires_at,m.business_name,m.upi_id,o.kind AS offer_kind,o.duration_days AS offer_duration_days FROM payment_links p JOIN merchants m ON m.id=p.merchant_id LEFT JOIN offer_payment_links opl ON opl.payment_link_id=p.id LEFT JOIN offer_catalog o ON o.id=opl.offer_id WHERE p.id=? AND p.status='active' AND m.status='active'"
        ).bind(linkId).first();
        if (!row) return json({ error: "Payment link not found or inactive" }, 404, origin);
        if (row.expires_at && Date.parse(row.expires_at) < Date.now()) return json({ error: "Payment link expired" }, 410, origin);
        return json({ payment_link: row, verification: "Payment remains pending until confirmed by an authorised provider." }, 200, origin);
      }
      if (request.method === "POST" && url.pathname.startsWith("/api/pay/") && url.pathname.endsWith("/initiate")) {
        const linkId = url.pathname.split("/")[3];
        const row = await env.DB.prepare(
          "SELECT p.id,p.merchant_id,p.amount_minor,p.currency,p.expires_at,m.upi_id,m.business_name,o.id AS offer_id,o.kind AS offer_kind FROM payment_links p JOIN merchants m ON m.id=p.merchant_id LEFT JOIN offer_payment_links opl ON opl.payment_link_id=p.id LEFT JOIN offer_catalog o ON o.id=opl.offer_id AND o.status='active' WHERE p.id=? AND p.status='active' AND m.status='active'"
        ).bind(linkId).first();
        if (!row) return json({ error: "Payment link not found or inactive" }, 404, origin);
        if (row.expires_at && Date.parse(row.expires_at) < Date.now()) return json({ error: "Payment link expired" }, 410, origin);
        const customerBody = await request.json().catch(() => ({}));
        const customerRef = String(customerBody.customer_ref || "").trim().slice(0,120) || null;
        const customerEmail = String(customerBody.customer_email || "").trim().slice(0,254) || null;
        if (customerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) return json({ error: "Invalid customer_email" }, 400, origin);
        const idempotencyKey = request.headers.get("idempotency-key");
        if (idempotencyKey && (idempotencyKey.length > 200 || !/^[!-~]+$/.test(idempotencyKey))) {
          return json({ error: "Invalid Idempotency-Key header" }, 400, origin);
        }
        const transactionId = makeId();
        const paytmEnabled = env.PAYTM_ENABLED === "true" && env.PAYTM_OWNER_MERCHANT_ID && env.PAYTM_OWNER_MERCHANT_ID === row.merchant_id;
        if (paytmEnabled && row.currency !== "INR") return json({error:"Paytm PG currently supports INR checkout only"},400,origin);
        if (paytmEnabled && (!env.PAYTM_MID || !env.PAYTM_MERCHANT_KEY)) return json({error:"Paytm is enabled but merchant credentials are not configured"},503,origin);
        const providerOrderId = paytmEnabled ? "PNX" + transactionId.replaceAll("-", "").toUpperCase() : null;
        let upiIntent = null;
        if (row.upi_id && !paytmEnabled) {
          try {
            upiIntent = buildUpiIntent({
              upiId: row.upi_id,
              payeeName: row.business_name,
              amountMinor: Number(row.amount_minor),
              currency: row.currency,
              transactionId
            });
          } catch {
            return json({ error: "Merchant UPI details are invalid; contact the merchant." }, 503, origin);
          }
        }
        const responseBody = paytmEnabled ? {
          transaction_id: transactionId,
          status: "pending",
          payment_provider: "paytm",
          provider_order_id: providerOrderId,
          message: "Complete Paytm Checkout; PAYNEX verifies final status server-to-server."
        } : {
          transaction_id: transactionId,
          status: "pending",
          upi_intent: upiIntent,
          message: "Opening a UPI app or returning from it does not confirm payment."
        };
        if (idempotencyKey) {
          const recordKey = await sha256(row.merchant_id + ":" + idempotencyKey);
          const results = await env.DB.batch([
            env.DB.prepare(
              "INSERT OR IGNORE INTO idempotency_keys (key,merchant_id,response_json) VALUES (?,?,?)"
            ).bind(recordKey, row.merchant_id, JSON.stringify(responseBody)),
            env.DB.prepare(
              "INSERT OR IGNORE INTO transactions (id,merchant_id,payment_link_id,amount_minor,currency,status,method,verification_source,provider_code,provider_order_id) SELECT ?,?,?,?,?, 'pending',?,?,?,? WHERE EXISTS (SELECT 1 FROM idempotency_keys WHERE key=? AND merchant_id=? AND response_json=?)"
            ).bind(transactionId, row.merchant_id, row.id, row.amount_minor, row.currency, paytmEnabled ? 'paytm_pg' : 'upi_intent', paytmEnabled ? 'paytm_pg' : 'unverified', paytmEnabled ? 'paytm' : null, providerOrderId, recordKey, row.merchant_id, JSON.stringify(responseBody))
          ]);
          if (!results[0]?.meta?.changes) {
            const prior = await env.DB.prepare(
              "SELECT response_json FROM idempotency_keys WHERE key=? AND merchant_id=?"
            ).bind(recordKey, row.merchant_id).first();
            if (!prior) return json({ error: "Could not resolve idempotent request; retry safely." }, 503, origin);
            let priorResponse;
            try { priorResponse = JSON.parse(prior.response_json); } catch {
              return json({ error: "Stored idempotency response is invalid; contact support." }, 503, origin);
            }
            const priorTransactionId = String(priorResponse.transaction_id || "");
            const priorTransaction = await env.DB.prepare(
              "SELECT payment_link_id,amount_minor,currency FROM transactions WHERE id=? AND merchant_id=?"
            ).bind(priorTransactionId, row.merchant_id).first();
            if (!priorTransaction) {
              return json({ error: "Original idempotent transaction is unavailable; contact support." }, 503, origin);
            }
            if (!matchesIdempotentPaymentRequest(priorTransaction, row)) {
              return json({ error: "Idempotency-Key was already used for a different payment request." }, 409, origin);
            }
            return json(priorResponse, 200, origin);
          }
        } else {
          await env.DB.prepare(
            "INSERT INTO transactions (id,merchant_id,payment_link_id,amount_minor,currency,status,method,verification_source,provider_code,provider_order_id) VALUES (?,?,?,?,?,'pending',?,?,?,?)"
          ).bind(transactionId, row.merchant_id, row.id, row.amount_minor, row.currency, paytmEnabled ? 'paytm_pg' : 'upi_intent', paytmEnabled ? 'paytm_pg' : 'unverified', paytmEnabled ? 'paytm' : null, providerOrderId).run();
        }
        if (row.offer_id) {
          await env.DB.prepare("INSERT OR IGNORE INTO payment_fulfillments (transaction_id,merchant_id,offer_id,customer_ref,customer_email,status) VALUES (?,?,?,?,?,'pending')").bind(transactionId,row.merchant_id,row.offer_id,customerRef,customerEmail).run();
        }
        if (paytmEnabled) {
          try {
            const config = getPaytmConfig(env);
            const callbackUrl = new URL("/api/providers/paytm/callback", request.url).toString();
            const checkout = await initiatePaytmPayment({
              ...config, orderId: providerOrderId, amountMinor: row.amount_minor,
              customerId: customerRef || transactionId, customerEmail, callbackUrl
            });
            const paytmResponse = {
              ...responseBody,
              paytm: {
                mid: config.mid, order_id: checkout.orderId, txn_token: checkout.txnToken,
                amount: checkout.amount,
                checkout_host: config.environment === "production" ? "secure.paytmpayments.com" : "securestage.paytmpayments.com"
              }
            };
            if (idempotencyKey) {
              const recordKey = await sha256(row.merchant_id + ":" + idempotencyKey);
              await env.DB.prepare("UPDATE idempotency_keys SET response_json=? WHERE key=? AND merchant_id=?").bind(JSON.stringify(paytmResponse), recordKey, row.merchant_id).run();
            }
            return json(paytmResponse, 201, origin);
          } catch (error) {
            await env.DB.prepare("INSERT INTO verification_attempts (id,transaction_id,provider,attempt_type,outcome,reason_code) VALUES (?,?,'paytm','status_api','error',?)").bind(makeId(), transactionId, String(error?.message || 'paytm_initiate_error').slice(0,180)).run();
            return json({error:"Paytm checkout could not be initiated; transaction remains pending for reconciliation.",transaction_id:transactionId},502,origin);
          }
        }
        return json(responseBody, 201, origin);
      }
      if (request.method === "POST" && url.pathname === "/api/checkout-sessions") {
        const body = await request.json().catch(() => ({}));
        const linkId = String(body.payment_link_id || "");
        if (!/^[a-f0-9]{32}$/i.test(linkId)) return json({ error: "A valid payment_link_id is required" }, 400, origin);
        const row = await env.DB.prepare("SELECT p.id,p.merchant_id,p.amount_minor,p.currency,p.expires_at,m.upi_id,m.business_name,o.id AS offer_id FROM payment_links p JOIN merchants m ON m.id=p.merchant_id LEFT JOIN offer_payment_links opl ON opl.payment_link_id=p.id LEFT JOIN offer_catalog o ON o.id=opl.offer_id AND o.status='active' WHERE p.id=? AND p.status='active' AND m.status='active'")
          .bind(linkId).first();
        if (!row) return json({ error: "Payment link not found or inactive" }, 404, origin);
        if (row.expires_at && Date.parse(row.expires_at) < Date.now()) return json({ error: "Payment link expired" }, 410, origin);
        const paytmEnabled = env.PAYTM_ENABLED === "true" && env.PAYTM_OWNER_MERCHANT_ID && env.PAYTM_OWNER_MERCHANT_ID === row.merchant_id;
        if ((paytmEnabled || row.currency === "INR") && row.currency !== "INR") return json({ error: "This checkout provider currently supports INR only." }, 400, origin);
        if (paytmEnabled && (!env.PAYTM_MID || !env.PAYTM_MERCHANT_KEY)) return json({ error: "Paytm is enabled but merchant credentials are not configured." }, 503, origin);
        if (!paytmEnabled && !row.upi_id) return json({ error: "Merchant has no direct UPI profile configured. Use an enabled official provider checkout." }, 409, origin);
        const customerRef = String(body.customer_ref || "").trim().slice(0,120) || null;
        const customerEmail = String(body.customer_email || "").trim().slice(0,254) || null;
        if (customerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) return json({ error: "Invalid customer_email" }, 400, origin);
        const transactionId = makeId();
        const preferences = await env.DB.prepare("SELECT unique_paise_enabled,max_offset_paise FROM merchant_checkout_preferences WHERE merchant_id=?").bind(row.merchant_id).first();
        let offset = 0;
        if (!paytmEnabled && preferences?.unique_paise_enabled === 1) {
          await env.DB.prepare("DELETE FROM merchant_unique_paise_slots WHERE datetime(expires_at)<=datetime('now')").run();
          const occupiedRows = await env.DB.prepare("SELECT offset_paise FROM merchant_unique_paise_slots WHERE merchant_id=? AND base_amount_minor=? AND datetime(expires_at)>datetime('now')").bind(row.merchant_id,row.amount_minor).all();
          offset = chooseUniquePaiseOffset({ occupiedOffsets:(occupiedRows.results||[]).map(x=>x.offset_paise),maxOffsetPaise:Number(preferences.max_offset_paise||3) });
          if (offset === null) return json({ error:"No unique-paise amount is currently available for this base amount. Retry later or disable the optional offset.", code:"UNIQUE_PAISE_CAPACITY" },409,origin);
          try {
            await env.DB.prepare("INSERT INTO merchant_unique_paise_slots (merchant_id,base_amount_minor,offset_paise,transaction_id,expires_at) VALUES (?,?,?,?,datetime('now','+30 minutes'))").bind(row.merchant_id,row.amount_minor,offset,transactionId).run();
          } catch {
            return json({ error:"A concurrent checkout reserved this unique-paise amount. Retry safely.",code:"UNIQUE_PAISE_RACE" },409,origin);
          }
        }
        const payableAmount = Number(row.amount_minor) + offset;
        if (!Number.isSafeInteger(payableAmount) || payableAmount > 100000000) return json({ error:"Payable amount exceeds supported UPI limit" },400,origin);
        let upiIntent = null;
        if (!paytmEnabled) {
          try { upiIntent = buildUpiIntent({ upiId:row.upi_id,payeeName:row.business_name,amountMinor:payableAmount,currency:row.currency,transactionId }); }
          catch {
            if (offset) await env.DB.prepare("DELETE FROM merchant_unique_paise_slots WHERE transaction_id=?").bind(transactionId).run();
            return json({ error:"Merchant UPI details are invalid; contact the merchant." },503,origin);
          }
        }
        const providerOrderId = paytmEnabled ? "PNX" + transactionId.replaceAll("-","").toUpperCase() : null;
        const paymentMethod = paytmEnabled ? "paytm_pg" : "upi_intent";
        const verificationSource = paytmEnabled ? "paytm_pg" : "unverified";
        const sessionId = makeId();
        const sessionToken = createCheckoutSessionToken();
        const tokenHash = await sha256(sessionToken);
        const expiresAt = new Date(Date.now()+30*60*1000).toISOString();
        const statements = [
          env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,action,resource_type,resource_id,metadata_json) VALUES (?,?,?,'checkout_session',?,?)").bind(makeId(),row.merchant_id,"checkout_session.created",sessionId,JSON.stringify({transaction_id:transactionId,base_amount_minor:row.amount_minor,amount_minor:payableAmount,unique_paise_offset_minor:offset})),
          env.DB.prepare("INSERT INTO transactions (id,merchant_id,payment_link_id,amount_minor,currency,status,method,verification_source,provider_code,provider_order_id,base_amount_minor,unique_paise_offset_minor) VALUES (?,?,?,?,?,'pending',?,?,?,?,?,?)").bind(transactionId,row.merchant_id,row.id,payableAmount,row.currency,paymentMethod,verificationSource,paytmEnabled?"paytm":null,providerOrderId,row.amount_minor,offset),
          env.DB.prepare("INSERT INTO checkout_sessions (id,transaction_id,merchant_id,token_hash,expires_at) VALUES (?,?,?,?,?)").bind(sessionId,transactionId,row.merchant_id,tokenHash,expiresAt)
        ];
        if (row.offer_id) statements.push(env.DB.prepare("INSERT OR IGNORE INTO payment_fulfillments (transaction_id,merchant_id,offer_id,customer_ref,customer_email,status) VALUES (?,?,?,?,?,'pending')").bind(transactionId,row.merchant_id,row.offer_id,customerRef,customerEmail));
        try { await env.DB.batch(statements); }
        catch {
          await env.DB.prepare("DELETE FROM merchant_unique_paise_slots WHERE transaction_id=?").bind(transactionId).run();
          return json({ error:"Could not create checkout session. No payment was initiated." },503,origin);
        }
        const checkoutSession = {id:sessionId,token:sessionToken,expires_at:expiresAt,events_url:"/api/checkout-sessions/"+sessionId+"/events"};
        if (paytmEnabled) {
          try {
            const config = getPaytmConfig(env);
            const checkout = await initiatePaytmPayment({ ...config,orderId:providerOrderId,amountMinor:payableAmount,customerId:customerRef||transactionId,customerEmail,callbackUrl:new URL("/api/providers/paytm/callback",request.url).toString() });
            return json({transaction_id:transactionId,status:"pending",amount_minor:payableAmount,base_amount_minor:Number(row.amount_minor),unique_paise_offset_minor:0,currency:row.currency,payment_provider:"paytm",paytm:{mid:config.mid,order_id:checkout.orderId,txn_token:checkout.txnToken,amount:checkout.amount,checkout_host:config.environment==="production"?"secure.paytmpayments.com":"securestage.paytmpayments.com"},checkout_session:checkoutSession,message:"Paytm checkout is initiated; PAYNEX confirms payment only after signed server-to-server status verification."},201,origin);
          } catch (error) {
            await env.DB.prepare("INSERT INTO verification_attempts (id,transaction_id,provider,attempt_type,outcome,reason_code) VALUES (?,?,'paytm','status_api','error',?)").bind(makeId(),transactionId,String(error?.message||"paytm_initiate_error").slice(0,180)).run();
            return json({error:"Paytm checkout could not be initiated; transaction remains pending for reconciliation.",transaction_id:transactionId},502,origin);
          }
        }
        return json({
          transaction_id:transactionId,status:"pending",amount_minor:payableAmount,base_amount_minor:Number(row.amount_minor),unique_paise_offset_minor:offset,currency:row.currency,upi_intent:upiIntent,payment_provider:"direct_upi",
          checkout_session:checkoutSession,
          message:"UPI intent is not payment confirmation. Status remains pending until an authorised bank/provider confirms the transaction."
        },201,origin);
      }
      const checkoutEventsMatch = url.pathname.match(/^\/api\/checkout-sessions\/([0-9a-f-]{36})\/events$/i);
      if (request.method === "GET" && checkoutEventsMatch) {
        const sessionId = checkoutEventsMatch[1];
        const token = String(url.searchParams.get("token") || "");
        if (!/^[a-f0-9]{64}$/.test(token)) return json({error:"A valid checkout session token is required"},401,origin);
        const session = await env.DB.prepare("SELECT id,transaction_id,merchant_id,token_hash,expires_at FROM checkout_sessions WHERE id=?").bind(sessionId).first();
        if (!session || Date.parse(session.expires_at) <= Date.now() || !await secretMatches(await sha256(token),session.token_hash)) return json({error:"Checkout session is invalid or expired"},401,origin);
        const encoder = new TextEncoder();
        let closed = false;
        const stream = new ReadableStream({
          start(controller) {
            const send = (event,data) => controller.enqueue(encoder.encode("event: "+event+"\ndata: "+JSON.stringify(data)+"\n\n"));
            const heartbeat = () => controller.enqueue(encoder.encode(": keep-alive\n\n"));
            const run = async () => {
              const started = Date.now();
              let last = "";
              try {
                while (!closed && Date.now()-started < 25000 && Date.parse(session.expires_at) > Date.now()) {
                  const row = await env.DB.prepare("SELECT t.id,t.status,t.amount_minor,t.currency,t.verified_at,f.status AS fulfillment_status,s.expires_at AS subscription_expires_at FROM transactions t LEFT JOIN payment_fulfillments f ON f.transaction_id=t.id LEFT JOIN subscriptions s ON s.transaction_id=t.id WHERE t.id=? AND t.merchant_id=?").bind(session.transaction_id,session.merchant_id).first();
                  if (!row) { send("error",{error:"Checkout transaction not found"}); break; }
                  const payload = buildCheckoutStatusPayload(row);
                  const signature = JSON.stringify(payload);
                  if (signature !== last) { send("status",payload); last = signature; }
                  if (["failed","expired","refunded"].includes(row.status) || (TERMINAL_CHECKOUT_STATES.includes(row.status) && row.status === "verified" && (!row.fulfillment_status || ["fulfilled","review"].includes(row.fulfillment_status)))) break;
                  heartbeat();
                  await new Promise(resolve => setTimeout(resolve,2000));
                }
                if (!closed) send("stream_end",{reconnect:true});
              } catch { if (!closed) send("error",{error:"Status stream temporarily unavailable"}); }
              finally { if (!closed) { closed=true; controller.close(); } }
            };
            run();
          },
          cancel() { closed = true; }
        });
        return new Response(stream,{status:200,headers:{"content-type":"text/event-stream; charset=utf-8","cache-control":"no-cache, no-transform","connection":"keep-alive","x-accel-buffering":"no","referrer-policy":"no-referrer","access-control-allow-origin":origin,"vary":"Origin"}});
      }
      if (request.method === "GET" && url.pathname === "/api/v1/merchant/checkout-preferences") {
        const merchantId = await authenticate(request,env);
        if (!merchantId) return json({error:"Unauthorised"},401,origin);
        const row = await env.DB.prepare("SELECT unique_paise_enabled,max_offset_paise,updated_at FROM merchant_checkout_preferences WHERE merchant_id=?").bind(merchantId).first();
        return json({unique_paise_enabled:Boolean(row?.unique_paise_enabled),max_offset_paise:Number(row?.max_offset_paise||3),updated_at:row?.updated_at||null},200,origin);
      }
      if (request.method === "POST" && url.pathname === "/api/v1/merchant/checkout-preferences") {
        const merchantId = await authenticate(request,env);
        if (!merchantId) return json({error:"Unauthorised"},401,origin);
        const body = await request.json().catch(()=>({}));
        const enabled = body.unique_paise_enabled === true;
        const maxOffset = Number(body.max_offset_paise ?? 3);
        if (!Number.isInteger(maxOffset) || maxOffset < 1 || maxOffset > 9) return json({error:"max_offset_paise must be an integer from 1 to 9"},400,origin);
        await env.DB.prepare("INSERT INTO merchant_checkout_preferences (merchant_id,unique_paise_enabled,max_offset_paise,updated_at) VALUES (?,?,?,datetime('now')) ON CONFLICT(merchant_id) DO UPDATE SET unique_paise_enabled=excluded.unique_paise_enabled,max_offset_paise=excluded.max_offset_paise,updated_at=datetime('now')").bind(merchantId,enabled?1:0,maxOffset).run();
        await env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,action,resource_type,resource_id,metadata_json) VALUES (?,?,?,'merchant_checkout_preferences',?,?)").bind(makeId(),merchantId,"checkout_preferences.updated",merchantId,JSON.stringify({unique_paise_enabled:enabled,max_offset_paise:maxOffset})).run();
        return json({unique_paise_enabled:enabled,max_offset_paise:maxOffset},200,origin);
      }
      if (request.method === "GET" && url.pathname === "/api/v1/merchant/provider-connections") {
        const merchantId = await authenticate(request,env);
        if (!merchantId) return json({error:"Unauthorised"},401,origin);
        const rows = await env.DB.prepare("SELECT id,provider_code,public_config_json,status,created_at,updated_at FROM merchant_provider_connections WHERE merchant_id=? ORDER BY created_at DESC").bind(merchantId).all();
        return json({connections:rows.results||[],note:"Credentials are never returned. Pending-review connections are not used for checkout."},200,origin);
      }
      if (request.method === "POST" && url.pathname === "/api/v1/merchant/provider-connections") {
        const merchantId = await authenticate(request,env);
        if (!merchantId) return json({error:"Unauthorised"},401,origin);
        const body = await request.json().catch(()=>({}));
        const providerCode = String(body.provider_code||"").toLowerCase();
        const adapter = getPaymentAdapter(providerCode);
        const credentials = body.credentials && typeof body.credentials === "object" && !Array.isArray(body.credentials) ? body.credentials : null;
        const credentialText = credentials ? JSON.stringify(credentials) : "";
        if (!adapter || !credentials || credentialText.length < 8 || credentialText.length > 12000) return json({error:"Supported provider_code and credentials object (8–12000 characters) are required"},400,origin);
        if (!env.WEBHOOK_ENCRYPTION_KEY) return json({error:"Credential encryption is unavailable; connection was not saved"},503,origin);
        const encrypted = await encryptSecret(credentialText,env.WEBHOOK_ENCRYPTION_KEY);
        const proposedConnectionId = makeId();
        await env.DB.prepare("INSERT INTO merchant_provider_connections (id,merchant_id,provider_code,credentials_encrypted,public_config_json,status) VALUES (?,?,?,?,?,'pending_review') ON CONFLICT(merchant_id,provider_code) DO UPDATE SET credentials_encrypted=excluded.credentials_encrypted,public_config_json=excluded.public_config_json,status='pending_review',updated_at=datetime('now')").bind(proposedConnectionId,merchantId,providerCode,encrypted,JSON.stringify({capabilities:adapter.capabilities,adapter_status:adapter.adapter_status,checkout_enabled:false})).run();
        const savedConnection = await env.DB.prepare("SELECT id FROM merchant_provider_connections WHERE merchant_id=? AND provider_code=?").bind(merchantId,providerCode).first();
        const connectionId = savedConnection?.id || proposedConnectionId;
        await env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,action,resource_type,resource_id,metadata_json) VALUES (?,?,?,'provider_connection',?,?)").bind(makeId(),merchantId,"provider_connection.submitted",connectionId,JSON.stringify({provider_code:providerCode,status:"pending_review"})).run();
        return json({provider_code:providerCode,status:"pending_review",checkout_enabled:false,adapter_status:adapter.adapter_status,note:"Credentials encrypted at rest and not returned. This adapter is not yet live; official provider onboarding and signed verification integration are required."},202,origin);
      }
      if (request.method === "GET" && url.pathname === "/api/v1/merchant/upi") {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const profile = await env.DB.prepare("SELECT upi_id,upi_account_type,upi_ownership_verified,business_name,currency FROM merchants WHERE id=? AND status='active'").bind(merchantId).first();
        if (!profile) return json({ error: "Active merchant profile not found" }, 404, origin);
        return json({
          upi_id: profile.upi_id || "",
          business_name: profile.business_name || "",
          currency: profile.currency || "INR",
          account_type: profile.upi_account_type || "personal",
          ownership_verified: Number(profile.upi_ownership_verified) === 1,
          public_collection_eligible: Boolean(profile.upi_id && profile.upi_account_type === "business" && Number(profile.upi_ownership_verified) === 1),
          collection_mode: "upi_intent_unverified",
          note: "Personal UPI profiles are for private testing only. Public Direct UPI checkout requires administrator-approved business UPI ownership."
        }, 200, origin);
      }
      if (request.method === "POST" && url.pathname === "/api/v1/merchant/upi") {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const body = await request.json().catch(() => ({}));
        let upiId;
        try { upiId = validateMerchantUpiId(body.upi_id); }
        catch (error) { return json({ error: error.message }, 400, origin); }
        const accountType = body.account_type === "business" ? "business" : "personal";
        const changed = await env.DB.prepare(
          "UPDATE merchants SET upi_id=?,upi_account_type=?,upi_ownership_verified=0 WHERE id=? AND status='active'"
        ).bind(upiId, accountType, merchantId).run();
        if (!changed.meta?.changes) return json({ error: "Active merchant profile not found" }, 404, origin);
        await env.DB.prepare(
          "INSERT INTO audit_logs (id,merchant_id,action,resource_type,resource_id,metadata_json) VALUES (?,?,?,'merchant',?,?)"
        ).bind(makeId(), merchantId, "merchant.upi_id.updated", merchantId, JSON.stringify({ upi_id_configured: true, account_type: accountType })).run();
        return json({
          upi_id_configured: true,
          account_type: accountType,
          collection_mode: "upi_intent_unverified",
          live_subscription_activation: false,
          message: accountType === "personal"
            ? "Personal UPI ID saved for UPI intent/manual testing only. Do not use it for public commercial collections unless your bank and applicable rules permit it. PAYNEX will keep every payment pending until an authorised provider confirms it server-to-server."
            : "UPI ID saved. Business status and ownership are not verified. UPI intent does not confirm payment; authorised provider verification is required."
        }, 200, origin);
      }
      if (request.method === "GET" && url.pathname === "/api/v1/api-keys") {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const rows = await env.DB.prepare(
          "SELECT id,label,last_used_at,created_at FROM api_keys WHERE merchant_id=? AND revoked_at IS NULL ORDER BY created_at DESC"
        ).bind(merchantId).all();
        return json({ api_keys: rows.results || [] }, 200, origin);
      }
      if (request.method === "POST" && url.pathname === "/api/v1/api-keys") {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const body = await request.json().catch(() => ({}));
        const label = String(body.label || "Rotated key").trim().slice(0, 80) || "Rotated key";
        const bytes = crypto.getRandomValues(new Uint8Array(32));
        const apiKey = "pn_live_" + btoa(String.fromCharCode(...bytes)).replaceAll("+","-").replaceAll("/","_").replaceAll("=","");
        const keyId = makeId();
        await env.DB.prepare(
          "INSERT INTO api_keys (id,merchant_id,key_hash,label) VALUES (?,?,?,?)"
        ).bind(keyId, merchantId, await sha256(apiKey), label).run();
        await env.DB.prepare(
          "INSERT INTO audit_logs (id,merchant_id,action,resource_type,resource_id) VALUES (?,?,?,'api_key',?)"
        ).bind(makeId(), merchantId, "api_key.created", keyId).run();
        return json({ id: keyId, label, api_key: apiKey, warning: "Copy this key now. It will not be shown again." }, 201, origin);
      }
      if (request.method === "POST" && url.pathname.startsWith("/api/v1/api-keys/") && url.pathname.endsWith("/revoke")) {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const keyId = url.pathname.split("/")[4];
        const result = await env.DB.prepare(
          "UPDATE api_keys SET revoked_at=datetime('now') WHERE id=? AND merchant_id=? AND revoked_at IS NULL"
        ).bind(keyId, merchantId).run();
        if (!result.meta?.changes) return json({ error: "Active API key not found" }, 404, origin);
        await env.DB.prepare(
          "INSERT INTO audit_logs (id,merchant_id,action,resource_type,resource_id) VALUES (?,?,?,'api_key',?)"
        ).bind(makeId(), merchantId, "api_key.revoked", keyId).run();
        return json({ id: keyId, revoked: true }, 200, origin);
      }
      if (request.method === "GET" && url.pathname === "/api/v1/audit-logs") {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const urlParams = url.searchParams;
        const limitRaw = Number(urlParams.get("limit") || 25);
        const offsetRaw = Number(urlParams.get("offset") || 0);
        if (!Number.isInteger(limitRaw) || limitRaw < 1 || limitRaw > 100 ||
            !Number.isInteger(offsetRaw) || offsetRaw < 0 || offsetRaw > 10000) {
          return json({ error: "limit must be 1–100 and offset must be 0–10000" }, 400, origin);
        }
        const rows = await env.DB.prepare(
          "SELECT id,actor,action,resource_type,resource_id,created_at FROM audit_logs WHERE merchant_id=? ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?"
        ).bind(merchantId, limitRaw, offsetRaw).all();
        return json({ audit_logs: rows.results || [], pagination: { limit: limitRaw, offset: offsetRaw, has_more: (rows.results || []).length === limitRaw } }, 200, origin);
      }
      if (request.method === "GET" && url.pathname === "/api/v1/refunds") {
        const merchantId=await authenticate(request,env);
        if(!merchantId) return json({error:"Unauthorised"},401,origin);
        const rows=await env.DB.prepare("SELECT id,transaction_id,amount_minor,currency,reason,status,provider_refund_id,review_reason,created_at,updated_at,settled_at FROM refund_requests WHERE merchant_id=? ORDER BY created_at DESC LIMIT 100").bind(merchantId).all();
        return json({refunds:rows.results || [],note:"Approval is not a money movement; settlement is recorded only after the authorised partner confirms the refund."},200,origin);
      }
      if (request.method === "POST" && url.pathname === "/api/v1/refunds") {
        const merchantId=await authenticate(request,env);
        if(!merchantId) return json({error:"Unauthorised"},401,origin);
        const body=await request.json().catch(()=>({}));
        const transactionId=String(body.transaction_id || "");
        const reason=String(body.reason || "").trim().slice(0,500);
        if(!/^[0-9a-f-]{36}$/i.test(transactionId) || !reason) return json({error:"transaction_id and refund reason are required"},400,origin);
        const tx=await env.DB.prepare("SELECT id,amount_minor,currency,status FROM transactions WHERE id=? AND merchant_id=?").bind(transactionId,merchantId).first();
        if(!tx || tx.status!=="verified") return json({error:"Only verified merchant transactions can be refunded"},409,origin);
        const id=makeId();
        try{
          await env.DB.prepare("INSERT INTO refund_requests (id,merchant_id,transaction_id,amount_minor,currency,reason,status) VALUES (?,?,?,?,?,?,'requested')").bind(id,merchantId,transactionId,tx.amount_minor,tx.currency,reason).run();
        }catch{return json({error:"A refund request already exists or could not be created"},409,origin)}
        await env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,action,resource_type,resource_id) VALUES (?,?,?,'refund',?)").bind(makeId(),merchantId,"refund.requested",id).run();
        return json({id,transaction_id:transactionId,amount_minor:tx.amount_minor,currency:tx.currency,status:"requested",refund_type:"full"},201,origin);
      }
      if (request.method === "POST" && url.pathname === "/api/v1/offers") {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const body = await request.json().catch(() => ({}));
        const title = String(body.title || "").trim().slice(0, 120);
        const kind = String(body.kind || "product");
        const kinds = new Set(["subscription","product","digital_product","booking","wallet_topup","membership","donation","invoice","custom"]);
        const amountMinor = Number(body.amount_minor);
        const currency = String(body.currency || "INR").toUpperCase();
        const durationDays = body.duration_days == null ? null : Number(body.duration_days);
        if (!title || !kinds.has(kind) || !Number.isSafeInteger(amountMinor) || amountMinor < 1 || amountMinor > 100000000 || !/^[A-Z]{3}$/.test(currency)) return json({ error: "Valid title, kind, amount_minor and ISO currency are required" }, 400, origin);
        if ((kind === "subscription" || kind === "membership") && (!Number.isInteger(durationDays) || durationDays < 1 || durationDays > 3660)) return json({ error: "Subscription and membership offers require duration_days from 1 to 3660" }, 400, origin);
        const offerId = makeId();
        const linkId = makeId().replaceAll("-","");
        const metadata = body.metadata && typeof body.metadata === "object" && !Array.isArray(body.metadata) ? JSON.stringify(body.metadata).slice(0,4000) : "{}";
        await env.DB.batch([
          env.DB.prepare("INSERT INTO payment_links (id,merchant_id,title,description,amount_minor,currency,expires_at) VALUES (?,?,?,?,?,?,?)").bind(linkId,merchantId,title,String(body.description || "").slice(0,500),amountMinor,currency,body.expires_at || null),
          env.DB.prepare("INSERT INTO offer_catalog (id,merchant_id,kind,title,amount_minor,currency,duration_days,metadata_json) VALUES (?,?,?,?,?,?,?,?)").bind(offerId,merchantId,kind,title,amountMinor,currency,durationDays,metadata),
          env.DB.prepare("INSERT INTO offer_payment_links (payment_link_id,offer_id,merchant_id) VALUES (?,?,?)").bind(linkId,offerId,merchantId)
        ]);
        return json({ id:offerId,payment_link_id:linkId,checkout_url:"/checkout/"+linkId,kind,title,amount_minor:amountMinor,currency,duration_days:durationDays,platform_fee_bps:0 },201,origin);
      }
      if (request.method === "GET" && url.pathname === "/api/v1/offers") {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const rows = await env.DB.prepare("SELECT o.id,o.kind,o.title,o.amount_minor,o.currency,o.duration_days,o.status,o.created_at,l.payment_link_id FROM offer_catalog o LEFT JOIN offer_payment_links l ON l.offer_id=o.id WHERE o.merchant_id=? ORDER BY o.created_at DESC LIMIT 100").bind(merchantId).all();
        return json({ offers:rows.results || [],platform_fee_bps:0 },200,origin);
      }
      if (request.method === "POST" && url.pathname.startsWith("/api/v1/offers/") && url.pathname.endsWith("/disable")) {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const offerId = url.pathname.split("/")[4];
        const result = await env.DB.prepare("UPDATE offer_catalog SET status='disabled' WHERE id=? AND merchant_id=? AND status='active'").bind(offerId,merchantId).run();
        if (!result.meta?.changes) return json({error:"Active offer not found"},404,origin);
        await env.DB.prepare("UPDATE payment_links SET status='disabled' WHERE id IN (SELECT payment_link_id FROM offer_payment_links WHERE offer_id=? AND merchant_id=?)").bind(offerId,merchantId).run();
        return json({id:offerId,status:"disabled"},200,origin);
      }
      if (request.method === "GET" && url.pathname === "/api/v1/subscriptions") {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({error:"Unauthorised"},401,origin);
        const rows = await env.DB.prepare("SELECT id,offer_id,transaction_id,customer_ref,customer_email,CASE WHEN status='active' AND datetime(expires_at)<=datetime('now') THEN 'expired' ELSE status END AS status,starts_at,expires_at,created_at FROM subscriptions WHERE merchant_id=? ORDER BY created_at DESC LIMIT 100").bind(merchantId).all();
        return json({subscriptions:rows.results || []},200,origin);
      }
      if (request.method === "POST" && url.pathname.startsWith("/api/v1/purchases/") && url.pathname.endsWith("/mark-delivered")) {
        const merchantId=await authenticate(request,env);
        if(!merchantId) return json({error:"Unauthorised"},401,origin);
        const purchaseId=url.pathname.split("/")[4];
        const purchase=await env.DB.prepare("SELECT id,transaction_id,kind,status FROM purchase_records WHERE id=? AND merchant_id=?").bind(purchaseId,merchantId).first();
        if(!purchase || purchase.kind!=="digital_product" || purchase.status!=="review") return json({error:"Digital product awaiting merchant delivery was not found"},404,origin);
        const result=await env.DB.batch([
          env.DB.prepare("UPDATE purchase_records SET status='fulfilled',fulfilled_at=datetime('now') WHERE id=? AND merchant_id=? AND kind='digital_product' AND status='review'").bind(purchaseId,merchantId),
          env.DB.prepare("UPDATE payment_fulfillments SET status='fulfilled',fulfilled_at=datetime('now') WHERE transaction_id=? AND merchant_id=? AND status='review'").bind(purchase.transaction_id,merchantId)
        ]);
        if(result[0]?.meta?.changes!==1) return json({error:"Purchase delivery status changed; refresh and retry"},409,origin);
        await env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,action,resource_type,resource_id) VALUES (?,?,?,'purchase',?)").bind(makeId(),merchantId,"digital_product.delivered",purchaseId).run();
        return json({id:purchaseId,status:"fulfilled"},200,origin);
      }
      if (request.method === "GET" && url.pathname === "/api/v1/bookings") {
        const merchantId=await authenticate(request,env);
        if(!merchantId) return json({error:"Unauthorised"},401,origin);
        const rows=await env.DB.prepare("SELECT id,offer_id,transaction_id,customer_ref,customer_email,booking_details_json,status,created_at,updated_at FROM booking_reservations WHERE merchant_id=? ORDER BY created_at DESC LIMIT 100").bind(merchantId).all();
        return json({bookings:rows.results || []},200,origin);
      }
      if (request.method === "POST" && url.pathname.startsWith("/api/v1/bookings/")) {
        const merchantId=await authenticate(request,env);
        if(!merchantId) return json({error:"Unauthorised"},401,origin);
        const parts=url.pathname.split("/");
        const bookingId=parts[4],action=parts[5];
        if(!bookingId || !["confirm","cancel"].includes(action)) return json({error:"Invalid booking action"},404,origin);
        const next=action==="confirm"?"confirmed":"cancelled";
        const allowed=action==="confirm"?"pending_schedule":"pending_schedule','confirmed";
        const sql=action==="confirm"
          ?"UPDATE booking_reservations SET status='confirmed',updated_at=datetime('now') WHERE id=? AND merchant_id=? AND status='pending_schedule'"
          :"UPDATE booking_reservations SET status='cancelled',updated_at=datetime('now') WHERE id=? AND merchant_id=? AND status IN ('pending_schedule','confirmed')";
        const result=await env.DB.prepare(sql).bind(bookingId,merchantId).run();
        if(!result.meta?.changes) return json({error:"Booking not found or status transition not allowed"},409,origin);
        await env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,action,resource_type,resource_id) VALUES (?,?,?,'booking',?)").bind(makeId(),merchantId,"booking."+action,bookingId).run();
        return json({id:bookingId,status:next},200,origin);
      }
      if (request.method === "POST" && url.pathname.startsWith("/api/v1/subscriptions/") && url.pathname.endsWith("/cancel")) {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({error:"Unauthorised"},401,origin);
        const subscriptionId = url.pathname.split("/")[4];
        const result = await env.DB.prepare("UPDATE subscriptions SET status='cancelled' WHERE id=? AND merchant_id=? AND status='active' AND expires_at>datetime('now')").bind(subscriptionId,merchantId).run();
        if (!result.meta?.changes) return json({error:"Active subscription not found"},404,origin);
        await env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,action,resource_type,resource_id) VALUES (?,?,?,'subscription',?)").bind(makeId(),merchantId,"subscription.cancelled",subscriptionId).run();
        return json({id:subscriptionId,status:"cancelled"},200,origin);
      }
      if (request.method === "GET" && url.pathname === "/api/v1/customer-entitlements") {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({error:"Unauthorised"},401,origin);
        const customerRef = String(url.searchParams.get("customer_ref") || "").trim().slice(0,120);
        const customerEmail = String(url.searchParams.get("customer_email") || "").trim().slice(0,254);
        if (!customerRef && !customerEmail) return json({error:"customer_ref or customer_email is required"},400,origin);
        const clauses = ["merchant_id=?","status='active'","expires_at>datetime('now')"];
        const binds = [merchantId];
        const identity = [];
        if (customerRef) { identity.push("customer_ref=?"); binds.push(customerRef); }
        if (customerEmail) { identity.push("customer_email=?"); binds.push(customerEmail); }
        clauses.push("(" + identity.join(" OR ") + ")");
        const rows = await env.DB.prepare("SELECT id,offer_id,starts_at,expires_at FROM subscriptions WHERE " + clauses.join(" AND ") + " ORDER BY expires_at DESC").bind(...binds).all();
        return json({entitlements:rows.results || [],active_subscription_count:(rows.results || []).length},200,origin);
      }
      if (request.method === "GET" && url.pathname === "/api/v1/purchases") {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({error:"Unauthorised"},401,origin);
        const rows = await env.DB.prepare("SELECT id,offer_id,transaction_id,customer_ref,customer_email,kind,status,fulfilled_at,created_at FROM purchase_records WHERE merchant_id=? ORDER BY created_at DESC LIMIT 100").bind(merchantId).all();
        return json({purchases:rows.results || []},200,origin);
      }
      if (request.method === "GET" && url.pathname === "/api/v1/billing/invoices") {
        const merchantId=await authenticate(request,env);
        if(!merchantId) return json({error:"Unauthorised"},401,origin);
        const rows=await env.DB.prepare("SELECT id,period_start,period_end,subtotal_minor,currency,status,due_at,paid_at,paid_reference,created_at FROM billing_invoices WHERE merchant_id=? ORDER BY created_at DESC LIMIT 100").bind(merchantId).all();
        return json({invoices:rows.results||[],note:"These are separate PAYNEX platform-service invoices; they do not reduce your customer payment settlements."},200,origin);
      }
      if (request.method === "POST" && url.pathname === "/api/v1/payment-links") {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const body = await request.json();
        const title = String(body.title || "").trim().slice(0, 120);
        const amountMinor = Number(body.amount_minor);
        const currency = String(body.currency || "INR").toUpperCase();
        if (!title || !Number.isSafeInteger(amountMinor) || amountMinor < 100 || amountMinor > 100000000 || !/^[A-Z]{3}$/.test(currency)) {
          return json({ error: "Valid title, amount_minor and ISO currency are required." }, 400, origin);
        }
        const linkId = makeId().replaceAll("-", "");
        await env.DB.prepare(
          "INSERT INTO payment_links (id,merchant_id,title,description,amount_minor,currency,expires_at) VALUES (?,?,?,?,?,?,?)"
        ).bind(linkId, merchantId, title, String(body.description || "").slice(0, 500), amountMinor, currency, body.expires_at || null).run();
        await env.DB.prepare(
          "INSERT INTO audit_logs (id,merchant_id,action,resource_type,resource_id) VALUES (?,?,?,'payment_link',?)"
        ).bind(makeId(), merchantId, "payment_link.created", linkId).run();
        return json({ id: linkId, url: "/api/pay/" + linkId, status: "active" }, 201, origin);
      }
      if (request.method === "GET" && url.pathname === "/api/v1/payment-links") {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const rows = await env.DB.prepare(
          "SELECT id,title,description,amount_minor,currency,status,expires_at,created_at FROM payment_links WHERE merchant_id=? ORDER BY created_at DESC LIMIT 100"
        ).bind(merchantId).all();
        return json({ payment_links: rows.results || [] }, 200, origin);
      }
      if (request.method === "POST" && url.pathname.startsWith("/api/v1/payment-links/") && url.pathname.endsWith("/disable")) {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const linkId = url.pathname.split("/")[4];
        const result = await env.DB.prepare(
          "UPDATE payment_links SET status='disabled' WHERE id=? AND merchant_id=? AND status='active'"
        ).bind(linkId, merchantId).run();
        if (!result.meta?.changes) return json({ error: "Active payment link not found" }, 404, origin);
        await env.DB.prepare(
          "INSERT INTO audit_logs (id,merchant_id,action,resource_type,resource_id) VALUES (?,?,?,'payment_link',?)"
        ).bind(makeId(), merchantId, "payment_link.disabled", linkId).run();
        return json({ id: linkId, status: "disabled" }, 200, origin);
      }
      if (request.method === "POST" && url.pathname === "/api/v1/webhooks") {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const body = await request.json();
        let target;
        try { target = new URL(String(body.url || "")); } catch { return json({ error: "A valid HTTPS webhook URL is required" }, 400, origin); }
        const allowedWebhookHosts = (env.WEBHOOK_ALLOWED_HOSTS || "")
          .split(",").map(host => host.trim().toLowerCase()).filter(Boolean);
        const targetHost = target.hostname.toLowerCase();
        if (
          target.protocol !== "https:" ||
          target.username || target.password ||
          target.port && target.port !== "443" ||
          !allowedWebhookHosts.includes(targetHost)
        ) {
          return json({
            error: "Webhook host is not allowed. Configure WEBHOOK_ALLOWED_HOSTS with exact, trusted HTTPS hostnames."
          }, 400, origin);
        }
        const endpointId = makeId();
        const secretBytes = crypto.getRandomValues(new Uint8Array(32));
        const secret = "pn_whsec_" + btoa(String.fromCharCode(...secretBytes)).replaceAll("+","-").replaceAll("/","_").replaceAll("=","");
        const secretHash = await sha256(secret);
        const encryptedSecret = await encryptSecret(secret, env.WEBHOOK_ENCRYPTION_KEY);
        await env.DB.prepare("INSERT INTO webhook_endpoints (id,merchant_id,url,secret_hash,secret_encrypted,enabled) VALUES (?,?,?,?,?,1)")
          .bind(endpointId, merchantId, target.toString(), secretHash, encryptedSecret).run();
        await env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,action,resource_type,resource_id) VALUES (?,?,?,'webhook_endpoint',?)")
          .bind(makeId(), merchantId, "webhook.created", endpointId).run();
        return json({ id: endpointId, url: target.toString(), enabled: true, signing_secret: secret, warning: "Copy the signing secret now. It will not be returned again." }, 201, origin);
      }
      if (request.method === "POST" && url.pathname.startsWith("/api/v1/webhooks/") && url.pathname.endsWith("/disable")) {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const endpointId = url.pathname.split("/")[4];
        const result = await env.DB.prepare(
          "UPDATE webhook_endpoints SET enabled=0 WHERE id=? AND merchant_id=? AND enabled=1"
        ).bind(endpointId, merchantId).run();
        if (!result.meta?.changes) return json({ error: "Enabled webhook endpoint not found" }, 404, origin);
        await env.DB.prepare(
          "UPDATE webhook_deliveries SET status='failed',next_attempt_at=NULL WHERE endpoint_id=? AND status='queued'"
        ).bind(endpointId).run();
        await env.DB.prepare(
          "INSERT INTO audit_logs (id,merchant_id,action,resource_type,resource_id) VALUES (?,?,?,'webhook_endpoint',?)"
        ).bind(makeId(), merchantId, "webhook.disabled", endpointId).run();
        return json({ id: endpointId, enabled: false }, 200, origin);
      }
      if (request.method === "GET" && url.pathname === "/api/v1/webhooks") {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const rows = await env.DB.prepare("SELECT id,url,enabled,created_at FROM webhook_endpoints WHERE merchant_id=? ORDER BY created_at DESC").bind(merchantId).all();
        return json({ webhooks: rows.results || [] }, 200, origin);
      }
      if (request.method === "GET" && url.pathname === "/api/v1/webhook-deliveries") {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const limitRaw = Number(url.searchParams.get("limit") || 25);
        const offsetRaw = Number(url.searchParams.get("offset") || 0);
        if (!Number.isInteger(limitRaw) || limitRaw < 1 || limitRaw > 100 ||
            !Number.isInteger(offsetRaw) || offsetRaw < 0 || offsetRaw > 10000) {
          return json({ error: "limit must be 1–100 and offset 0–10000" }, 400, origin);
        }
        const rows = await env.DB.prepare(
          "SELECT d.id,d.event_type,d.status,d.attempts,d.last_response_code,d.next_attempt_at,d.created_at,e.url,e.enabled AS endpoint_enabled,t.id AS transaction_id FROM webhook_deliveries d JOIN webhook_endpoints e ON e.id=d.endpoint_id JOIN transactions t ON t.id=d.transaction_id WHERE e.merchant_id=? ORDER BY d.created_at DESC LIMIT ? OFFSET ?"
        ).bind(merchantId, limitRaw, offsetRaw).all();
        return json({ deliveries: rows.results || [], pagination: { limit: limitRaw, offset: offsetRaw, has_more: (rows.results || []).length === limitRaw } }, 200, origin);
      }
      if (request.method === "POST" && url.pathname.startsWith("/api/v1/webhook-deliveries/") && url.pathname.endsWith("/retry")) {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const deliveryId = url.pathname.split("/")[4];
        const result = await env.DB.prepare(
          "UPDATE webhook_deliveries SET status='queued',attempts=0,last_response_code=NULL,next_attempt_at=datetime('now') WHERE id=? AND status='failed' AND endpoint_id IN (SELECT id FROM webhook_endpoints WHERE merchant_id=? AND enabled=1)"
        ).bind(deliveryId, merchantId).run();
        if (!result.meta?.changes) return json({ error: "Failed delivery or enabled endpoint not found" }, 404, origin);
        await env.DB.prepare(
          "INSERT INTO audit_logs (id,merchant_id,action,resource_type,resource_id) VALUES (?,?,?,'webhook_delivery',?)"
        ).bind(makeId(), merchantId, "webhook.delivery_retried", deliveryId).run();
        return json({ id: deliveryId, status: "queued" }, 200, origin);
      }
      if (request.method === "GET" && url.pathname === "/api/v1/summary") {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const [transactionStats, linkStats, recent] = await Promise.all([
          env.DB.prepare(
            "SELECT COUNT(*) AS total_transactions, SUM(CASE WHEN status='verified' THEN 1 ELSE 0 END) AS verified_count, SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END) AS pending_count, SUM(CASE WHEN status='failed' THEN 1 ELSE 0 END) AS failed_count, SUM(CASE WHEN status='refunded' THEN 1 ELSE 0 END) AS refunded_count, COALESCE(SUM(CASE WHEN status='verified' THEN amount_minor ELSE 0 END),0) AS verified_volume_minor FROM transactions WHERE merchant_id=?"
          ).bind(merchantId).first(),
          env.DB.prepare(
            "SELECT COUNT(*) AS total_links, SUM(CASE WHEN status='active' THEN 1 ELSE 0 END) AS active_links, SUM(CASE WHEN status='disabled' THEN 1 ELSE 0 END) AS disabled_links FROM payment_links WHERE merchant_id=?"
          ).bind(merchantId).first(),
          env.DB.prepare(
            "SELECT id,payment_link_id,amount_minor,currency,status,created_at FROM transactions WHERE merchant_id=? ORDER BY created_at DESC LIMIT 5"
          ).bind(merchantId).all()
        ]);
        return json({
          transactions: {
            total: transactionStats?.total_transactions || 0,
            verified: transactionStats?.verified_count || 0,
            pending: transactionStats?.pending_count || 0,
            failed: transactionStats?.failed_count || 0,
            refunded: transactionStats?.refunded_count || 0,
            verified_volume_minor: transactionStats?.verified_volume_minor || 0
          },
          payment_links: {
            total: linkStats?.total_links || 0,
            active: linkStats?.active_links || 0,
            disabled: linkStats?.disabled_links || 0
          },
          recent_transactions: recent.results || [],
          currency_note: "verified_volume_minor is expressed in the smallest currency unit and should be grouped by currency before cross-currency totals are shown."
        }, 200, origin);
      }
      if (request.method === "GET" && url.pathname === "/api/v1/analytics") {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const from = url.searchParams.get("from");
        const to = url.searchParams.get("to");
        const validDate = value => {
          if (!value || !/^\\d{4}-\\d{2}-\\d{2}$/.test(value)) return false;
          const parsed = new Date(value + "T00:00:00.000Z");
          return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
        };
        if ((from && !validDate(from)) || (to && !validDate(to))) {
          return json({ error: "Dates must use valid YYYY-MM-DD values" }, 400, origin);
        }
        if (from && to && from > to) return json({ error: "'from' must be on or before 'to'" }, 400, origin);
        if (from && to && (Date.parse(to) - Date.parse(from)) / 86400000 > 366) {
          return json({ error: "Date range cannot exceed 367 calendar days" }, 400, origin);
        }
        const clauses = ["merchant_id = ?"];
        const binds = [merchantId];
        if (from) { clauses.push("date(created_at) >= date(?)"); binds.push(from); }
        if (to) { clauses.push("date(created_at) <= date(?)"); binds.push(to); }
        const where = clauses.join(" AND ");
        const [daily, currencies, statuses] = await Promise.all([
          env.DB.prepare(
            "SELECT date(created_at) AS day, COUNT(*) AS transaction_count, SUM(CASE WHEN status='verified' THEN 1 ELSE 0 END) AS verified_count, COALESCE(SUM(CASE WHEN status='verified' THEN amount_minor ELSE 0 END),0) AS verified_volume_minor FROM transactions WHERE " + where + " GROUP BY date(created_at) ORDER BY day ASC LIMIT 367"
          ).bind(...binds).all(),
          env.DB.prepare(
            "SELECT currency, COUNT(*) AS verified_count, COALESCE(SUM(amount_minor),0) AS verified_volume_minor FROM transactions WHERE " + where + " AND status='verified' GROUP BY currency ORDER BY currency ASC"
          ).bind(...binds).all(),
          env.DB.prepare(
            "SELECT status, COUNT(*) AS transaction_count FROM transactions WHERE " + where + " GROUP BY status ORDER BY status ASC"
          ).bind(...binds).all()
        ]);
        return json({
          range: { from: from || null, to: to || null },
          daily: daily.results || [],
          verified_by_currency: currencies.results || [],
          status_breakdown: statuses.results || [],
          note: "Amounts use each currency's smallest unit. Do not combine different currencies into one total."
        }, 200, origin);
      }
      if (request.method === "GET" && url.pathname === "/api/v1/transactions") {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const allowedStatuses = new Set(["pending", "verified", "failed", "expired", "refunded"]);
        const status = url.searchParams.get("status");
        if (status && !allowedStatuses.has(status)) return json({ error: "Invalid status filter" }, 400, origin);
        const limit = Math.min(Math.max(Number.parseInt(url.searchParams.get("limit") || "25", 10) || 25, 1), 100);
        const offset = Math.max(Number.parseInt(url.searchParams.get("offset") || "0", 10) || 0, 0);
        const search = (url.searchParams.get("q") || "").trim().slice(0, 80);
        const from = url.searchParams.get("from");
        const to = url.searchParams.get("to");
        const validDate = value => {
          if (!value || !/^\\d{4}-\\d{2}-\\d{2}$/.test(value)) return false;
          const parsed = new Date(value + "T00:00:00.000Z");
          return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
        };
        if ((from && !validDate(from)) || (to && !validDate(to))) return json({ error: "Dates must use valid YYYY-MM-DD values" }, 400, origin);
        if (from && to && from > to) return json({ error: "'from' must be on or before 'to'" }, 400, origin);
        if (from && to && (Date.parse(to) - Date.parse(from)) / 86400000 > 366) return json({ error: "Date range cannot exceed 367 calendar days" }, 400, origin);
        const clauses = ["merchant_id = ?"];
        const binds = [merchantId];
        if (status) { clauses.push("status = ?"); binds.push(status); }
        if (from) { clauses.push("date(created_at) >= date(?)"); binds.push(from); }
        if (to) { clauses.push("date(created_at) <= date(?)"); binds.push(to); }
        if (search) { clauses.push("(id LIKE ? OR payer_reference LIKE ? OR provider_reference LIKE ?)"); const term = "%" + search.replaceAll("%", "\\%").replaceAll("_", "\\_") + "%"; binds.push(term, term, term); }
        const where = clauses.join(" AND ");
        const count = await env.DB.prepare("SELECT COUNT(*) AS total FROM transactions WHERE " + where).bind(...binds).first();
        const rows = await env.DB.prepare(
          "SELECT id,payment_link_id,amount_minor,currency,status,method,verification_source,payer_reference,provider_reference,created_at,updated_at FROM transactions WHERE " + where + " ORDER BY created_at DESC LIMIT ? OFFSET ?"
        ).bind(...binds, limit, offset).all();
        return json({ transactions: rows.results || [], pagination: { total: count?.total || 0, limit, offset, has_more: offset + limit < (count?.total || 0) } }, 200, origin);
      }
// PAYNEX 10-system API foundation (merchant-scoped; no customer-fund custody).
      const foundationExactRoutes = [
        "/api/v1/orders","/api/v1/payment-attempts","/api/v1/provider-connections",
        "/api/v1/routing-rules","/api/v1/reconciliation","/api/v1/reconciliation/rows","/api/v1/saas/billing","/api/v1/ledger/journals"
      ];
      const foundationNestedRoute =
        /^\/api\/v1\/payment-attempts\/[0-9a-f-]{36}\/confirm-direct-upi$/i.test(url.pathname) ||
        /^\/api\/v1\/reconciliation\/[0-9a-f-]{36}$/i.test(url.pathname) || /^\/api\/v1\/ledger\/journals\/[0-9a-f-]{36}$/i.test(url.pathname);
      if (url.pathname.startsWith("/api/v1/") && (foundationExactRoutes.includes(url.pathname) || foundationNestedRoute)) {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const body = request.method === "POST" ? await request.json().catch(() => ({})) : {};
        if (request.method === "POST" && url.pathname === "/api/v1/orders") {
          const amount = Number(body.amount_minor);
          const currency = String(body.currency || "INR").toUpperCase();
          const orderNumber = String(body.order_number || makeId()).slice(0,80);
          if (!Number.isSafeInteger(amount) || amount < 1 || amount > 10000000000 || !/^[A-Z]{3}$/.test(currency)) return json({error:"Valid positive amount_minor and ISO currency are required"},400,origin);
          if (body.offer_id) {
            const ownedOffer = await env.DB.prepare("SELECT id FROM offer_catalog WHERE id=? AND merchant_id=? AND status='active'").bind(String(body.offer_id),merchantId).first();
            if (!ownedOffer) return json({error:"offer_id must reference an active offer owned by this merchant"},400,origin);
          }
          const id = makeId();
          try {
            await env.DB.prepare("INSERT INTO orders (id,merchant_id,offer_id,order_number,customer_ref,customer_name,customer_email,amount_minor,currency,description,metadata_json,status) VALUES (?,?,?,?,?,?,?,?,?,?,?,'created')")
              .bind(id,merchantId,body.offer_id || null,orderNumber,String(body.customer_ref || "").slice(0,160) || null,String(body.customer_name || "").slice(0,160) || null,String(body.customer_email || "").slice(0,254) || null,amount,currency,String(body.description || "").slice(0,500),JSON.stringify(body.metadata && typeof body.metadata === "object" && !Array.isArray(body.metadata) ? body.metadata : {}).slice(0,4000)).run();
          } catch { return json({error:"Order could not be created; check offer ownership and unique order_number"},409,origin); }
          return json({id,order_number:orderNumber,amount_minor:amount,currency,status:"created"},201,origin);
        }
        if (request.method === "GET" && url.pathname === "/api/v1/orders") {
          const rows=await env.DB.prepare("SELECT id,order_number,customer_ref,customer_name,customer_email,amount_minor,currency,status,description,paid_at,created_at,updated_at FROM orders WHERE merchant_id=? ORDER BY created_at DESC LIMIT 100").bind(merchantId).all();
          return json({orders:rows.results || []},200,origin);
        }
        if (request.method === "POST" && url.pathname === "/api/v1/provider-connections") {
          const provider=String(body.provider_code || "").toLowerCase();
          const rail=String(body.rail_type || "");
          const environment=String(body.environment || "test");
          if (!/^[a-z0-9_-]{2,40}$/.test(provider) || !["upi_api","gateway"].includes(rail) || !["test","live"].includes(environment)) return json({error:"Invalid provider_code, rail_type or environment"},400,origin);
          const credential=body.credentials && typeof body.credentials === "object" && !Array.isArray(body.credentials) ? JSON.stringify(body.credentials) : "";
          if (credential.length > 12000) return json({error:"Provider credentials payload is too large"},413,origin);
          let encrypted=null;
          if (credential) {
            if (!env.WEBHOOK_ENCRYPTION_KEY) return json({error:"Credential encryption is not configured; connection not saved"},503,origin);
            encrypted=await encryptSecret(credential,env.WEBHOOK_ENCRYPTION_KEY);
          }
          const id=makeId();
          try {
            await env.DB.prepare("INSERT INTO merchant_payment_provider_connections (id,merchant_id,provider_code,rail_type,environment,status,credential_ciphertext,credential_key_version,public_config_json) VALUES (?,?,?,?,?,'pending_review',?,?,?)")
              .bind(id,merchantId,provider,rail,environment,encrypted,encrypted ? "v1" : null,JSON.stringify(redactPublicConfig(body.public_config && typeof body.public_config === "object" && !Array.isArray(body.public_config) ? body.public_config : {})).slice(0,4000)).run();
          } catch { return json({error:"Provider connection already exists or could not be saved"},409,origin); }
          return json({id,provider_code:provider,rail_type:rail,environment,status:"pending_review",credentials_returned:false},201,origin);
        }
        if (request.method === "GET" && url.pathname === "/api/v1/provider-connections") {
          const rows=await env.DB.prepare("SELECT id,provider_code,rail_type,environment,status,public_config_json,verified_at,created_at,updated_at,CASE WHEN credential_ciphertext IS NULL THEN 0 ELSE 1 END AS credentials_configured FROM merchant_payment_provider_connections WHERE merchant_id=? ORDER BY created_at DESC").bind(merchantId).all();
          return json({connections:rows.results || []},200,origin);
        }
        if (request.method === "POST" && url.pathname === "/api/v1/routing-rules") {
          const min=body.min_amount_minor == null ? null : Number(body.min_amount_minor);
          const max=body.max_amount_minor == null ? null : Number(body.max_amount_minor);
          const rails=Array.isArray(body.allowed_rails) ? [...new Set(body.allowed_rails)] : [];
          const currency=String(body.currency || "INR").toUpperCase();
          const feeMode=String(body.fee_mode || "merchant_absorbs");
          if (!rails.length || rails.some(x=>!["upi_api","gateway","direct_upi"].includes(x)) || !/^[A-Z]{3}$/.test(currency) || (min!==null && (!Number.isSafeInteger(min)||min<0)) || (max!==null && (!Number.isSafeInteger(max)||max<0)) || (min!==null&&max!==null&&min>max) || !["merchant_absorbs","customer_pays","disabled"].includes(feeMode)) return json({error:"Invalid routing rule"},400,origin);
          const id=makeId();
          await env.DB.prepare("INSERT INTO payment_routing_rules (id,merchant_id,priority,enabled,min_amount_minor,max_amount_minor,currency,allowed_rails_json,preferred_provider,fee_mode) VALUES (?,?,?,?,?,?,?,?,?,?)")
            .bind(id,merchantId,Math.max(1,Math.min(10000,Number(body.priority)||100)),body.enabled===false?0:1,min,max,currency,JSON.stringify(rails),String(body.preferred_provider || "").slice(0,40)||null,feeMode).run();
          return json({id,status:"saved",note:"Rules select only merchant-configured rails. They do not create provider access."},201,origin);
        }
        if (request.method === "GET" && url.pathname === "/api/v1/routing-rules") {
          const rows=await env.DB.prepare("SELECT id,priority,enabled,min_amount_minor,max_amount_minor,currency,allowed_rails_json,preferred_provider,fee_mode,created_at,updated_at FROM payment_routing_rules WHERE merchant_id=? ORDER BY priority ASC").bind(merchantId).all();
          return json({rules:rows.results || []},200,origin);
        }
        if (request.method === "POST" && url.pathname === "/api/v1/payment-attempts") {
          const orderId=String(body.order_id || "");
          const idem=String(request.headers.get("idempotency-key") || body.idempotency_key || "");
          if (!/^[0-9a-f-]{36}$/i.test(orderId) || !/^[A-Za-z0-9._:-]{8,128}$/.test(idem)) return json({error:"Valid order_id and idempotency-key (8-128 characters) are required"},400,origin);
          const order=await env.DB.prepare("SELECT id,amount_minor,currency,status FROM orders WHERE id=? AND merchant_id=?").bind(orderId,merchantId).first();
          if (!order) return json({error:"Order not found"},404,origin);
          if (order.status==="paid" || order.status==="cancelled" || order.status==="expired") return json({error:"Order cannot accept another payment attempt"},409,origin);
          const prior=await env.DB.prepare("SELECT id,order_id,rail_type,status,amount_minor,currency FROM payment_attempts WHERE merchant_id=? AND idempotency_key=?").bind(merchantId,idem).first();
          if (prior) {
            if (prior.order_id!==orderId || Number(prior.amount_minor)!==Number(order.amount_minor) || prior.currency!==order.currency) return json({error:"Idempotency key reused with different payment details"},409,origin);
            return json({attempt:prior,replayed:true},200,origin);
          }
          const active=await env.DB.prepare("SELECT id,status FROM payment_attempts WHERE merchant_id=? AND order_id=? AND status IN ('created','pending','unknown') ORDER BY created_at DESC LIMIT 1").bind(merchantId,orderId).first();
          if (active) return json({error:"An earlier attempt is unresolved; resolve it before trying another rail",active_attempt:active},409,origin);
          const connections=await env.DB.prepare("SELECT rail_type,provider_code FROM merchant_payment_provider_connections WHERE merchant_id=? AND status='active' AND environment='live'").bind(merchantId).all();
          const merchant=await env.DB.prepare("SELECT upi_id,business_name,upi_account_type,upi_ownership_verified FROM merchants WHERE id=?").bind(merchantId).first();
          const eligibleConnections=(connections.results||[]).filter(x=>PROVIDER_ADAPTERS.has(x.provider_code,x.rail_type));
          const available=[...new Set(eligibleConnections.map(x=>x.rail_type))];
          if (merchant?.upi_id && merchant.upi_account_type === "business" && Number(merchant.upi_ownership_verified) === 1) available.push("direct_upi");
          const ruleRows=await env.DB.prepare("SELECT id,priority,enabled,min_amount_minor,max_amount_minor,currency,allowed_rails_json,fee_mode FROM payment_routing_rules WHERE merchant_id=? AND enabled=1 ORDER BY priority ASC").bind(merchantId).all();
          let selected=null;
          for (const rule of ruleRows.results||[]) {
            if (rule.currency!==order.currency || (rule.min_amount_minor!=null&&order.amount_minor<rule.min_amount_minor) || (rule.max_amount_minor!=null&&order.amount_minor>rule.max_amount_minor)) continue;
            let choices=[]; try{choices=JSON.parse(rule.allowed_rails_json)}catch{}
            const rail=choices.find(x=>available.includes(x));
            if(rail){selected={rail,ruleId:rule.id,feeMode:rule.fee_mode};break;}
          }
          if(!selected){
            const rail=["upi_api","gateway","direct_upi"].find(x=>available.includes(x));
            if(rail) selected={rail,ruleId:null,feeMode:"merchant_absorbs"};
          }
          if(!selected) return json({error:"No implemented live adapter or approved business UPI profile is available. Provider connection records alone do not activate payment rails."},409,origin);
          const id=makeId();
          const provider=eligibleConnections.find(x=>x.rail_type===selected.rail)?.provider_code || null;
          let upiIntent=null;
          if(selected.rail==="direct_upi"){
            if(order.currency!=="INR" || order.amount_minor>100000000) return json({error:"Direct UPI intent supports INR amounts up to ₹10,00,000 per attempt"},400,origin);
            try { upiIntent=buildUpiIntent({upiId:merchant.upi_id,payeeName:merchant.business_name,amountMinor:order.amount_minor,currency:order.currency,transactionId:id}); }
            catch { return json({error:"Merchant UPI details are not valid for intent generation"},409,origin); }
          }
          const initialStatus=selected.rail==="direct_upi"?"pending":"created";
          await env.DB.batch([
            env.DB.prepare("INSERT INTO payment_attempts (id,merchant_id,order_id,rail_type,provider_code,status,amount_minor,currency,idempotency_key) VALUES (?,?,?,?,?,?,?,?,?)").bind(id,merchantId,orderId,selected.rail,provider,initialStatus,order.amount_minor,order.currency,idem),
            env.DB.prepare("UPDATE orders SET status='awaiting_payment',updated_at=datetime('now') WHERE id=? AND merchant_id=?").bind(orderId,merchantId),
            env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,action,resource_type,resource_id,metadata_json) VALUES (?,?,?,'payment_attempt',?,?)").bind(makeId(),merchantId,"payment_attempt.created",id,JSON.stringify({rail:selected.rail,provider}))
          ]);
          return json({attempt:{id,order_id:orderId,rail_type:selected.rail,provider_code:provider,status:initialStatus,amount_minor:order.amount_minor,currency:order.currency},upi_intent:upiIntent,routing:{rule_id:selected.ruleId,fee_mode:selected.feeMode},note:"Payment is not confirmed. UPI intent only starts a transfer; merchant bank evidence or an authorised provider confirmation is still required."},201,origin);
        }
        const directReviewRoute=url.pathname.match(/^\/api\/v1\/payment-attempts\/([0-9a-f-]{36})\/confirm-direct-upi$/i);
        if (request.method === "POST" && directReviewRoute) {
          const attemptId=directReviewRoute[1];
          const attempt=await env.DB.prepare("SELECT p.id,p.order_id,p.rail_type,p.status,p.amount_minor,p.currency,p.transaction_id,o.status AS order_status FROM payment_attempts p JOIN orders o ON o.id=p.order_id AND o.merchant_id=p.merchant_id WHERE p.id=? AND p.merchant_id=?").bind(attemptId,merchantId).first();
          if(!attempt) return json({error:"Payment attempt not found"},404,origin);
          if(attempt.rail_type!=="direct_upi" || !["created","pending","unknown"].includes(attempt.status) || attempt.transaction_id) return json({error:"Only an unresolved Direct UPI attempt can be reviewed"},409,origin);
          if(body.merchant_attests_received_credit!==true) return json({error:"Merchant must explicitly attest that the credit is visible in their own UPI/bank app"},400,origin);
          const reference=String(body.merchant_reference||"").trim().slice(0,120);
          const postedAt=String(body.credited_at||"").trim().slice(0,50);
          const amount=Number(body.credited_amount_minor);
          const currency=String(body.currency||attempt.currency).toUpperCase();
          if(reference.length<4 || !Number.isSafeInteger(amount) || amount!==Number(attempt.amount_minor) || currency!==attempt.currency || !postedAt || Number.isNaN(Date.parse(postedAt)) || Date.parse(postedAt)>Date.now()+5*60*1000) return json({error:"A valid merchant-side reference, exact credited amount, matching currency and valid credit time are required"},400,origin);
          if(attempt.order_status!=="awaiting_payment") return json({error:"Order is not awaiting payment"},409,origin);
          const duplicate=await env.DB.prepare("SELECT id FROM merchant_payment_confirmations WHERE merchant_id=? AND merchant_reference=?").bind(merchantId,reference).first();
          if(duplicate) return json({error:"This merchant reference has already been used"},409,origin);
          const confirmationId=makeId();
          const evidenceHash=await sha256(JSON.stringify({attemptId,reference,postedAt,amount,currency,actor:"merchant_attestation"}));
          try {
            const results=await env.DB.batch([
              env.DB.prepare("INSERT INTO merchant_payment_confirmations (id,merchant_id,order_id,payment_attempt_id,merchant_reference,amount_minor,currency,credited_at,attestation_hash,status) SELECT ?,p.merchant_id,p.order_id,p.id,?,?,?, ?,?,'merchant_confirmed' FROM payment_attempts p JOIN orders o ON o.id=p.order_id AND o.merchant_id=p.merchant_id AND o.status='awaiting_payment' AND o.amount_minor=p.amount_minor AND o.currency=p.currency WHERE p.id=? AND p.merchant_id=? AND p.rail_type='direct_upi' AND p.status IN ('created','pending','unknown') AND p.transaction_id IS NULL").bind(confirmationId,reference,amount,currency,postedAt,evidenceHash,attemptId,merchantId),
              env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,actor,action,resource_type,resource_id,metadata_json) SELECT ?,?,'merchant','payment.merchant_confirmed','payment_attempt',?,? WHERE EXISTS (SELECT 1 FROM merchant_payment_confirmations WHERE id=? AND merchant_id=?)").bind(makeId(),merchantId,attemptId,JSON.stringify({confirmation_id:confirmationId,merchant_reference:reference,amount_minor:amount,currency,credited_at:postedAt,bank_verified:false}),confirmationId,merchantId)
            ]);
            if(!results?.[0]?.meta?.changes) return json({error:"Attempt was already confirmed or its order is no longer awaiting payment"},409,origin);
          } catch { return json({error:"Could not record confirmation; check whether this merchant reference was already used"},409,origin); }
          return json({confirmation_id:confirmationId,attempt_id:attemptId,status:"merchant_confirmed",payment_attempt_status:attempt.status,order_status:attempt.order_status,bank_verified:false,automatic_bank_verification:false,fulfillment_triggered:false,webhook_queued:false,note:"Merchant attestation saved only. PAYNEX has not accessed the bank account; the payment is not bank-verified and the order remains awaiting payment. The merchant must apply its own fulfilment decision."},201,origin);
        }
        if (request.method === "GET" && url.pathname === "/api/v1/ledger/journals") {
          const rows=await env.DB.prepare("SELECT id,transaction_id,source,evidence_type,currency,total_minor,status,posted_at FROM ledger_journals WHERE merchant_id=? ORDER BY posted_at DESC LIMIT 100").bind(merchantId).all();
          return json({journals:rows.results||[],note:"Merchant accounting mirror only; these entries do not move or custody funds."},200,origin);
        }
        const ledgerDetail=url.pathname.match(/^\/api\/v1\/ledger\/journals\/([0-9a-f-]{36})$/i);
        if (request.method === "GET" && ledgerDetail) {
          const journal=await env.DB.prepare("SELECT id,transaction_id,source,evidence_type,evidence_reference_hash,currency,total_minor,status,posted_at FROM ledger_journals WHERE id=? AND merchant_id=?").bind(ledgerDetail[1],merchantId).first();
          if(!journal) return json({error:"Ledger journal not found"},404,origin);
          const entries=await env.DB.prepare("SELECT e.account_code,a.account_name,a.account_type,e.side,e.amount_minor,e.currency FROM ledger_entries e JOIN ledger_accounts a ON a.merchant_id=e.merchant_id AND a.account_code=e.account_code AND a.currency=e.currency WHERE e.journal_id=? AND e.merchant_id=? ORDER BY e.side DESC").bind(journal.id,merchantId).all();
          return json({journal,entries:entries.results||[]},200,origin);
        }
        if (request.method === "GET" && url.pathname === "/api/v1/payment-attempts") {
          const rows=await env.DB.prepare("SELECT p.id,p.order_id,p.transaction_id,p.rail_type,p.provider_code,p.provider_reference,p.status,p.amount_minor,p.currency,p.created_at,p.updated_at,c.id AS confirmation_id,c.merchant_reference,c.amount_minor AS confirmation_amount_minor,c.currency AS confirmation_currency,c.credited_at,c.status AS confirmation_status FROM payment_attempts p LEFT JOIN merchant_payment_confirmations c ON c.payment_attempt_id=p.id AND c.merchant_id=p.merchant_id WHERE p.merchant_id=? ORDER BY p.created_at DESC LIMIT 100").bind(merchantId).all();
          return json({attempts:rows.results || []},200,origin);
        }
        if (request.method === "GET" && url.pathname === "/api/v1/reconciliation") {
          const rows=await env.DB.prepare("SELECT id,source_type,file_name,status,total_rows,matched_rows,unmatched_rows,created_at,completed_at FROM reconciliation_batches WHERE merchant_id=? ORDER BY created_at DESC LIMIT 100").bind(merchantId).all();
          return json({batches:rows.results || []},200,origin);
        }
        const reconciliationDetail=url.pathname.match(/^\/api\/v1\/reconciliation\/([0-9a-f-]{36})$/i);
        if (request.method === "GET" && reconciliationDetail) {
          const batch=await env.DB.prepare("SELECT id,source_type,file_name,status,total_rows,matched_rows,unmatched_rows,created_at,completed_at FROM reconciliation_batches WHERE id=? AND merchant_id=?").bind(reconciliationDetail[1],merchantId).first();
          if(!batch) return json({error:"Reconciliation batch not found"},404,origin);
          const items=await env.DB.prepare("SELECT id,transaction_id,external_reference,amount_minor,currency,item_status,created_at FROM reconciliation_items WHERE batch_id=? AND merchant_id=? ORDER BY created_at ASC LIMIT 500").bind(batch.id,merchantId).all();
          return json({batch,items:items.results || []},200,origin);
        }
        if (request.method === "POST" && (url.pathname === "/api/v1/reconciliation/csv" || url.pathname === "/api/v1/reconciliation/rows")) return json({error:"Statement imports are disabled for this PAYNEX deployment. Use the no-upload merchant confirmation workflow instead."},410,origin);
        if (request.method === "GET" && url.pathname === "/api/v1/saas/billing") {
          const profile=await env.DB.prepare("SELECT billing_mode,fee_basis_points,grace_days,own_business_exempt FROM saas_billing_profiles WHERE merchant_id=?").bind(merchantId).first();
          const invoices=await env.DB.prepare("SELECT id,invoice_number,period_start,period_end,currency,subtotal_minor,tax_minor,total_minor,status,due_at,issued_at,paid_at FROM saas_invoices WHERE merchant_id=? ORDER BY created_at DESC LIMIT 50").bind(merchantId).all();
          return json({profile:profile||{billing_mode:"transaction_fee",fee_basis_points:100,grace_days:7,own_business_exempt:0},invoices:invoices.results||[],note:"SaaS invoices are separate from merchant payment settlement."},200,origin);
        }
      }
            return json({ error: "Not found" }, 404, origin);
    } catch {
      return json({ error: "Internal server error", request_id: makeId() }, 500, origin);
    }
  },
  async scheduled(controller, env, ctx) {
    const jobs=[deliverWebhookBatch(env),runVerificationMonitor(env),runLedgerRepair(env)];
    if(controller.cron==="0 2 1 * *"){
      const now=new Date();
      const firstThisMonth=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),1));
      const lastPreviousMonth=new Date(firstThisMonth.getTime()-86400000);
      const firstPreviousMonth=new Date(Date.UTC(lastPreviousMonth.getUTCFullYear(),lastPreviousMonth.getUTCMonth(),1));
      jobs.push(generateCommissionInvoices(env,firstPreviousMonth.toISOString().slice(0,10),lastPreviousMonth.toISOString().slice(0,10),7));
    }
    ctx.waitUntil(Promise.allSettled(jobs));
  }
};

        const adminAuth = await authenticateAdmin(request, env);
        if (!adminAuth.ok) return json({ error: adminAuth.error }, adminAuth.status, origin);
        if (request.method === "GET" && url.pathname === "/api/admin/session") {
          return json({ authenticated: true, auth_method: adminAuth.authMethod || "google", email: adminAuth.authMethod === "google" ? adminAuth.email : undefined }, 200, origin);
        }
        if (request.method === "GET" && url.pathname === "/api/admin/applications") {
          const status = url.searchParams.get("status") || "submitted";
          const allowed = ["submitted","under_review","more_info_required","approved","rejected","all"];
          if (!allowed.includes(status)) return json({ error: "Invalid application status" }, 400, origin);
          const query = "SELECT id,applicant_email,applicant_name,business_name,business_type,website,country,monthly_volume,use_case,status,gateway_status,review_note,merchant_id,created_at,updated_at FROM gateway_applications " + (status === "all" ? "" : "WHERE status=? ") + "ORDER BY created_at DESC LIMIT 100";
          const rows = status === "all" ? await env.DB.prepare(query).all() : await env.DB.prepare(query).bind(status).all();
          return json({ applications: rows.results || [] }, 200, origin);
        }
        const applicationDecision = url.pathname.match(/^\/api\/admin\/applications\/([0-9a-f-]{36})\/decision$/i);
        if (request.method === "POST" && applicationDecision) {
          const [, applicationId] = applicationDecision;
          const body = await request.json().catch(() => ({}));
          const decision = String(body.decision || "");
          const note = String(body.note || "").trim().slice(0, 500);
          if (!["approved","rejected","more_info_required","under_review"].includes(decision)) {
            return json({ error: "Invalid application decision" }, 400, origin);
          }
          const application = await env.DB.prepare("SELECT * FROM gateway_applications WHERE id=?").bind(applicationId).first();
          if (!application) return json({ error: "Gateway application not found" }, 404, origin);
          if (["approved","rejected"].includes(application.status)) return json({ error: "Application has already received a final decision" }, 409, origin);
          let merchantId = application.merchant_id || null;
          if (decision === "approved") {
            const existingMerchant = await env.DB.prepare("SELECT id FROM merchants WHERE lower(email)=lower(?) LIMIT 1").bind(application.applicant_email).first();
            merchantId = existingMerchant?.id || makeId();
            if (!existingMerchant) {
              await env.DB.prepare("INSERT INTO merchants (id,business_name,email,currency,status) VALUES (?,?,?,'INR','pending')")
                .bind(merchantId, application.business_name, application.applicant_email).run();
            }
          }
          const nextGatewayStatus = decision === "approved" ? "provider_pending" : application.gateway_status;
          await env.DB.prepare(
            "UPDATE gateway_applications SET status=?,gateway_status=?,review_note=?,reviewed_by=?,merchant_id=?,updated_at=datetime('now') WHERE id=?"
          ).bind(decision, nextGatewayStatus, note || null, adminAuth.email, merchantId, applicationId).run();
          await env.DB.prepare(
            "INSERT INTO audit_logs (id,merchant_id,actor,action,resource_type,resource_id,metadata_json) VALUES (?,?,? ,?,'gateway_application',?,?)"
          ).bind(makeId(), merchantId, adminAuth.email, "gateway_application."+decision, applicationId, JSON.stringify({ note: note || null })).run();
          return json({ application_id: applicationId, status: decision, gateway_status: nextGatewayStatus, merchant_id: merchantId, merchant_access: decision === "approved" ? "pending_admin_approval" : null, api_key_issued: false }, 200, origin);
        }
        if (request.method === "GET" && url.pathname === "/api/admin/reconciliation") {
          const status = url.searchParams.get("status") || "open";
          if (!["open","investigating","resolved","ignored"].includes(status)) return json({error:"Invalid case status"},400,origin);
          const rows = await env.DB.prepare("SELECT c.id,c.transaction_id,c.merchant_id,m.business_name,c.provider,c.reason_code,c.status,c.last_checked_at,c.created_at,t.amount_minor,t.currency,t.method,t.created_at AS transaction_created FROM reconciliation_cases c JOIN merchants m ON m.id=c.merchant_id JOIN transactions t ON t.id=c.transaction_id WHERE c.status=? ORDER BY c.created_at ASC LIMIT 100").bind(status).all();
          return json({cases:rows.results || []},200,origin);
        }
        if (request.method === "GET" && url.pathname === "/api/admin/risk-flags") {
          const rows = await env.DB.prepare("SELECT f.id,f.transaction_id,f.flag_code,f.severity,f.details_json,f.status,f.created_at,t.merchant_id,m.business_name FROM transaction_risk_flags f JOIN transactions t ON t.id=f.transaction_id JOIN merchants m ON m.id=t.merchant_id WHERE f.status='open' ORDER BY CASE f.severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,f.created_at DESC LIMIT 100").all();
          return json({flags:rows.results || []},200,origin);
        }
        if (request.method === "GET" && url.pathname === "/api/admin/verification-attempts") {
          const transactionId = String(url.searchParams.get("transaction_id") || "");
          if (!/^[0-9a-f-]{36}$/i.test(transactionId)) return json({error:"A valid transaction_id is required"},400,origin);
          const rows = await env.DB.prepare("SELECT id,transaction_id,provider,attempt_type,outcome,provider_reference,evidence_hash,reason_code,created_at FROM verification_attempts WHERE transaction_id=? ORDER BY created_at DESC LIMIT 100").bind(transactionId).all();
          return json({attempts:rows.results || []},200,origin);
        }
        const reconciliationAction = url.pathname.match(/^\/api\/admin\/reconciliation\/([0-9a-f-]{36})\/(investigate|resolve|ignore)$/i);
        if (request.method === "POST" && reconciliationAction) {
          const [,caseId,action] = reconciliationAction;
          const body = await request.json().catch(()=>({}));
          const note = String(body.note || "").trim().slice(0,500);
          if (!note) return json({error:"A non-empty audit note is required"},400,origin);
          const next = action === "investigate" ? "investigating" : action === "resolve" ? "resolved" : "ignored";
          const changed = await env.DB.prepare("UPDATE reconciliation_cases SET status=?,resolution_note=?,last_checked_at=datetime('now'),updated_at=datetime('now') WHERE id=? AND status IN ('open','investigating')").bind(next,note,caseId).run();
          if (!changed.meta?.changes) return json({error:"Open reconciliation case not found or already closed"},409,origin);
          const item = await env.DB.prepare("SELECT merchant_id,transaction_id FROM reconciliation_cases WHERE id=?").bind(caseId).first();
          await env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,actor,action,resource_type,resource_id,metadata_json) VALUES (?,?,'admin',?,'reconciliation_case',?,?)").bind(makeId(),item.merchant_id,"reconciliation."+action,caseId,JSON.stringify({transaction_id:item.transaction_id,note})).run();
          return json({id:caseId,status:next},200,origin);
        }
        const riskAction = url.pathname.match(/^\/api\/admin\/risk-flags\/([0-9a-f-]{36})\/(review|dismiss)$/i);
        if (request.method === "POST" && riskAction) {
          const [,flagId,action] = riskAction;
          const body = await request.json().catch(()=>({}));
          const note = String(body.note || "").trim().slice(0,500);
          if (!note) return json({error:"A non-empty audit note is required"},400,origin);
          const next = action === "review" ? "reviewed" : "dismissed";
          const changed = await env.DB.prepare("UPDATE transaction_risk_flags SET status=? WHERE id=? AND status='open'").bind(next,flagId).run();
          if (!changed.meta?.changes) return json({error:"Open risk flag not found or already reviewed"},409,origin);
          const item = await env.DB.prepare("SELECT t.merchant_id,f.transaction_id FROM transaction_risk_flags f JOIN transactions t ON t.id=f.transaction_id WHERE f.id=?").bind(flagId).first();
          await env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,actor,action,resource_type,resource_id,metadata_json) VALUES (?,?,'admin',?,'risk_flag',?,?)").bind(makeId(),item.merchant_id,"risk_flag."+action,flagId,JSON.stringify({transaction_id:item.transaction_id,note})).run();
          return json({id:flagId,status:next},200,origin);
        }
        if (request.method === "POST" && url.pathname === "/api/admin/merchants") {
          const body = await request.json().catch(() => ({}));
          const businessName = String(body.business_name || "").trim().slice(0,100);
          const email = String(body.email || "").trim().toLowerCase().slice(0,254);
          const upiId = String(body.upi_id || "").trim().slice(0,256) || null;
          if (businessName.length < 2) return json({error:"Business name must contain at least 2 characters"},400,origin);
          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({error:"A valid contact email is required"},400,origin);
          if (upiId && !/^[A-Za-z0-9._-]{2,128}@[A-Za-z0-9.-]{2,128}$/.test(upiId)) return json({error:"Invalid UPI ID"},400,origin);
          const existing = await env.DB.prepare("SELECT id FROM merchants WHERE lower(email)=lower(?) LIMIT 1").bind(email).first();
          if (existing) return json({error:"A merchant with this email already exists"},409,origin);
          const merchantId = makeId();
          await env.DB.prepare("INSERT INTO merchants (id,business_name,email,upi_id,currency,status) VALUES (?,?,?,?,'INR','pending')").bind(merchantId,businessName,email,upiId).run();
          await env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,actor,action,resource_type,resource_id,metadata_json) VALUES (?,?,'admin','merchant.created','merchant',?,?)").bind(makeId(),merchantId,merchantId,JSON.stringify({source:"admin_dashboard"})).run();
          return json({merchant_id:merchantId,business_name:businessName,email,status:"pending",next_step:"Admin approval is required before an API key is issued."},201,origin);
        }
        if (request.method === "GET" && url.pathname === "/api/admin/merchants") {
          const status = url.searchParams.get("status") || "pending";
          if (!["pending", "active", "suspended"].includes(status)) return json({ error: "Invalid merchant status" }, 400, origin);
          const rows = await env.DB.prepare(
            "SELECT m.id,m.business_name,m.email,m.upi_id,m.currency,m.status,m.created_at,(SELECT COUNT(*) FROM api_keys k WHERE k.merchant_id=m.id AND k.revoked_at IS NULL) AS active_key_count,EXISTS(SELECT 1 FROM merchant_limited_access a WHERE a.merchant_id=m.id AND a.revoked_at IS NULL) AS limited_access FROM merchants m WHERE m.status=? ORDER BY m.created_at DESC LIMIT 100"
          ).bind(status).all();
          return json({ merchants: rows.results || [] }, 200, origin);
        }
        const merchantReviewRoute = url.pathname.match(/^\/api\/admin\/merchants\/([0-9a-f-]{36})\/reviews$/i);
        if (request.method === "GET" && merchantReviewRoute) {
          const rows = await env.DB.prepare("SELECT id,review_type,status,reviewer_id,evidence_ref,notes,reviewed_at,created_at FROM merchant_review_records WHERE merchant_id=? ORDER BY created_at DESC").bind(merchantReviewRoute[1]).all();
          return json({reviews:rows.results || []},200,origin);
        }
        if (request.method === "POST" && merchantReviewRoute) {
          const body = await request.json().catch(() => ({}));
          const reviewType = String(body.review_type || "");
          const reviewStatus = String(body.status || "pending");
          if (!["identity","business","bank_ownership","risk"].includes(reviewType) || !["pending","approved","rejected","expired"].includes(reviewStatus)) return json({error:"Invalid review_type or status"},400,origin);
          const merchant = await env.DB.prepare("SELECT id,upi_id,upi_account_type FROM merchants WHERE id=?").bind(merchantReviewRoute[1]).first();
          if (!merchant) return json({error:"Merchant not found"},404,origin);
          if (reviewType === "bank_ownership" && reviewStatus === "approved" && (merchant.upi_account_type !== "business" || !merchant.upi_id)) return json({error:"Only a configured business UPI profile can pass bank ownership review"},409,origin);
          const id = makeId();
          await env.DB.prepare("INSERT INTO merchant_review_records (id,merchant_id,review_type,status,reviewer_id,evidence_ref,notes,reviewed_at) VALUES (?,?,?,?,?,?,?,CASE WHEN ? IN ('approved','rejected','expired') THEN datetime('now') ELSE NULL END)")
            .bind(id,merchant.id,reviewType,reviewStatus,adminAuth.email,String(body.evidence_ref||"").slice(0,500)||null,String(body.notes||"").slice(0,1000)||null,reviewStatus).run();
          if (reviewType === "bank_ownership") {
            await env.DB.prepare("UPDATE merchants SET upi_ownership_verified=CASE WHEN upi_account_type='business' AND upi_id IS NOT NULL AND ?='approved' THEN 1 ELSE 0 END WHERE id=?")
              .bind(reviewStatus,merchant.id).run();
          }
          await env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,actor,action,resource_type,resource_id,metadata_json) VALUES (?,? ,?,'merchant_review.created','merchant_review',?,?)")
            .bind(makeId(),merchant.id,adminAuth.email,id,JSON.stringify({review_type:reviewType,status:reviewStatus})).run();
          return json({id,merchant_id:merchant.id,review_type:reviewType,status:reviewStatus},201,origin);
        }
        const match = url.pathname.match(/^\/api\/admin\/merchants\/([0-9a-f-]{36})\/(approve|suspend|reactivate)$/i);
        if (request.method === "POST" && match) {
          const [, merchantId, action] = match;
          if (action === "approve") {
            const reviews = await env.DB.prepare("SELECT review_type,status FROM merchant_review_records WHERE merchant_id=? AND review_type IN ('identity','business','bank_ownership')").bind(merchantId).all();
            const approved = new Set((reviews.results || []).filter(x => x.status === "approved").map(x => x.review_type));
            if (!["identity","business","bank_ownership"].every(x => approved.has(x))) return json({error:"Merchant approval requires approved identity, business and bank ownership reviews.",required_reviews:["identity","business","bank_ownership"]},409,origin);
          }
          const nextStatus = action === "approve" || action === "reactivate" ? "active" : "suspended";
          const expectedStatus = action === "approve" ? "pending" : action === "suspend" ? "active" : "suspended";
          const updated = await env.DB.prepare("UPDATE merchants SET status=? WHERE id=? AND status=?")
            .bind(nextStatus, merchantId, expectedStatus).run();
          if (!updated.meta?.changes) return json({ error: "Merchant not found or status has changed" }, 409, origin);
          let issuedKey = null;
          if (action === "approve") {
            issuedKey = "pn_live_" + Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, "0")).join("");
            await env.DB.prepare("INSERT INTO api_keys (id,merchant_id,key_hash,label) VALUES (?,?,?,'Initial admin-approved key')")
              .bind(makeId(), merchantId, await sha256(issuedKey)).run();
          }
          await env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,actor,action,resource_type,resource_id) VALUES (?,?,'admin',?,'merchant',?)")
            .bind(makeId(), merchantId, "merchant." + action, merchantId).run();
          return json({ merchant_id: merchantId, status: nextStatus, ...(issuedKey ? { api_key: issuedKey, warning: "Copy this key now. It cannot be shown again." } : {}) }, 200, origin);
        }
        if (request.method === "POST" && url.pathname === "/api/admin/legacy-applications/import") {
          const rawBody = await request.text();
          if (rawBody.length > 1_000_000) return json({ error: "Legacy import file exceeds the 1 MB limit" }, 413, origin);
          const body = (() => { try { return JSON.parse(rawBody); } catch { return {}; } })();
          const items = Array.isArray(body) ? body : (body && typeof body === "object" ? body.applications : null);
          if (!Array.isArray(items) || items.length === 0) return json({ error: "A non-empty applications array is required" }, 400, origin);
          if (items.length > 500) return json({ error: "Import is limited to 500 applications per file" }, 413, origin);
          let imported = 0, skipped = 0, rejected = 0, merchantsCreated = 0;
          for (const item of items) {
            if (!item || typeof item !== "object") { rejected++; continue; }
            const legacyId = String(item.id || item.legacy_source_id || "").trim().slice(0, 120);
            const email = String(item.email || item.applicant_email || "").trim().toLowerCase().slice(0, 254);
            const businessName = String(item.businessName || item.business_name || "").trim().slice(0, 100);
            const businessType = String(item.businessType || item.business_type || "Legacy AppDeploy import").trim().slice(0, 80);
            const website = String(item.website || "").trim().slice(0, 500) || null;
            const country = String(item.country || "India").trim().slice(0, 60);
            const monthlyVolume = String(item.monthlyVolume || item.monthly_volume || "Not provided").trim().slice(0, 80);
            const useCase = String(item.useCase || item.use_case || "Imported from the legacy AppDeploy report; detailed payment use case was not included in the export.").trim().slice(0, 2000);
            if (!legacyId || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || businessName.length < 2) { rejected++; continue; }
            const existing = await env.DB.prepare("SELECT application_id FROM legacy_application_imports WHERE legacy_source_id=?").bind(legacyId).first();
            if (existing) { skipped++; continue; }
            const allowedStatuses = ["submitted","under_review","more_info_required","approved","rejected"];
            const candidateStatus = String(item.status || "submitted").toLowerCase();
            const status = allowedStatuses.includes(candidateStatus) ? candidateStatus : "submitted";
            const gatewayStatus = status === "approved" ? "provider_pending" : "not_configured";
            let merchantId = null;
            const existingMerchant = await env.DB.prepare("SELECT id FROM merchants WHERE lower(email)=lower(?) LIMIT 1").bind(email).first();
            if (existingMerchant) merchantId = existingMerchant.id;
            else if (status === "approved") {
              merchantId = makeId();
              await env.DB.prepare("INSERT INTO merchants (id,business_name,email,currency,status) VALUES (?,?,?,'INR','pending')").bind(merchantId,businessName,email).run();
              merchantsCreated++;
            }
            const applicantName = String(item.applicantName || item.applicant_name || "").trim().slice(0,100) || null;
            const reviewNote = String(item.reviewNote || item.review_note || "").trim().slice(0,500) || (status === "approved" ? "Imported as approved in legacy AppDeploy. Worker merchant access still requires separate manual approval." : null);
            const sourceDate = String(item.createdAt || item.created_at || "");
            const createdAt = sourceDate && !Number.isNaN(Date.parse(sourceDate)) ? new Date(sourceDate).toISOString() : new Date().toISOString();
            const id = makeId();
            await env.DB.prepare("INSERT INTO gateway_applications (id,applicant_email,applicant_name,business_name,business_type,website,country,monthly_volume,use_case,status,gateway_status,review_note,merchant_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
              .bind(id,email,applicantName,businessName,businessType,website,country,monthlyVolume,useCase,status,gatewayStatus,reviewNote,merchantId,createdAt,createdAt).run();
            await env.DB.prepare("INSERT INTO legacy_application_imports (legacy_source_id,application_id) VALUES (?,?)").bind(legacyId,id).run();
            await env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,actor,action,resource_type,resource_id,metadata_json) VALUES (?,?,?,'legacy_application.imported','gateway_application',?,?)")
              .bind(makeId(),merchantId,adminAuth.email,id,JSON.stringify({legacy_source_id:legacyId,legacy_status:status,api_key_issued:false})).run();
            imported++;
          }
          return json({ imported, skipped, rejected, merchants_created: merchantsCreated, api_keys_issued: 0, note: "Legacy application decisions were preserved; provider connection state was reset to pending/not configured for fresh verification, and no merchant API keys were issued. Approved legacy applications remain subject to separate Worker merchant approval." }, 200, origin);
        }
        if (request.method === "GET" && url.pathname === "/api/admin/overview") {
          const row = await env.DB.prepare(`SELECT
            (SELECT COUNT(*) FROM gateway_applications) AS applications_total,
            (SELECT COUNT(*) FROM gateway_applications WHERE status IN ('submitted','under_review','more_info_required')) AS applications_pending,
            (SELECT COUNT(*) FROM merchants WHERE status='pending') AS merchants_pending,
            (SELECT COUNT(*) FROM merchants WHERE status='active') AS merchants_active,
            (SELECT COUNT(*) FROM merchants WHERE status='suspended') AS merchants_suspended,
            (SELECT COUNT(*) FROM api_keys WHERE revoked_at IS NULL) AS active_api_keys,
            (SELECT COUNT(*) FROM refund_requests WHERE status='requested') AS refunds_pending,
            (SELECT COUNT(*) FROM reconciliation_cases WHERE status IN ('open','investigating')) AS reconciliation_open,
            (SELECT COUNT(*) FROM transaction_risk_flags WHERE status='open') AS risk_flags_open,
            (SELECT COUNT(*) FROM transactions) AS transactions_total`).first();
          return json({ environment: String(env.APP_ENV || "unknown"), provider_enabled: String(env.PAYTM_ENABLED || "false") === "true", counts: row || {} }, 200, origin);
        }
        if (request.method === "GET" && url.pathname === "/api/admin/health") {
          const result = await env.DB.prepare("SELECT COUNT(*) AS merchants FROM merchants").first();
          return json({ status: "ok", environment: String(env.APP_ENV || "unknown"), database: "connected", merchant_records: Number(result?.merchants || 0), payment_provider: String(env.PAYTM_ENABLED || "false") === "true" ? "configured_flag_enabled" : "not_enabled", google_auth: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET), email_auth: Boolean(env.RESEND_FROM_EMAIL), checked_at: new Date().toISOString() }, 200, origin);
        }
        if (request.method === "GET" && url.pathname === "/api/admin/audit") {
          const rows = await env.DB.prepare("SELECT a.id,a.merchant_id,a.actor,a.action,a.resource_type,a.resource_id,a.metadata_json,a.created_at,COALESCE(m.business_name,'PAYNEX Platform') AS business_name FROM audit_logs a LEFT JOIN merchants m ON m.id=a.merchant_id ORDER BY a.created_at DESC LIMIT 100").all();
          return json({ events: rows.results || [] }, 200, origin);
        }
        if (request.method === "GET" && url.pathname === "/api/admin/refunds") {
          const status=url.searchParams.get("status") || "requested";
          if(!["requested","approved_waiting_provider","rejected","settled"].includes(status)) return json({error:"Invalid refund status"},400,origin);
          const rows=await env.DB.prepare("SELECT r.id,r.transaction_id,r.merchant_id,m.business_name,r.amount_minor,r.currency,r.reason,r.status,r.provider_refund_id,r.created_at,r.updated_at FROM refund_requests r JOIN merchants m ON m.id=r.merchant_id WHERE r.status=? ORDER BY r.created_at ASC LIMIT 100").bind(status).all();
          return json({refunds:rows.results || []},200,origin);
        }
        const refundDecision=url.pathname.match(new RegExp("^/api/admin/refunds/([0-9a-f-]{36})/(approve|reject)$","i"));
        if(request.method==="POST" && refundDecision){
          const [,refundId,action]=refundDecision;
          const body=await request.json().catch(()=>({}));
          const reason=String(body.reason || "").trim().slice(0,300);
          const next=action==="approve"?"approved_waiting_provider":"rejected";
          const result=await env.DB.prepare("UPDATE refund_requests SET status=?,reviewed_by='admin',review_reason=?,updated_at=datetime('now') WHERE id=? AND status='requested'").bind(next,reason || null,refundId).run();
          if(!result.meta?.changes) return json({error:"Refund request not found or already reviewed"},409,origin);
          const refund=await env.DB.prepare("SELECT merchant_id,transaction_id FROM refund_requests WHERE id=?").bind(refundId).first();
          await env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,actor,action,resource_type,resource_id,metadata_json) VALUES (?,?,'admin',?,'refund',?,?)").bind(makeId(),refund.merchant_id,"refund."+action,refundId,JSON.stringify({reason:reason || null})).run();
          return json({id:refundId,status:next,provider_execution_required:action==="approve"},200,origin);
        }
        if (request.method === "GET" && url.pathname === "/api/admin/billing/journal/verify") {
          const entries=await env.DB.prepare("SELECT id,event_key,previous_hash,entry_hash,payload_json FROM billing_journal_entries ORDER BY created_at,id LIMIT 10001").all();
          const rows=entries.results||[];
          if(rows.length>10000) return json({verified:false,complete:false,entry_count:rows.length,error:"Journal exceeds the online verification limit; run an offline full-chain audit."},413,origin);
          const lineRows=await env.DB.prepare("SELECT entry_id,SUM(debit_minor) AS debits,SUM(credit_minor) AS credits FROM billing_journal_lines GROUP BY entry_id").all();
          const totals=new Map((lineRows.results||[]).map(x=>[x.entry_id,x]));
          const byPrevious=new Map(rows.map(x=>[x.previous_hash,x]));
          let cursor="0000000000000000000000000000000000000000000000000000000000000000";
          let verifiedCount=0,valid=true,reason=null;
          while(byPrevious.has(cursor)){
            const entry=byPrevious.get(cursor);
            const expected=await sha256(cursor+"."+entry.payload_json);
            const amounts=totals.get(entry.id);
            if(expected!==entry.entry_hash){valid=false;reason="hash_mismatch";break}
            if(!amounts || Number(amounts.debits)!==Number(amounts.credits) || Number(amounts.debits)<1){valid=false;reason="unbalanced_or_missing_lines";break}
            cursor=entry.entry_hash;verifiedCount++;
          }
          if(valid && verifiedCount!==rows.length){valid=false;reason="disconnected_or_forked_chain"}
          const state=await env.DB.prepare("SELECT last_hash FROM billing_journal_state WHERE id=1").first();
          if(valid && state?.last_hash!==cursor){valid=false;reason="chain_head_mismatch"}
          return json({verified:valid,complete:true,entry_count:rows.length,verified_entries:verifiedCount,chain_head:cursor,reason},200,origin);
        }
        if (request.method === "GET" && url.pathname === "/api/admin/billing/invoices") {
          const status = url.searchParams.get("status");
          if (status && !["open","paid","void"].includes(status)) return json({error:"Invalid invoice status"},400,origin);
          const rows = await env.DB.prepare("SELECT i.id,i.merchant_id,m.business_name,m.email,i.period_start,i.period_end,i.subtotal_minor,i.currency,i.status,i.due_at,i.paid_at,i.paid_reference,i.created_at,(SELECT COUNT(*) FROM billing_invoice_items x WHERE x.invoice_id=i.id) AS item_count FROM billing_invoices i JOIN merchants m ON m.id=i.merchant_id WHERE (? IS NULL OR i.status=?) ORDER BY i.created_at DESC LIMIT 200").bind(status||null,status||null).all();
          return json({invoices:rows.results||[]},200,origin);
        }
        if (request.method === "POST" && url.pathname === "/api/admin/billing/invoices/generate") {
          const body = await request.json().catch(()=>({}));
          const start = String(body.period_start||"");
          const end = String(body.period_end||"");
          const dueDays = Number(body.due_days ?? 7);
          const validBillingDate=value=>{if(!/^\\d{4}-\\d{2}-\\d{2}$/.test(value))return false;const parsed=new Date(value+"T00:00:00.000Z");return !Number.isNaN(parsed.getTime())&&parsed.toISOString().slice(0,10)===value;};
          if (!validBillingDate(start) || !validBillingDate(end) || start>end || !Number.isInteger(dueDays) || dueDays<1 || dueDays>60) return json({error:"Provide valid YYYY-MM-DD period dates and due_days from 1 to 60"},400,origin);
          const generated=await generateCommissionInvoices(env,start,end,dueDays);
          return json({generated:generated.length,invoices:generated,note:"Invoices record PAYNEX software fees separately; no customer payment or merchant settlement was altered."},200,origin);
        }
        const invoicePaidMatch=url.pathname.match(/^\/api\/admin\/billing\/invoices\/([0-9a-f-]{36})\/mark-paid$/i);
        if (request.method === "POST" && invoicePaidMatch) {
          const invoiceId=invoicePaidMatch[1];
          const body=await request.json().catch(()=>({}));
          const reference=String(body.payment_reference||"").trim().slice(0,160);
          const note=String(body.note||"").trim().slice(0,300);
          if(reference.length<4) return json({error:"A verifiable external payment reference (at least 4 characters) is required"},400,origin);
          const invoice=await env.DB.prepare("SELECT id,merchant_id,subtotal_minor,currency,status,paid_reference FROM billing_invoices WHERE id=?").bind(invoiceId).first();
          const duplicateReference=await env.DB.prepare("SELECT id FROM billing_invoices WHERE paid_reference=? AND id<>? LIMIT 1").bind(reference,invoiceId).first();
          if(duplicateReference) return json({error:"This external payment reference is already assigned to another invoice"},409,origin);
          if(!invoice || !["open","paid"].includes(invoice.status)) return json({error:"Invoice not found or void"},409,origin);
          if(invoice.status==="paid" && invoice.paid_reference!==reference) return json({error:"Invoice is already recorded as paid with a different reference"},409,origin);
          const extraStatements=invoice.status==="open"?[
            env.DB.prepare("UPDATE billing_invoices SET status='paid',paid_at=datetime('now'),paid_reference=?,paid_note=?,updated_at=datetime('now') WHERE id=? AND status='open'").bind(reference,note||null,invoiceId),
            env.DB.prepare("UPDATE commission_ledger SET status='collected',updated_at=datetime('now') WHERE id IN (SELECT commission_ledger_id FROM billing_invoice_items WHERE invoice_id=?) AND status='invoiced'").bind(invoiceId),
            env.DB.prepare("INSERT OR IGNORE INTO audit_logs (id,actor,action,resource_type,resource_id,metadata_json) VALUES (?,?,'billing.invoice_marked_paid','billing_invoice',?,?)").bind(makeId(),adminAuth.email,invoiceId,JSON.stringify({payment_reference:reference,note:note||null,amount_minor:invoice.subtotal_minor,currency:invoice.currency,manual_admin_attestation:true}))
          ]:[];
          const journal=await appendBillingJournal(env,"invoice-payment:"+invoiceId,invoice.merchant_id,invoice.currency,[
            {account_code:"cash_clearing",debit_minor:invoice.subtotal_minor,credit_minor:0},
            {account_code:"commission_receivable",debit_minor:0,credit_minor:invoice.subtotal_minor}
          ],{invoice_id:invoiceId,payment_reference:reference,manual_admin_attestation:true},extraStatements);
          if(!journal.appended && !journal.duplicate) return json({error:"Could not atomically record invoice payment"},500,origin);
          return json({invoice_id:invoiceId,status:"paid",payment_reference:reference,verification_mode:"manual_admin_attestation",note:"This records an administrator-confirmed external payment; it is not bank/UPI auto-verification."},200,origin);
        }
        if (request.method === "GET" && url.pathname === "/api/admin/commercial-settings") {
          const settings = await env.DB.prepare("SELECT settlement_model,commission_basis_points,commission_collection_mode,provider_split_approved,provider_name,provider_approval_reference,updated_by,updated_at FROM platform_commercial_settings WHERE id=1").first();
          return json({ settings: settings || { settlement_model:"direct_merchant",commission_basis_points:0,commission_collection_mode:"disabled",provider_split_approved:0,provider_name:null,provider_approval_reference:null }, safety: { live_collection_enabled:false, note:"A configured rate is not permission to collect. Provider split remains unavailable until an approved provider integration is implemented and independently verified." } },200,origin);
        }
        if (request.method === "GET" && url.pathname === "/api/admin/commercial-settings/preview") {
          const amountMinor = Number(url.searchParams.get("amount_minor"));
          const rate = Number(url.searchParams.get("commission_basis_points") || 0);
          if (!Number.isSafeInteger(amountMinor) || amountMinor < 1 || amountMinor > 10000000000 || ![0,100,200].includes(rate)) return json({error:"Provide a valid amount_minor and commission_basis_points of 0, 100 or 200"},400,origin);
          const feeMinor = Math.floor((amountMinor * rate + 5000) / 10000);
          return json({gross_amount_minor:amountMinor,commission_basis_points:rate,estimated_fee_minor:feeMinor,merchant_gross_settlement_minor:amountMinor,collection_status:"preview_only",money_moved:false,note:"Preview only. The merchant still receives the full gross amount in the current direct-settlement mode; no customer surcharge or deduction is applied."},200,origin);
        }
        if (request.method === "POST" && url.pathname === "/api/admin/commercial-settings") {
          const body = await request.json().catch(()=>({}));
          const settlement = String(body.settlement_model || "direct_merchant");
          const rate = Number(body.commission_basis_points ?? 0);
          const mode = String(body.commission_collection_mode || "disabled");
          const providerName = String(body.provider_name || "").trim().slice(0,100) || null;
          const approvalRef = String(body.provider_approval_reference || "").trim().slice(0,200) || null;
          const approved = body.provider_split_approved === true;
          if (!["direct_merchant","platform_managed"].includes(settlement) || ![0,100,200].includes(rate) || !["disabled","provider_split","separate_invoice"].includes(mode)) return json({error:"Invalid commercial settings"},400,origin);
          if (mode==="provider_split" && (!approved || !providerName || !approvalRef)) return json({error:"Provider split is locked. Record explicit provider approval, provider name and approval reference first."},409,origin);
          if (mode!=="disabled" && rate===0) return json({error:"A non-zero commission rate is required for a collection mode"},400,origin);
          if (settlement==="platform_managed") return json({error:"Platform-managed settlement is not enabled. Obtain the required authorised PA/provider arrangement and compliance review first; direct merchant settlement remains the supported default."},409,origin);
          await env.DB.prepare("UPDATE platform_commercial_settings SET settlement_model=?,commission_basis_points=?,commission_collection_mode=?,provider_split_approved=?,provider_name=?,provider_approval_reference=?,updated_by=?,updated_at=datetime('now') WHERE id=1")
            .bind(settlement,rate,mode,approved?1:0,providerName,approvalRef,adminAuth.email).run();
          await env.DB.prepare("INSERT INTO audit_logs (id,actor,action,resource_type,resource_id,metadata_json) VALUES (?,?,?,'platform_settings','commercial',?)")
            .bind(makeId(),adminAuth.email,"commercial_settings.updated",JSON.stringify({settlement_model:settlement,commission_basis_points:rate,commission_collection_mode:mode,provider_split_approved:approved,provider_name:providerName,provider_approval_reference:approvalRef})).run();
          const settings = await env.DB.prepare("SELECT settlement_model,commission_basis_points,commission_collection_mode,provider_split_approved,provider_name,provider_approval_reference,updated_by,updated_at FROM platform_commercial_settings WHERE id=1").first();
          return json({settings,live_collection_enabled:false,note:"Settings saved. Live commission collection is still disabled until a matching provider adapter, signed settlement evidence and end-to-end tests are implemented."},200,origin);
        }
        return json({ error: "Admin route not found" }, 404, origin);
      }

      if (request.method === "POST" && url.pathname === "/api/providers/paytm/callback") {
        const config = getPaytmConfig(env);
        if (!config.mid || !config.merchantKey) return json({error:"Paytm callback verification is not configured"},503,origin);
        const raw = await request.text();
        if (raw.length > 65536) return json({error:"Paytm callback too large"},413,origin);
        const params = Object.fromEntries(new URLSearchParams(raw).entries());
        if (!await verifyPaytmCallbackFields(params, config.merchantKey)) return json({error:"Invalid Paytm callback checksum"},401,origin);
        const orderId = String(params.ORDERID || params.ORDER_ID || "");
        if (!orderId) return json({error:"Paytm callback is missing ORDERID"},400,origin);
        const tx = await env.DB.prepare("SELECT id,amount_minor,currency,status,provider_order_id FROM transactions WHERE provider_code='paytm' AND provider_order_id=?").bind(orderId).first();
        if (!tx) return json({error:"PAYNEX transaction not found for Paytm order"},404,origin);
        if (tx.status === "verified") return json({received:true,duplicate:true,status:"verified"},200,origin);
        const result = await applyPaytmStatus(env, tx);
        return json({received:true,transaction_id:tx.id,status:result.status},200,origin);
      }
      if (request.method === "POST" && url.pathname === "/api/providers/upi-partner/webhook") {
        const secret=env.UPI_PROVIDER_WEBHOOK_SECRET || "";
        if(!secret) return json({error:"Authorised UPI partner webhook is not configured"},503,origin);
        const rawBody=await request.text();
        if(rawBody.length>1024*1024) return json({error:"Webhook payload too large"},413,origin);
        const signature=request.headers.get("x-paynex-bank-signature") || "";
        if(!await verifyHmacSha256Hex(secret,rawBody,signature)) return json({error:"Invalid bank/PSP signature"},401,origin);
        let payload;
        try{payload=JSON.parse(rawBody)}catch{return json({error:"Invalid JSON payload"},400,origin)}
        const eventId=request.headers.get("x-paynex-bank-event-id") || "";
        const payment=payload.data || {};
        const transactionId=String(payment.transaction_id || "");
        if(!eventId || eventId.length>200 || !transactionId || !Number.isSafeInteger(payment.amount_minor) || typeof payment.currency!=="string") return json({error:"Invalid signed payment event envelope"},400,origin);
        const prior=await env.DB.prepare("SELECT provider_event_id FROM provider_events WHERE provider='upi_partner' AND provider_event_id=?").bind(eventId).first();
        if(prior){
          if(payload.event==="refund.success" && payment.status==="settled") await reverseCommissionAccrual(env,transactionId);
          return json({received:true,duplicate:true},200,origin);
        }
        if(payload.event==="refund.success" && payment.status==="settled"){
          const refundId=String(payment.refund_id || "");
          if(!refundId) return json({error:"Settled refund event requires refund_id"},400,origin);
          const tx=await env.DB.prepare("SELECT id,amount_minor,currency,status FROM transactions WHERE id=?").bind(transactionId).first();
          if(!tx) return json({error:"PAYNEX transaction not found"},404,origin);
          if(tx.amount_minor!==payment.amount_minor || tx.currency!==payment.currency) return json({error:"Bank/PSP refund amount or currency mismatch; only full refunds are supported"},409,origin);
          const refund=await env.DB.prepare("SELECT id,status FROM refund_requests WHERE transaction_id=? AND merchant_id=(SELECT merchant_id FROM transactions WHERE id=?)").bind(transactionId,transactionId).first();
          if(!refund || refund.status!=="approved_waiting_provider" || tx.status!=="verified") return json({error:"Refund was not approved or transaction is not refundable"},409,origin);
          const changed=await env.DB.batch([
            env.DB.prepare("UPDATE transactions SET status='refunded',updated_at=datetime('now') WHERE id=? AND status='verified'").bind(transactionId),
            env.DB.prepare("UPDATE refund_requests SET status='settled',provider_refund_id=?,settled_at=datetime('now'),updated_at=datetime('now') WHERE id=? AND status='approved_waiting_provider'").bind(refundId,refund.id),
            env.DB.prepare("UPDATE purchase_records SET status='refunded',fulfilled_at=NULL WHERE transaction_id=?").bind(transactionId),
            env.DB.prepare("UPDATE subscriptions SET status='cancelled' WHERE transaction_id=? AND status='active'").bind(transactionId),
            env.DB.prepare("UPDATE booking_reservations SET status='cancelled',updated_at=datetime('now') WHERE transaction_id=? AND status IN ('pending_schedule','confirmed')").bind(transactionId),
            env.DB.prepare("INSERT OR IGNORE INTO provider_events (provider,provider_event_id,transaction_id) VALUES ('upi_partner',?,?)").bind(eventId,transactionId)
          ]);
          if(changed[0]?.meta?.changes!==1 || changed[1]?.meta?.changes!==1) return json({error:"Refund state changed during settlement processing"},409,origin);
          await reverseCommissionAccrual(env,transactionId);
          await enqueueVerifiedTransactionEvent(env,transactionId,"payment.refunded");
          await env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,actor,action,resource_type,resource_id) SELECT ?,merchant_id,'provider','refund.settled','refund',? FROM transactions WHERE id=?").bind(makeId(),refund.id,transactionId).run();
          return json({received:true,transaction_id:transactionId,status:"refunded"},200,origin);
        }
        if(payload.event!=="payment.success" || payment.status!=="settled" || !payment.payment_id) return json({error:"Expected a settled payment.success or refund.success event"},400,origin);
        const providerReference=String(payment.payment_id);
        const tx=await env.DB.prepare("SELECT id,amount_minor,currency,status,provider_reference FROM transactions WHERE id=?").bind(transactionId).first();
        if(!tx) return json({error:"PAYNEX transaction not found"},404,origin);
        if(tx.amount_minor!==payment.amount_minor || tx.currency!==payment.currency) return json({error:"Bank/PSP amount or currency mismatch"},409,origin);
        if(tx.status==="verified" && tx.provider_reference===providerReference){
          await recordCommissionAccrual(env,transactionId);
        const fulfillment=await fulfillVerifiedTransaction(env,transactionId);
          await env.DB.prepare("INSERT OR IGNORE INTO provider_events (provider,provider_event_id,transaction_id) VALUES ('upi_partner',?,?)").bind(eventId,transactionId).run();
          await enqueueVerifiedTransactionEvent(env,transactionId,"payment.succeeded");
          return json({received:true,duplicate:true,fulfillment},200,origin);
        }
        if(tx.status!=="pending" || tx.provider_reference && tx.provider_reference!==providerReference) return json({error:"Transaction is not eligible for verification"},409,origin);
        const evidenceHash=await sha256(rawBody);
        const updated=await env.DB.prepare("UPDATE transactions SET status='verified',method='upi_partner',provider_reference=?,verification_source='authorised_upi_partner_webhook',verified_at=datetime('now'),updated_at=datetime('now') WHERE id=? AND status='pending' AND amount_minor=? AND currency=?").bind(providerReference,transactionId,payment.amount_minor,payment.currency).run();
        if(!updated.meta?.changes) return json({error:"Transaction changed during verification"},409,origin);
        await postMerchantCollectionLedger(env,transactionId,"authorised_upi_partner_webhook",evidenceHash);
        const fulfillment=await fulfillVerifiedTransaction(env,transactionId);
        await env.DB.prepare("INSERT OR IGNORE INTO provider_events (provider,provider_event_id,transaction_id) VALUES ('upi_partner',?,?)").bind(eventId,transactionId).run();
        await enqueueVerifiedTransactionEvent(env,transactionId,"payment.succeeded");
        return json({received:true,transaction_id:transactionId,status:"verified",fulfillment},200,origin);
      }
      if (request.method === "GET" && url.pathname === "/health") {
        return json({ ok: true, service: "PAYNEX API", mode: "collection-only", payment_status_policy: "pending_until_authorised_verification" }, 200, origin);
      }
      if (request.method === "GET" && url.pathname.startsWith("/checkout/") && env.ASSETS) {
        const linkId = url.pathname.split("/").pop();
        if (!/^[a-f0-9]{32}$/i.test(linkId)) return json({error:"Invalid checkout link"},400,origin);
        const assetUrl = new URL("/checkout.html?link_id="+encodeURIComponent(linkId),request.url);
        return env.ASSETS.fetch(new Request(assetUrl,request));
      }
      if (request.method === "GET" && url.pathname.startsWith("/api/pay/status/")) {
        const transactionId = url.pathname.split("/").pop();
        const row = await env.DB.prepare("SELECT t.id,t.status,t.amount_minor,t.currency,t.verified_at,f.status AS fulfillment_status,s.expires_at AS subscription_expires_at FROM transactions t LEFT JOIN payment_fulfillments f ON f.transaction_id=t.id LEFT JOIN subscriptions s ON s.transaction_id=t.id WHERE t.id=?").bind(transactionId).first();
        if (!row) return json({error:"Transaction not found"},404,origin);
        return json({transaction_id:row.id,status:row.status,amount_minor:row.amount_minor,currency:row.currency,verified_at:row.verified_at,fulfillment_status:row.fulfillment_status || null,subscription_expires_at:row.subscription_expires_at || null},200,origin);
      }
      if (request.method === "GET" && url.pathname.startsWith("/api/pay/")) {
        const linkId = url.pathname.split("/").pop();
        const row = await env.DB.prepare(
          "SELECT p.id,p.title,p.description,p.amount_minor,p.currency,p.status,p.expires_at,m.business_name,m.upi_id,o.kind AS offer_kind,o.duration_days AS offer_duration_days FROM payment_links p JOIN merchants m ON m.id=p.merchant_id LEFT JOIN offer_payment_links opl ON opl.payment_link_id=p.id LEFT JOIN offer_catalog o ON o.id=opl.offer_id WHERE p.id=? AND p.status='active' AND m.status='active'"
        ).bind(linkId).first();
        if (!row) return json({ error: "Payment link not found or inactive" }, 404, origin);
        if (row.expires_at && Date.parse(row.expires_at) < Date.now()) return json({ error: "Payment link expired" }, 410, origin);
        return json({ payment_link: row, verification: "Payment remains pending until confirmed by an authorised provider." }, 200, origin);
      }
      if (request.method === "POST" && url.pathname.startsWith("/api/pay/") && url.pathname.endsWith("/initiate")) {
        const linkId = url.pathname.split("/")[3];
        const row = await env.DB.prepare(
          "SELECT p.id,p.merchant_id,p.amount_minor,p.currency,p.expires_at,m.upi_id,m.business_name,o.id AS offer_id,o.kind AS offer_kind FROM payment_links p JOIN merchants m ON m.id=p.merchant_id LEFT JOIN offer_payment_links opl ON opl.payment_link_id=p.id LEFT JOIN offer_catalog o ON o.id=opl.offer_id AND o.status='active' WHERE p.id=? AND p.status='active' AND m.status='active'"
        ).bind(linkId).first();
        if (!row) return json({ error: "Payment link not found or inactive" }, 404, origin);
        if (row.expires_at && Date.parse(row.expires_at) < Date.now()) return json({ error: "Payment link expired" }, 410, origin);
        const customerBody = await request.json().catch(() => ({}));
        const customerRef = String(customerBody.customer_ref || "").trim().slice(0,120) || null;
        const customerEmail = String(customerBody.customer_email || "").trim().slice(0,254) || null;
        if (customerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) return json({ error: "Invalid customer_email" }, 400, origin);
        const idempotencyKey = request.headers.get("idempotency-key");
        if (idempotencyKey && (idempotencyKey.length > 200 || !/^[!-~]+$/.test(idempotencyKey))) {
          return json({ error: "Invalid Idempotency-Key header" }, 400, origin);
        }
        const transactionId = makeId();
        const paytmEnabled = env.PAYTM_ENABLED === "true" && env.PAYTM_OWNER_MERCHANT_ID && env.PAYTM_OWNER_MERCHANT_ID === row.merchant_id;
        if (paytmEnabled && row.currency !== "INR") return json({error:"Paytm PG currently supports INR checkout only"},400,origin);
        if (paytmEnabled && (!env.PAYTM_MID || !env.PAYTM_MERCHANT_KEY)) return json({error:"Paytm is enabled but merchant credentials are not configured"},503,origin);
        const providerOrderId = paytmEnabled ? "PNX" + transactionId.replaceAll("-", "").toUpperCase() : null;
        let upiIntent = null;
        if (row.upi_id && !paytmEnabled) {
          try {
            upiIntent = buildUpiIntent({
              upiId: row.upi_id,
              payeeName: row.business_name,
              amountMinor: Number(row.amount_minor),
              currency: row.currency,
              transactionId
            });
          } catch {
            return json({ error: "Merchant UPI details are invalid; contact the merchant." }, 503, origin);
          }
        }
        const responseBody = paytmEnabled ? {
          transaction_id: transactionId,
          status: "pending",
          payment_provider: "paytm",
          provider_order_id: providerOrderId,
          message: "Complete Paytm Checkout; PAYNEX verifies final status server-to-server."
        } : {
          transaction_id: transactionId,
          status: "pending",
          upi_intent: upiIntent,
          message: "Opening a UPI app or returning from it does not confirm payment."
        };
        if (idempotencyKey) {
          const recordKey = await sha256(row.merchant_id + ":" + idempotencyKey);
          const results = await env.DB.batch([
            env.DB.prepare(
              "INSERT OR IGNORE INTO idempotency_keys (key,merchant_id,response_json) VALUES (?,?,?)"
            ).bind(recordKey, row.merchant_id, JSON.stringify(responseBody)),
            env.DB.prepare(
              "INSERT OR IGNORE INTO transactions (id,merchant_id,payment_link_id,amount_minor,currency,status,method,verification_source,provider_code,provider_order_id) SELECT ?,?,?,?,?, 'pending',?,?,?,? WHERE EXISTS (SELECT 1 FROM idempotency_keys WHERE key=? AND merchant_id=? AND response_json=?)"
            ).bind(transactionId, row.merchant_id, row.id, row.amount_minor, row.currency, paytmEnabled ? 'paytm_pg' : 'upi_intent', paytmEnabled ? 'paytm_pg' : 'unverified', paytmEnabled ? 'paytm' : null, providerOrderId, recordKey, row.merchant_id, JSON.stringify(responseBody))
          ]);
          if (!results[0]?.meta?.changes) {
            const prior = await env.DB.prepare(
              "SELECT response_json FROM idempotency_keys WHERE key=? AND merchant_id=?"
            ).bind(recordKey, row.merchant_id).first();
            if (!prior) return json({ error: "Could not resolve idempotent request; retry safely." }, 503, origin);
            let priorResponse;
            try { priorResponse = JSON.parse(prior.response_json); } catch {
              return json({ error: "Stored idempotency response is invalid; contact support." }, 503, origin);
            }
            const priorTransactionId = String(priorResponse.transaction_id || "");
            const priorTransaction = await env.DB.prepare(
              "SELECT payment_link_id,amount_minor,currency FROM transactions WHERE id=? AND merchant_id=?"
            ).bind(priorTransactionId, row.merchant_id).first();
            if (!priorTransaction) {
              return json({ error: "Original idempotent transaction is unavailable; contact support." }, 503, origin);
            }
            if (!matchesIdempotentPaymentRequest(priorTransaction, row)) {
              return json({ error: "Idempotency-Key was already used for a different payment request." }, 409, origin);
            }
            return json(priorResponse, 200, origin);
          }
        } else {
          await env.DB.prepare(
            "INSERT INTO transactions (id,merchant_id,payment_link_id,amount_minor,currency,status,method,verification_source,provider_code,provider_order_id) VALUES (?,?,?,?,?,'pending',?,?,?,?)"
          ).bind(transactionId, row.merchant_id, row.id, row.amount_minor, row.currency, paytmEnabled ? 'paytm_pg' : 'upi_intent', paytmEnabled ? 'paytm_pg' : 'unverified', paytmEnabled ? 'paytm' : null, providerOrderId).run();
        }
        if (row.offer_id) {
          await env.DB.prepare("INSERT OR IGNORE INTO payment_fulfillments (transaction_id,merchant_id,offer_id,customer_ref,customer_email,status) VALUES (?,?,?,?,?,'pending')").bind(transactionId,row.merchant_id,row.offer_id,customerRef,customerEmail).run();
        }
        if (paytmEnabled) {
          try {
            const config = getPaytmConfig(env);
            const callbackUrl = new URL("/api/providers/paytm/callback", request.url).toString();
            const checkout = await initiatePaytmPayment({
              ...config, orderId: providerOrderId, amountMinor: row.amount_minor,
              customerId: customerRef || transactionId, customerEmail, callbackUrl
            });
            const paytmResponse = {
              ...responseBody,
              paytm: {
                mid: config.mid, order_id: checkout.orderId, txn_token: checkout.txnToken,
                amount: checkout.amount,
                checkout_host: config.environment === "production" ? "secure.paytmpayments.com" : "securestage.paytmpayments.com"
              }
            };
            if (idempotencyKey) {
              const recordKey = await sha256(row.merchant_id + ":" + idempotencyKey);
              await env.DB.prepare("UPDATE idempotency_keys SET response_json=? WHERE key=? AND merchant_id=?").bind(JSON.stringify(paytmResponse), recordKey, row.merchant_id).run();
            }
            return json(paytmResponse, 201, origin);
          } catch (error) {
            await env.DB.prepare("INSERT INTO verification_attempts (id,transaction_id,provider,attempt_type,outcome,reason_code) VALUES (?,?,'paytm','status_api','error',?)").bind(makeId(), transactionId, String(error?.message || 'paytm_initiate_error').slice(0,180)).run();
            return json({error:"Paytm checkout could not be initiated; transaction remains pending for reconciliation.",transaction_id:transactionId},502,origin);
          }
        }
        return json(responseBody, 201, origin);
      }
      if (request.method === "POST" && url.pathname === "/api/checkout-sessions") {
        const body = await request.json().catch(() => ({}));
        const linkId = String(body.payment_link_id || "");
        if (!/^[a-f0-9]{32}$/i.test(linkId)) return json({ error: "A valid payment_link_id is required" }, 400, origin);
        const row = await env.DB.prepare("SELECT p.id,p.merchant_id,p.amount_minor,p.currency,p.expires_at,m.upi_id,m.business_name,o.id AS offer_id FROM payment_links p JOIN merchants m ON m.id=p.merchant_id LEFT JOIN offer_payment_links opl ON opl.payment_link_id=p.id LEFT JOIN offer_catalog o ON o.id=opl.offer_id AND o.status='active' WHERE p.id=? AND p.status='active' AND m.status='active'")
          .bind(linkId).first();
        if (!row) return json({ error: "Payment link not found or inactive" }, 404, origin);
        if (row.expires_at && Date.parse(row.expires_at) < Date.now()) return json({ error: "Payment link expired" }, 410, origin);
        const paytmEnabled = env.PAYTM_ENABLED === "true" && env.PAYTM_OWNER_MERCHANT_ID && env.PAYTM_OWNER_MERCHANT_ID === row.merchant_id;
        if ((paytmEnabled || row.currency === "INR") && row.currency !== "INR") return json({ error: "This checkout provider currently supports INR only." }, 400, origin);
        if (paytmEnabled && (!env.PAYTM_MID || !env.PAYTM_MERCHANT_KEY)) return json({ error: "Paytm is enabled but merchant credentials are not configured." }, 503, origin);
        if (!paytmEnabled && !row.upi_id) return json({ error: "Merchant has no direct UPI profile configured. Use an enabled official provider checkout." }, 409, origin);
        const customerRef = String(body.customer_ref || "").trim().slice(0,120) || null;
        const customerEmail = String(body.customer_email || "").trim().slice(0,254) || null;
        if (customerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) return json({ error: "Invalid customer_email" }, 400, origin);
        const transactionId = makeId();
        const preferences = await env.DB.prepare("SELECT unique_paise_enabled,max_offset_paise FROM merchant_checkout_preferences WHERE merchant_id=?").bind(row.merchant_id).first();
        let offset = 0;
        if (!paytmEnabled && preferences?.unique_paise_enabled === 1) {
          await env.DB.prepare("DELETE FROM merchant_unique_paise_slots WHERE datetime(expires_at)<=datetime('now')").run();
          const occupiedRows = await env.DB.prepare("SELECT offset_paise FROM merchant_unique_paise_slots WHERE merchant_id=? AND base_amount_minor=? AND datetime(expires_at)>datetime('now')").bind(row.merchant_id,row.amount_minor).all();
          offset = chooseUniquePaiseOffset({ occupiedOffsets:(occupiedRows.results||[]).map(x=>x.offset_paise),maxOffsetPaise:Number(preferences.max_offset_paise||3) });
          if (offset === null) return json({ error:"No unique-paise amount is currently available for this base amount. Retry later or disable the optional offset.", code:"UNIQUE_PAISE_CAPACITY" },409,origin);
          try {
            await env.DB.prepare("INSERT INTO merchant_unique_paise_slots (merchant_id,base_amount_minor,offset_paise,transaction_id,expires_at) VALUES (?,?,?,?,datetime('now','+30 minutes'))").bind(row.merchant_id,row.amount_minor,offset,transactionId).run();
          } catch {
            return json({ error:"A concurrent checkout reserved this unique-paise amount. Retry safely.",code:"UNIQUE_PAISE_RACE" },409,origin);
          }
        }
        const payableAmount = Number(row.amount_minor) + offset;
        if (!Number.isSafeInteger(payableAmount) || payableAmount > 100000000) return json({ error:"Payable amount exceeds supported UPI limit" },400,origin);
        let upiIntent = null;
        if (!paytmEnabled) {
          try { upiIntent = buildUpiIntent({ upiId:row.upi_id,payeeName:row.business_name,amountMinor:payableAmount,currency:row.currency,transactionId }); }
          catch {
            if (offset) await env.DB.prepare("DELETE FROM merchant_unique_paise_slots WHERE transaction_id=?").bind(transactionId).run();
            return json({ error:"Merchant UPI details are invalid; contact the merchant." },503,origin);
          }
        }
        const providerOrderId = paytmEnabled ? "PNX" + transactionId.replaceAll("-","").toUpperCase() : null;
        const paymentMethod = paytmEnabled ? "paytm_pg" : "upi_intent";
        const verificationSource = paytmEnabled ? "paytm_pg" : "unverified";
        const sessionId = makeId();
        const sessionToken = createCheckoutSessionToken();
        const tokenHash = await sha256(sessionToken);
        const expiresAt = new Date(Date.now()+30*60*1000).toISOString();
        const statements = [
          env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,action,resource_type,resource_id,metadata_json) VALUES (?,?,?,'checkout_session',?,?)").bind(makeId(),row.merchant_id,"checkout_session.created",sessionId,JSON.stringify({transaction_id:transactionId,base_amount_minor:row.amount_minor,amount_minor:payableAmount,unique_paise_offset_minor:offset})),
          env.DB.prepare("INSERT INTO transactions (id,merchant_id,payment_link_id,amount_minor,currency,status,method,verification_source,provider_code,provider_order_id,base_amount_minor,unique_paise_offset_minor) VALUES (?,?,?,?,?,'pending',?,?,?,?,?,?)").bind(transactionId,row.merchant_id,row.id,payableAmount,row.currency,paymentMethod,verificationSource,paytmEnabled?"paytm":null,providerOrderId,row.amount_minor,offset),
          env.DB.prepare("INSERT INTO checkout_sessions (id,transaction_id,merchant_id,token_hash,expires_at) VALUES (?,?,?,?,?)").bind(sessionId,transactionId,row.merchant_id,tokenHash,expiresAt)
        ];
        if (row.offer_id) statements.push(env.DB.prepare("INSERT OR IGNORE INTO payment_fulfillments (transaction_id,merchant_id,offer_id,customer_ref,customer_email,status) VALUES (?,?,?,?,?,'pending')").bind(transactionId,row.merchant_id,row.offer_id,customerRef,customerEmail));
        try { await env.DB.batch(statements); }
        catch {
          await env.DB.prepare("DELETE FROM merchant_unique_paise_slots WHERE transaction_id=?").bind(transactionId).run();
          return json({ error:"Could not create checkout session. No payment was initiated." },503,origin);
        }
        const checkoutSession = {id:sessionId,token:sessionToken,expires_at:expiresAt,events_url:"/api/checkout-sessions/"+sessionId+"/events"};
        if (paytmEnabled) {
          try {
            const config = getPaytmConfig(env);
            const checkout = await initiatePaytmPayment({ ...config,orderId:providerOrderId,amountMinor:payableAmount,customerId:customerRef||transactionId,customerEmail,callbackUrl:new URL("/api/providers/paytm/callback",request.url).toString() });
            return json({transaction_id:transactionId,status:"pending",amount_minor:payableAmount,base_amount_minor:Number(row.amount_minor),unique_paise_offset_minor:0,currency:row.currency,payment_provider:"paytm",paytm:{mid:config.mid,order_id:checkout.orderId,txn_token:checkout.txnToken,amount:checkout.amount,checkout_host:config.environment==="production"?"secure.paytmpayments.com":"securestage.paytmpayments.com"},checkout_session:checkoutSession,message:"Paytm checkout is initiated; PAYNEX confirms payment only after signed server-to-server status verification."},201,origin);
          } catch (error) {
            await env.DB.prepare("INSERT INTO verification_attempts (id,transaction_id,provider,attempt_type,outcome,reason_code) VALUES (?,?,'paytm','status_api','error',?)").bind(makeId(),transactionId,String(error?.message||"paytm_initiate_error").slice(0,180)).run();
            return json({error:"Paytm checkout could not be initiated; transaction remains pending for reconciliation.",transaction_id:transactionId},502,origin);
          }
        }
        return json({
          transaction_id:transactionId,status:"pending",amount_minor:payableAmount,base_amount_minor:Number(row.amount_minor),unique_paise_offset_minor:offset,currency:row.currency,upi_intent:upiIntent,payment_provider:"direct_upi",
          checkout_session:checkoutSession,
          message:"UPI intent is not payment confirmation. Status remains pending until an authorised bank/provider confirms the transaction."
        },201,origin);
      }
      const checkoutEventsMatch = url.pathname.match(/^\/api\/checkout-sessions\/([0-9a-f-]{36})\/events$/i);
      if (request.method === "GET" && checkoutEventsMatch) {
        const sessionId = checkoutEventsMatch[1];
        const token = String(url.searchParams.get("token") || "");
        if (!/^[a-f0-9]{64}$/.test(token)) return json({error:"A valid checkout session token is required"},401,origin);
        const session = await env.DB.prepare("SELECT id,transaction_id,merchant_id,token_hash,expires_at FROM checkout_sessions WHERE id=?").bind(sessionId).first();
        if (!session || Date.parse(session.expires_at) <= Date.now() || !await secretMatches(await sha256(token),session.token_hash)) return json({error:"Checkout session is invalid or expired"},401,origin);
        const encoder = new TextEncoder();
        let closed = false;
        const stream = new ReadableStream({
          start(controller) {
            const send = (event,data) => controller.enqueue(encoder.encode("event: "+event+"\ndata: "+JSON.stringify(data)+"\n\n"));
            const heartbeat = () => controller.enqueue(encoder.encode(": keep-alive\n\n"));
            const run = async () => {
              const started = Date.now();
              let last = "";
              try {
                while (!closed && Date.now()-started < 25000 && Date.parse(session.expires_at) > Date.now()) {
                  const row = await env.DB.prepare("SELECT t.id,t.status,t.amount_minor,t.currency,t.verified_at,f.status AS fulfillment_status,s.expires_at AS subscription_expires_at FROM transactions t LEFT JOIN payment_fulfillments f ON f.transaction_id=t.id LEFT JOIN subscriptions s ON s.transaction_id=t.id WHERE t.id=? AND t.merchant_id=?").bind(session.transaction_id,session.merchant_id).first();
                  if (!row) { send("error",{error:"Checkout transaction not found"}); break; }
                  const payload = buildCheckoutStatusPayload(row);
                  const signature = JSON.stringify(payload);
                  if (signature !== last) { send("status",payload); last = signature; }
                  if (["failed","expired","refunded"].includes(row.status) || (TERMINAL_CHECKOUT_STATES.includes(row.status) && row.status === "verified" && (!row.fulfillment_status || ["fulfilled","review"].includes(row.fulfillment_status)))) break;
                  heartbeat();
                  await new Promise(resolve => setTimeout(resolve,2000));
                }
                if (!closed) send("stream_end",{reconnect:true});
              } catch { if (!closed) send("error",{error:"Status stream temporarily unavailable"}); }
              finally { if (!closed) { closed=true; controller.close(); } }
            };
            run();
          },
          cancel() { closed = true; }
        });
        return new Response(stream,{status:200,headers:{"content-type":"text/event-stream; charset=utf-8","cache-control":"no-cache, no-transform","connection":"keep-alive","x-accel-buffering":"no","referrer-policy":"no-referrer","access-control-allow-origin":origin,"vary":"Origin"}});
      }
      if (request.method === "GET" && url.pathname === "/api/v1/merchant/checkout-preferences") {
        const merchantId = await authenticate(request,env);
        if (!merchantId) return json({error:"Unauthorised"},401,origin);
        const row = await env.DB.prepare("SELECT unique_paise_enabled,max_offset_paise,updated_at FROM merchant_checkout_preferences WHERE merchant_id=?").bind(merchantId).first();
        return json({unique_paise_enabled:Boolean(row?.unique_paise_enabled),max_offset_paise:Number(row?.max_offset_paise||3),updated_at:row?.updated_at||null},200,origin);
      }
      if (request.method === "POST" && url.pathname === "/api/v1/merchant/checkout-preferences") {
        const merchantId = await authenticate(request,env);
        if (!merchantId) return json({error:"Unauthorised"},401,origin);
        const body = await request.json().catch(()=>({}));
        const enabled = body.unique_paise_enabled === true;
        const maxOffset = Number(body.max_offset_paise ?? 3);
        if (!Number.isInteger(maxOffset) || maxOffset < 1 || maxOffset > 9) return json({error:"max_offset_paise must be an integer from 1 to 9"},400,origin);
        await env.DB.prepare("INSERT INTO merchant_checkout_preferences (merchant_id,unique_paise_enabled,max_offset_paise,updated_at) VALUES (?,?,?,datetime('now')) ON CONFLICT(merchant_id) DO UPDATE SET unique_paise_enabled=excluded.unique_paise_enabled,max_offset_paise=excluded.max_offset_paise,updated_at=datetime('now')").bind(merchantId,enabled?1:0,maxOffset).run();
        await env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,action,resource_type,resource_id,metadata_json) VALUES (?,?,?,'merchant_checkout_preferences',?,?)").bind(makeId(),merchantId,"checkout_preferences.updated",merchantId,JSON.stringify({unique_paise_enabled:enabled,max_offset_paise:maxOffset})).run();
        return json({unique_paise_enabled:enabled,max_offset_paise:maxOffset},200,origin);
      }
      if (request.method === "GET" && url.pathname === "/api/v1/merchant/provider-connections") {
        const merchantId = await authenticate(request,env);
        if (!merchantId) return json({error:"Unauthorised"},401,origin);
        const rows = await env.DB.prepare("SELECT id,provider_code,public_config_json,status,created_at,updated_at FROM merchant_provider_connections WHERE merchant_id=? ORDER BY created_at DESC").bind(merchantId).all();
        return json({connections:rows.results||[],note:"Credentials are never returned. Pending-review connections are not used for checkout."},200,origin);
      }
      if (request.method === "POST" && url.pathname === "/api/v1/merchant/provider-connections") {
        const merchantId = await authenticate(request,env);
        if (!merchantId) return json({error:"Unauthorised"},401,origin);
        const body = await request.json().catch(()=>({}));
        const providerCode = String(body.provider_code||"").toLowerCase();
        const adapter = getPaymentAdapter(providerCode);
        const credentials = body.credentials && typeof body.credentials === "object" && !Array.isArray(body.credentials) ? body.credentials : null;
        const credentialText = credentials ? JSON.stringify(credentials) : "";
        if (!adapter || !credentials || credentialText.length < 8 || credentialText.length > 12000) return json({error:"Supported provider_code and credentials object (8–12000 characters) are required"},400,origin);
        if (!env.WEBHOOK_ENCRYPTION_KEY) return json({error:"Credential encryption is unavailable; connection was not saved"},503,origin);
        const encrypted = await encryptSecret(credentialText,env.WEBHOOK_ENCRYPTION_KEY);
        const proposedConnectionId = makeId();
        await env.DB.prepare("INSERT INTO merchant_provider_connections (id,merchant_id,provider_code,credentials_encrypted,public_config_json,status) VALUES (?,?,?,?,?,'pending_review') ON CONFLICT(merchant_id,provider_code) DO UPDATE SET credentials_encrypted=excluded.credentials_encrypted,public_config_json=excluded.public_config_json,status='pending_review',updated_at=datetime('now')").bind(proposedConnectionId,merchantId,providerCode,encrypted,JSON.stringify({capabilities:adapter.capabilities,adapter_status:adapter.adapter_status,checkout_enabled:false})).run();
        const savedConnection = await env.DB.prepare("SELECT id FROM merchant_provider_connections WHERE merchant_id=? AND provider_code=?").bind(merchantId,providerCode).first();
        const connectionId = savedConnection?.id || proposedConnectionId;
        await env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,action,resource_type,resource_id,metadata_json) VALUES (?,?,?,'provider_connection',?,?)").bind(makeId(),merchantId,"provider_connection.submitted",connectionId,JSON.stringify({provider_code:providerCode,status:"pending_review"})).run();
        return json({provider_code:providerCode,status:"pending_review",checkout_enabled:false,adapter_status:adapter.adapter_status,note:"Credentials encrypted at rest and not returned. This adapter is not yet live; official provider onboarding and signed verification integration are required."},202,origin);
      }
      if (request.method === "GET" && url.pathname === "/api/v1/merchant/upi") {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const profile = await env.DB.prepare("SELECT upi_id,upi_account_type,upi_ownership_verified,business_name,currency FROM merchants WHERE id=? AND status='active'").bind(merchantId).first();
        if (!profile) return json({ error: "Active merchant profile not found" }, 404, origin);
        return json({
          upi_id: profile.upi_id || "",
          business_name: profile.business_name || "",
          currency: profile.currency || "INR",
          account_type: profile.upi_account_type || "personal",
          ownership_verified: Number(profile.upi_ownership_verified) === 1,
          public_collection_eligible: Boolean(profile.upi_id && profile.upi_account_type === "business" && Number(profile.upi_ownership_verified) === 1),
          collection_mode: "upi_intent_unverified",
          note: "Personal UPI profiles are for private testing only. Public Direct UPI checkout requires administrator-approved business UPI ownership."
        }, 200, origin);
      }
      if (request.method === "POST" && url.pathname === "/api/v1/merchant/upi") {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const body = await request.json().catch(() => ({}));
        let upiId;
        try { upiId = validateMerchantUpiId(body.upi_id); }
        catch (error) { return json({ error: error.message }, 400, origin); }
        const accountType = body.account_type === "business" ? "business" : "personal";
        const changed = await env.DB.prepare(
          "UPDATE merchants SET upi_id=?,upi_account_type=?,upi_ownership_verified=0 WHERE id=? AND status='active'"
        ).bind(upiId, accountType, merchantId).run();
        if (!changed.meta?.changes) return json({ error: "Active merchant profile not found" }, 404, origin);
        await env.DB.prepare(
          "INSERT INTO audit_logs (id,merchant_id,action,resource_type,resource_id,metadata_json) VALUES (?,?,?,'merchant',?,?)"
        ).bind(makeId(), merchantId, "merchant.upi_id.updated", merchantId, JSON.stringify({ upi_id_configured: true, account_type: accountType })).run();
        return json({
          upi_id_configured: true,
          account_type: accountType,
          collection_mode: "upi_intent_unverified",
          live_subscription_activation: false,
          message: accountType === "personal"
            ? "Personal UPI ID saved for UPI intent/manual testing only. Do not use it for public commercial collections unless your bank and applicable rules permit it. PAYNEX will keep every payment pending until an authorised provider confirms it server-to-server."
            : "UPI ID saved. Business status and ownership are not verified. UPI intent does not confirm payment; authorised provider verification is required."
        }, 200, origin);
      }
      if (request.method === "GET" && url.pathname === "/api/v1/api-keys") {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const rows = await env.DB.prepare(
          "SELECT id,label,last_used_at,created_at FROM api_keys WHERE merchant_id=? AND revoked_at IS NULL ORDER BY created_at DESC"
        ).bind(merchantId).all();
        return json({ api_keys: rows.results || [] }, 200, origin);
      }
      if (request.method === "POST" && url.pathname === "/api/v1/api-keys") {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const body = await request.json().catch(() => ({}));
        const label = String(body.label || "Rotated key").trim().slice(0, 80) || "Rotated key";
        const bytes = crypto.getRandomValues(new Uint8Array(32));
        const apiKey = "pn_live_" + btoa(String.fromCharCode(...bytes)).replaceAll("+","-").replaceAll("/","_").replaceAll("=","");
        const keyId = makeId();
        await env.DB.prepare(
          "INSERT INTO api_keys (id,merchant_id,key_hash,label) VALUES (?,?,?,?)"
        ).bind(keyId, merchantId, await sha256(apiKey), label).run();
        await env.DB.prepare(
          "INSERT INTO audit_logs (id,merchant_id,action,resource_type,resource_id) VALUES (?,?,?,'api_key',?)"
        ).bind(makeId(), merchantId, "api_key.created", keyId).run();
        return json({ id: keyId, label, api_key: apiKey, warning: "Copy this key now. It will not be shown again." }, 201, origin);
      }
      if (request.method === "POST" && url.pathname.startsWith("/api/v1/api-keys/") && url.pathname.endsWith("/revoke")) {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const keyId = url.pathname.split("/")[4];
        const result = await env.DB.prepare(
          "UPDATE api_keys SET revoked_at=datetime('now') WHERE id=? AND merchant_id=? AND revoked_at IS NULL"
        ).bind(keyId, merchantId).run();
        if (!result.meta?.changes) return json({ error: "Active API key not found" }, 404, origin);
        await env.DB.prepare(
          "INSERT INTO audit_logs (id,merchant_id,action,resource_type,resource_id) VALUES (?,?,?,'api_key',?)"
        ).bind(makeId(), merchantId, "api_key.revoked", keyId).run();
        return json({ id: keyId, revoked: true }, 200, origin);
      }
      if (request.method === "GET" && url.pathname === "/api/v1/audit-logs") {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const urlParams = url.searchParams;
        const limitRaw = Number(urlParams.get("limit") || 25);
        const offsetRaw = Number(urlParams.get("offset") || 0);
        if (!Number.isInteger(limitRaw) || limitRaw < 1 || limitRaw > 100 ||
            !Number.isInteger(offsetRaw) || offsetRaw < 0 || offsetRaw > 10000) {
          return json({ error: "limit must be 1–100 and offset must be 0–10000" }, 400, origin);
        }
        const rows = await env.DB.prepare(
          "SELECT id,actor,action,resource_type,resource_id,created_at FROM audit_logs WHERE merchant_id=? ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?"
        ).bind(merchantId, limitRaw, offsetRaw).all();
        return json({ audit_logs: rows.results || [], pagination: { limit: limitRaw, offset: offsetRaw, has_more: (rows.results || []).length === limitRaw } }, 200, origin);
      }
      if (request.method === "GET" && url.pathname === "/api/v1/refunds") {
        const merchantId=await authenticate(request,env);
        if(!merchantId) return json({error:"Unauthorised"},401,origin);
        const rows=await env.DB.prepare("SELECT id,transaction_id,amount_minor,currency,reason,status,provider_refund_id,review_reason,created_at,updated_at,settled_at FROM refund_requests WHERE merchant_id=? ORDER BY created_at DESC LIMIT 100").bind(merchantId).all();
        return json({refunds:rows.results || [],note:"Approval is not a money movement; settlement is recorded only after the authorised partner confirms the refund."},200,origin);
      }
      if (request.method === "POST" && url.pathname === "/api/v1/refunds") {
        const merchantId=await authenticate(request,env);
        if(!merchantId) return json({error:"Unauthorised"},401,origin);
        const body=await request.json().catch(()=>({}));
        const transactionId=String(body.transaction_id || "");
        const reason=String(body.reason || "").trim().slice(0,500);
        if(!/^[0-9a-f-]{36}$/i.test(transactionId) || !reason) return json({error:"transaction_id and refund reason are required"},400,origin);
        const tx=await env.DB.prepare("SELECT id,amount_minor,currency,status FROM transactions WHERE id=? AND merchant_id=?").bind(transactionId,merchantId).first();
        if(!tx || tx.status!=="verified") return json({error:"Only verified merchant transactions can be refunded"},409,origin);
        const id=makeId();
        try{
          await env.DB.prepare("INSERT INTO refund_requests (id,merchant_id,transaction_id,amount_minor,currency,reason,status) VALUES (?,?,?,?,?,?,'requested')").bind(id,merchantId,transactionId,tx.amount_minor,tx.currency,reason).run();
        }catch{return json({error:"A refund request already exists or could not be created"},409,origin)}
        await env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,action,resource_type,resource_id) VALUES (?,?,?,'refund',?)").bind(makeId(),merchantId,"refund.requested",id).run();
        return json({id,transaction_id:transactionId,amount_minor:tx.amount_minor,currency:tx.currency,status:"requested",refund_type:"full"},201,origin);
      }
      if (request.method === "POST" && url.pathname === "/api/v1/offers") {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const body = await request.json().catch(() => ({}));
        const title = String(body.title || "").trim().slice(0, 120);
        const kind = String(body.kind || "product");
        const kinds = new Set(["subscription","product","digital_product","booking","wallet_topup","membership","donation","invoice","custom"]);
        const amountMinor = Number(body.amount_minor);
        const currency = String(body.currency || "INR").toUpperCase();
        const durationDays = body.duration_days == null ? null : Number(body.duration_days);
        if (!title || !kinds.has(kind) || !Number.isSafeInteger(amountMinor) || amountMinor < 1 || amountMinor > 100000000 || !/^[A-Z]{3}$/.test(currency)) return json({ error: "Valid title, kind, amount_minor and ISO currency are required" }, 400, origin);
        if ((kind === "subscription" || kind === "membership") && (!Number.isInteger(durationDays) || durationDays < 1 || durationDays > 3660)) return json({ error: "Subscription and membership offers require duration_days from 1 to 3660" }, 400, origin);
        const offerId = makeId();
        const linkId = makeId().replaceAll("-","");
        const metadata = body.metadata && typeof body.metadata === "object" && !Array.isArray(body.metadata) ? JSON.stringify(body.metadata).slice(0,4000) : "{}";
        await env.DB.batch([
          env.DB.prepare("INSERT INTO payment_links (id,merchant_id,title,description,amount_minor,currency,expires_at) VALUES (?,?,?,?,?,?,?)").bind(linkId,merchantId,title,String(body.description || "").slice(0,500),amountMinor,currency,body.expires_at || null),
          env.DB.prepare("INSERT INTO offer_catalog (id,merchant_id,kind,title,amount_minor,currency,duration_days,metadata_json) VALUES (?,?,?,?,?,?,?,?)").bind(offerId,merchantId,kind,title,amountMinor,currency,durationDays,metadata),
          env.DB.prepare("INSERT INTO offer_payment_links (payment_link_id,offer_id,merchant_id) VALUES (?,?,?)").bind(linkId,offerId,merchantId)
        ]);
        return json({ id:offerId,payment_link_id:linkId,checkout_url:"/checkout/"+linkId,kind,title,amount_minor:amountMinor,currency,duration_days:durationDays,platform_fee_bps:0 },201,origin);
      }
      if (request.method === "GET" && url.pathname === "/api/v1/offers") {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const rows = await env.DB.prepare("SELECT o.id,o.kind,o.title,o.amount_minor,o.currency,o.duration_days,o.status,o.created_at,l.payment_link_id FROM offer_catalog o LEFT JOIN offer_payment_links l ON l.offer_id=o.id WHERE o.merchant_id=? ORDER BY o.created_at DESC LIMIT 100").bind(merchantId).all();
        return json({ offers:rows.results || [],platform_fee_bps:0 },200,origin);
      }
      if (request.method === "POST" && url.pathname.startsWith("/api/v1/offers/") && url.pathname.endsWith("/disable")) {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const offerId = url.pathname.split("/")[4];
        const result = await env.DB.prepare("UPDATE offer_catalog SET status='disabled' WHERE id=? AND merchant_id=? AND status='active'").bind(offerId,merchantId).run();
        if (!result.meta?.changes) return json({error:"Active offer not found"},404,origin);
        await env.DB.prepare("UPDATE payment_links SET status='disabled' WHERE id IN (SELECT payment_link_id FROM offer_payment_links WHERE offer_id=? AND merchant_id=?)").bind(offerId,merchantId).run();
        return json({id:offerId,status:"disabled"},200,origin);
      }
      if (request.method === "GET" && url.pathname === "/api/v1/subscriptions") {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({error:"Unauthorised"},401,origin);
        const rows = await env.DB.prepare("SELECT id,offer_id,transaction_id,customer_ref,customer_email,CASE WHEN status='active' AND datetime(expires_at)<=datetime('now') THEN 'expired' ELSE status END AS status,starts_at,expires_at,created_at FROM subscriptions WHERE merchant_id=? ORDER BY created_at DESC LIMIT 100").bind(merchantId).all();
        return json({subscriptions:rows.results || []},200,origin);
      }
      if (request.method === "POST" && url.pathname.startsWith("/api/v1/purchases/") && url.pathname.endsWith("/mark-delivered")) {
        const merchantId=await authenticate(request,env);
        if(!merchantId) return json({error:"Unauthorised"},401,origin);
        const purchaseId=url.pathname.split("/")[4];
        const purchase=await env.DB.prepare("SELECT id,transaction_id,kind,status FROM purchase_records WHERE id=? AND merchant_id=?").bind(purchaseId,merchantId).first();
        if(!purchase || purchase.kind!=="digital_product" || purchase.status!=="review") return json({error:"Digital product awaiting merchant delivery was not found"},404,origin);
        const result=await env.DB.batch([
          env.DB.prepare("UPDATE purchase_records SET status='fulfilled',fulfilled_at=datetime('now') WHERE id=? AND merchant_id=? AND kind='digital_product' AND status='review'").bind(purchaseId,merchantId),
          env.DB.prepare("UPDATE payment_fulfillments SET status='fulfilled',fulfilled_at=datetime('now') WHERE transaction_id=? AND merchant_id=? AND status='review'").bind(purchase.transaction_id,merchantId)
        ]);
        if(result[0]?.meta?.changes!==1) return json({error:"Purchase delivery status changed; refresh and retry"},409,origin);
        await env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,action,resource_type,resource_id) VALUES (?,?,?,'purchase',?)").bind(makeId(),merchantId,"digital_product.delivered",purchaseId).run();
        return json({id:purchaseId,status:"fulfilled"},200,origin);
      }
      if (request.method === "GET" && url.pathname === "/api/v1/bookings") {
        const merchantId=await authenticate(request,env);
        if(!merchantId) return json({error:"Unauthorised"},401,origin);
        const rows=await env.DB.prepare("SELECT id,offer_id,transaction_id,customer_ref,customer_email,booking_details_json,status,created_at,updated_at FROM booking_reservations WHERE merchant_id=? ORDER BY created_at DESC LIMIT 100").bind(merchantId).all();
        return json({bookings:rows.results || []},200,origin);
      }
      if (request.method === "POST" && url.pathname.startsWith("/api/v1/bookings/")) {
        const merchantId=await authenticate(request,env);
        if(!merchantId) return json({error:"Unauthorised"},401,origin);
        const parts=url.pathname.split("/");
        const bookingId=parts[4],action=parts[5];
        if(!bookingId || !["confirm","cancel"].includes(action)) return json({error:"Invalid booking action"},404,origin);
        const next=action==="confirm"?"confirmed":"cancelled";
        const allowed=action==="confirm"?"pending_schedule":"pending_schedule','confirmed";
        const sql=action==="confirm"
          ?"UPDATE booking_reservations SET status='confirmed',updated_at=datetime('now') WHERE id=? AND merchant_id=? AND status='pending_schedule'"
          :"UPDATE booking_reservations SET status='cancelled',updated_at=datetime('now') WHERE id=? AND merchant_id=? AND status IN ('pending_schedule','confirmed')";
        const result=await env.DB.prepare(sql).bind(bookingId,merchantId).run();
        if(!result.meta?.changes) return json({error:"Booking not found or status transition not allowed"},409,origin);
        await env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,action,resource_type,resource_id) VALUES (?,?,?,'booking',?)").bind(makeId(),merchantId,"booking."+action,bookingId).run();
        return json({id:bookingId,status:next},200,origin);
      }
      if (request.method === "POST" && url.pathname.startsWith("/api/v1/subscriptions/") && url.pathname.endsWith("/cancel")) {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({error:"Unauthorised"},401,origin);
        const subscriptionId = url.pathname.split("/")[4];
        const result = await env.DB.prepare("UPDATE subscriptions SET status='cancelled' WHERE id=? AND merchant_id=? AND status='active' AND expires_at>datetime('now')").bind(subscriptionId,merchantId).run();
        if (!result.meta?.changes) return json({error:"Active subscription not found"},404,origin);
        await env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,action,resource_type,resource_id) VALUES (?,?,?,'subscription',?)").bind(makeId(),merchantId,"subscription.cancelled",subscriptionId).run();
        return json({id:subscriptionId,status:"cancelled"},200,origin);
      }
      if (request.method === "GET" && url.pathname === "/api/v1/customer-entitlements") {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({error:"Unauthorised"},401,origin);
        const customerRef = String(url.searchParams.get("customer_ref") || "").trim().slice(0,120);
        const customerEmail = String(url.searchParams.get("customer_email") || "").trim().slice(0,254);
        if (!customerRef && !customerEmail) return json({error:"customer_ref or customer_email is required"},400,origin);
        const clauses = ["merchant_id=?","status='active'","expires_at>datetime('now')"];
        const binds = [merchantId];
        const identity = [];
        if (customerRef) { identity.push("customer_ref=?"); binds.push(customerRef); }
        if (customerEmail) { identity.push("customer_email=?"); binds.push(customerEmail); }
        clauses.push("(" + identity.join(" OR ") + ")");
        const rows = await env.DB.prepare("SELECT id,offer_id,starts_at,expires_at FROM subscriptions WHERE " + clauses.join(" AND ") + " ORDER BY expires_at DESC").bind(...binds).all();
        return json({entitlements:rows.results || [],active_subscription_count:(rows.results || []).length},200,origin);
      }
      if (request.method === "GET" && url.pathname === "/api/v1/purchases") {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({error:"Unauthorised"},401,origin);
        const rows = await env.DB.prepare("SELECT id,offer_id,transaction_id,customer_ref,customer_email,kind,status,fulfilled_at,created_at FROM purchase_records WHERE merchant_id=? ORDER BY created_at DESC LIMIT 100").bind(merchantId).all();
        return json({purchases:rows.results || []},200,origin);
      }
      if (request.method === "GET" && url.pathname === "/api/v1/billing/invoices") {
        const merchantId=await authenticate(request,env);
        if(!merchantId) return json({error:"Unauthorised"},401,origin);
        const rows=await env.DB.prepare("SELECT id,period_start,period_end,subtotal_minor,currency,status,due_at,paid_at,paid_reference,created_at FROM billing_invoices WHERE merchant_id=? ORDER BY created_at DESC LIMIT 100").bind(merchantId).all();
        return json({invoices:rows.results||[],note:"These are separate PAYNEX platform-service invoices; they do not reduce your customer payment settlements."},200,origin);
      }
      if (request.method === "POST" && url.pathname === "/api/v1/payment-links") {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const body = await request.json();
        const title = String(body.title || "").trim().slice(0, 120);
        const amountMinor = Number(body.amount_minor);
        const currency = String(body.currency || "INR").toUpperCase();
        if (!title || !Number.isSafeInteger(amountMinor) || amountMinor < 100 || amountMinor > 100000000 || !/^[A-Z]{3}$/.test(currency)) {
          return json({ error: "Valid title, amount_minor and ISO currency are required." }, 400, origin);
        }
        const linkId = makeId().replaceAll("-", "");
        await env.DB.prepare(
          "INSERT INTO payment_links (id,merchant_id,title,description,amount_minor,currency,expires_at) VALUES (?,?,?,?,?,?,?)"
        ).bind(linkId, merchantId, title, String(body.description || "").slice(0, 500), amountMinor, currency, body.expires_at || null).run();
        await env.DB.prepare(
          "INSERT INTO audit_logs (id,merchant_id,action,resource_type,resource_id) VALUES (?,?,?,'payment_link',?)"
        ).bind(makeId(), merchantId, "payment_link.created", linkId).run();
        return json({ id: linkId, url: "/api/pay/" + linkId, status: "active" }, 201, origin);
      }
      if (request.method === "GET" && url.pathname === "/api/v1/payment-links") {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const rows = await env.DB.prepare(
          "SELECT id,title,description,amount_minor,currency,status,expires_at,created_at FROM payment_links WHERE merchant_id=? ORDER BY created_at DESC LIMIT 100"
        ).bind(merchantId).all();
        return json({ payment_links: rows.results || [] }, 200, origin);
      }
      if (request.method === "POST" && url.pathname.startsWith("/api/v1/payment-links/") && url.pathname.endsWith("/disable")) {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const linkId = url.pathname.split("/")[4];
        const result = await env.DB.prepare(
          "UPDATE payment_links SET status='disabled' WHERE id=? AND merchant_id=? AND status='active'"
        ).bind(linkId, merchantId).run();
        if (!result.meta?.changes) return json({ error: "Active payment link not found" }, 404, origin);
        await env.DB.prepare(
          "INSERT INTO audit_logs (id,merchant_id,action,resource_type,resource_id) VALUES (?,?,?,'payment_link',?)"
        ).bind(makeId(), merchantId, "payment_link.disabled", linkId).run();
        return json({ id: linkId, status: "disabled" }, 200, origin);
      }
      if (request.method === "POST" && url.pathname === "/api/v1/webhooks") {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const body = await request.json();
        let target;
        try { target = new URL(String(body.url || "")); } catch { return json({ error: "A valid HTTPS webhook URL is required" }, 400, origin); }
        const allowedWebhookHosts = (env.WEBHOOK_ALLOWED_HOSTS || "")
          .split(",").map(host => host.trim().toLowerCase()).filter(Boolean);
        const targetHost = target.hostname.toLowerCase();
        if (
          target.protocol !== "https:" ||
          target.username || target.password ||
          target.port && target.port !== "443" ||
          !allowedWebhookHosts.includes(targetHost)
        ) {
          return json({
            error: "Webhook host is not allowed. Configure WEBHOOK_ALLOWED_HOSTS with exact, trusted HTTPS hostnames."
          }, 400, origin);
        }
        const endpointId = makeId();
        const secretBytes = crypto.getRandomValues(new Uint8Array(32));
        const secret = "pn_whsec_" + btoa(String.fromCharCode(...secretBytes)).replaceAll("+","-").replaceAll("/","_").replaceAll("=","");
        const secretHash = await sha256(secret);
        const encryptedSecret = await encryptSecret(secret, env.WEBHOOK_ENCRYPTION_KEY);
        await env.DB.prepare("INSERT INTO webhook_endpoints (id,merchant_id,url,secret_hash,secret_encrypted,enabled) VALUES (?,?,?,?,?,1)")
          .bind(endpointId, merchantId, target.toString(), secretHash, encryptedSecret).run();
        await env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,action,resource_type,resource_id) VALUES (?,?,?,'webhook_endpoint',?)")
          .bind(makeId(), merchantId, "webhook.created", endpointId).run();
        return json({ id: endpointId, url: target.toString(), enabled: true, signing_secret: secret, warning: "Copy the signing secret now. It will not be returned again." }, 201, origin);
      }
      if (request.method === "POST" && url.pathname.startsWith("/api/v1/webhooks/") && url.pathname.endsWith("/disable")) {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const endpointId = url.pathname.split("/")[4];
        const result = await env.DB.prepare(
          "UPDATE webhook_endpoints SET enabled=0 WHERE id=? AND merchant_id=? AND enabled=1"
        ).bind(endpointId, merchantId).run();
        if (!result.meta?.changes) return json({ error: "Enabled webhook endpoint not found" }, 404, origin);
        await env.DB.prepare(
          "UPDATE webhook_deliveries SET status='failed',next_attempt_at=NULL WHERE endpoint_id=? AND status='queued'"
        ).bind(endpointId).run();
        await env.DB.prepare(
          "INSERT INTO audit_logs (id,merchant_id,action,resource_type,resource_id) VALUES (?,?,?,'webhook_endpoint',?)"
        ).bind(makeId(), merchantId, "webhook.disabled", endpointId).run();
        return json({ id: endpointId, enabled: false }, 200, origin);
      }
      if (request.method === "GET" && url.pathname === "/api/v1/webhooks") {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const rows = await env.DB.prepare("SELECT id,url,enabled,created_at FROM webhook_endpoints WHERE merchant_id=? ORDER BY created_at DESC").bind(merchantId).all();
        return json({ webhooks: rows.results || [] }, 200, origin);
      }
      if (request.method === "GET" && url.pathname === "/api/v1/webhook-deliveries") {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const limitRaw = Number(url.searchParams.get("limit") || 25);
        const offsetRaw = Number(url.searchParams.get("offset") || 0);
        if (!Number.isInteger(limitRaw) || limitRaw < 1 || limitRaw > 100 ||
            !Number.isInteger(offsetRaw) || offsetRaw < 0 || offsetRaw > 10000) {
          return json({ error: "limit must be 1–100 and offset 0–10000" }, 400, origin);
        }
        const rows = await env.DB.prepare(
          "SELECT d.id,d.event_type,d.status,d.attempts,d.last_response_code,d.next_attempt_at,d.created_at,e.url,e.enabled AS endpoint_enabled,t.id AS transaction_id FROM webhook_deliveries d JOIN webhook_endpoints e ON e.id=d.endpoint_id JOIN transactions t ON t.id=d.transaction_id WHERE e.merchant_id=? ORDER BY d.created_at DESC LIMIT ? OFFSET ?"
        ).bind(merchantId, limitRaw, offsetRaw).all();
        return json({ deliveries: rows.results || [], pagination: { limit: limitRaw, offset: offsetRaw, has_more: (rows.results || []).length === limitRaw } }, 200, origin);
      }
      if (request.method === "POST" && url.pathname.startsWith("/api/v1/webhook-deliveries/") && url.pathname.endsWith("/retry")) {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const deliveryId = url.pathname.split("/")[4];
        const result = await env.DB.prepare(
          "UPDATE webhook_deliveries SET status='queued',attempts=0,last_response_code=NULL,next_attempt_at=datetime('now') WHERE id=? AND status='failed' AND endpoint_id IN (SELECT id FROM webhook_endpoints WHERE merchant_id=? AND enabled=1)"
        ).bind(deliveryId, merchantId).run();
        if (!result.meta?.changes) return json({ error: "Failed delivery or enabled endpoint not found" }, 404, origin);
        await env.DB.prepare(
          "INSERT INTO audit_logs (id,merchant_id,action,resource_type,resource_id) VALUES (?,?,?,'webhook_delivery',?)"
        ).bind(makeId(), merchantId, "webhook.delivery_retried", deliveryId).run();
        return json({ id: deliveryId, status: "queued" }, 200, origin);
      }
      if (request.method === "GET" && url.pathname === "/api/v1/summary") {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const [transactionStats, linkStats, recent] = await Promise.all([
          env.DB.prepare(
            "SELECT COUNT(*) AS total_transactions, SUM(CASE WHEN status='verified' THEN 1 ELSE 0 END) AS verified_count, SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END) AS pending_count, SUM(CASE WHEN status='failed' THEN 1 ELSE 0 END) AS failed_count, SUM(CASE WHEN status='refunded' THEN 1 ELSE 0 END) AS refunded_count, COALESCE(SUM(CASE WHEN status='verified' THEN amount_minor ELSE 0 END),0) AS verified_volume_minor FROM transactions WHERE merchant_id=?"
          ).bind(merchantId).first(),
          env.DB.prepare(
            "SELECT COUNT(*) AS total_links, SUM(CASE WHEN status='active' THEN 1 ELSE 0 END) AS active_links, SUM(CASE WHEN status='disabled' THEN 1 ELSE 0 END) AS disabled_links FROM payment_links WHERE merchant_id=?"
          ).bind(merchantId).first(),
          env.DB.prepare(
            "SELECT id,payment_link_id,amount_minor,currency,status,created_at FROM transactions WHERE merchant_id=? ORDER BY created_at DESC LIMIT 5"
          ).bind(merchantId).all()
        ]);
        return json({
          transactions: {
            total: transactionStats?.total_transactions || 0,
            verified: transactionStats?.verified_count || 0,
            pending: transactionStats?.pending_count || 0,
            failed: transactionStats?.failed_count || 0,
            refunded: transactionStats?.refunded_count || 0,
            verified_volume_minor: transactionStats?.verified_volume_minor || 0
          },
          payment_links: {
            total: linkStats?.total_links || 0,
            active: linkStats?.active_links || 0,
            disabled: linkStats?.disabled_links || 0
          },
          recent_transactions: recent.results || [],
          currency_note: "verified_volume_minor is expressed in the smallest currency unit and should be grouped by currency before cross-currency totals are shown."
        }, 200, origin);
      }
      if (request.method === "GET" && url.pathname === "/api/v1/analytics") {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const from = url.searchParams.get("from");
        const to = url.searchParams.get("to");
        const validDate = value => {
          if (!value || !/^\\d{4}-\\d{2}-\\d{2}$/.test(value)) return false;
          const parsed = new Date(value + "T00:00:00.000Z");
          return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
        };
        if ((from && !validDate(from)) || (to && !validDate(to))) {
          return json({ error: "Dates must use valid YYYY-MM-DD values" }, 400, origin);
        }
        if (from && to && from > to) return json({ error: "'from' must be on or before 'to'" }, 400, origin);
        if (from && to && (Date.parse(to) - Date.parse(from)) / 86400000 > 366) {
          return json({ error: "Date range cannot exceed 367 calendar days" }, 400, origin);
        }
        const clauses = ["merchant_id = ?"];
        const binds = [merchantId];
        if (from) { clauses.push("date(created_at) >= date(?)"); binds.push(from); }
        if (to) { clauses.push("date(created_at) <= date(?)"); binds.push(to); }
        const where = clauses.join(" AND ");
        const [daily, currencies, statuses] = await Promise.all([
          env.DB.prepare(
            "SELECT date(created_at) AS day, COUNT(*) AS transaction_count, SUM(CASE WHEN status='verified' THEN 1 ELSE 0 END) AS verified_count, COALESCE(SUM(CASE WHEN status='verified' THEN amount_minor ELSE 0 END),0) AS verified_volume_minor FROM transactions WHERE " + where + " GROUP BY date(created_at) ORDER BY day ASC LIMIT 367"
          ).bind(...binds).all(),
          env.DB.prepare(
            "SELECT currency, COUNT(*) AS verified_count, COALESCE(SUM(amount_minor),0) AS verified_volume_minor FROM transactions WHERE " + where + " AND status='verified' GROUP BY currency ORDER BY currency ASC"
          ).bind(...binds).all(),
          env.DB.prepare(
            "SELECT status, COUNT(*) AS transaction_count FROM transactions WHERE " + where + " GROUP BY status ORDER BY status ASC"
          ).bind(...binds).all()
        ]);
        return json({
          range: { from: from || null, to: to || null },
          daily: daily.results || [],
          verified_by_currency: currencies.results || [],
          status_breakdown: statuses.results || [],
          note: "Amounts use each currency's smallest unit. Do not combine different currencies into one total."
        }, 200, origin);
      }
      if (request.method === "GET" && url.pathname === "/api/v1/transactions") {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const allowedStatuses = new Set(["pending", "verified", "failed", "expired", "refunded"]);
        const status = url.searchParams.get("status");
        if (status && !allowedStatuses.has(status)) return json({ error: "Invalid status filter" }, 400, origin);
        const limit = Math.min(Math.max(Number.parseInt(url.searchParams.get("limit") || "25", 10) || 25, 1), 100);
        const offset = Math.max(Number.parseInt(url.searchParams.get("offset") || "0", 10) || 0, 0);
        const search = (url.searchParams.get("q") || "").trim().slice(0, 80);
        const from = url.searchParams.get("from");
        const to = url.searchParams.get("to");
        const validDate = value => {
          if (!value || !/^\\d{4}-\\d{2}-\\d{2}$/.test(value)) return false;
          const parsed = new Date(value + "T00:00:00.000Z");
          return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
        };
        if ((from && !validDate(from)) || (to && !validDate(to))) return json({ error: "Dates must use valid YYYY-MM-DD values" }, 400, origin);
        if (from && to && from > to) return json({ error: "'from' must be on or before 'to'" }, 400, origin);
        if (from && to && (Date.parse(to) - Date.parse(from)) / 86400000 > 366) return json({ error: "Date range cannot exceed 367 calendar days" }, 400, origin);
        const clauses = ["merchant_id = ?"];
        const binds = [merchantId];
        if (status) { clauses.push("status = ?"); binds.push(status); }
        if (from) { clauses.push("date(created_at) >= date(?)"); binds.push(from); }
        if (to) { clauses.push("date(created_at) <= date(?)"); binds.push(to); }
        if (search) { clauses.push("(id LIKE ? OR payer_reference LIKE ? OR provider_reference LIKE ?)"); const term = "%" + search.replaceAll("%", "\\%").replaceAll("_", "\\_") + "%"; binds.push(term, term, term); }
        const where = clauses.join(" AND ");
        const count = await env.DB.prepare("SELECT COUNT(*) AS total FROM transactions WHERE " + where).bind(...binds).first();
        const rows = await env.DB.prepare(
          "SELECT id,payment_link_id,amount_minor,currency,status,method,verification_source,payer_reference,provider_reference,created_at,updated_at FROM transactions WHERE " + where + " ORDER BY created_at DESC LIMIT ? OFFSET ?"
        ).bind(...binds, limit, offset).all();
        return json({ transactions: rows.results || [], pagination: { total: count?.total || 0, limit, offset, has_more: offset + limit < (count?.total || 0) } }, 200, origin);
      }
// PAYNEX 10-system API foundation (merchant-scoped; no customer-fund custody).
      const foundationExactRoutes = [
        "/api/v1/orders","/api/v1/payment-attempts","/api/v1/provider-connections",
        "/api/v1/routing-rules","/api/v1/reconciliation","/api/v1/reconciliation/rows","/api/v1/saas/billing","/api/v1/ledger/journals"
      ];
      const foundationNestedRoute =
        /^\/api\/v1\/payment-attempts\/[0-9a-f-]{36}\/confirm-direct-upi$/i.test(url.pathname) ||
        /^\/api\/v1\/reconciliation\/[0-9a-f-]{36}$/i.test(url.pathname) || /^\/api\/v1\/ledger\/journals\/[0-9a-f-]{36}$/i.test(url.pathname);
      if (url.pathname.startsWith("/api/v1/") && (foundationExactRoutes.includes(url.pathname) || foundationNestedRoute)) {
        const merchantId = await authenticate(request, env);
        if (!merchantId) return json({ error: "Unauthorised" }, 401, origin);
        const body = request.method === "POST" ? await request.json().catch(() => ({})) : {};
        if (request.method === "POST" && url.pathname === "/api/v1/orders") {
          const amount = Number(body.amount_minor);
          const currency = String(body.currency || "INR").toUpperCase();
          const orderNumber = String(body.order_number || makeId()).slice(0,80);
          if (!Number.isSafeInteger(amount) || amount < 1 || amount > 10000000000 || !/^[A-Z]{3}$/.test(currency)) return json({error:"Valid positive amount_minor and ISO currency are required"},400,origin);
          if (body.offer_id) {
            const ownedOffer = await env.DB.prepare("SELECT id FROM offer_catalog WHERE id=? AND merchant_id=? AND status='active'").bind(String(body.offer_id),merchantId).first();
            if (!ownedOffer) return json({error:"offer_id must reference an active offer owned by this merchant"},400,origin);
          }
          const id = makeId();
          try {
            await env.DB.prepare("INSERT INTO orders (id,merchant_id,offer_id,order_number,customer_ref,customer_name,customer_email,amount_minor,currency,description,metadata_json,status) VALUES (?,?,?,?,?,?,?,?,?,?,?,'created')")
              .bind(id,merchantId,body.offer_id || null,orderNumber,String(body.customer_ref || "").slice(0,160) || null,String(body.customer_name || "").slice(0,160) || null,String(body.customer_email || "").slice(0,254) || null,amount,currency,String(body.description || "").slice(0,500),JSON.stringify(body.metadata && typeof body.metadata === "object" && !Array.isArray(body.metadata) ? body.metadata : {}).slice(0,4000)).run();
          } catch { return json({error:"Order could not be created; check offer ownership and unique order_number"},409,origin); }
          return json({id,order_number:orderNumber,amount_minor:amount,currency,status:"created"},201,origin);
        }
        if (request.method === "GET" && url.pathname === "/api/v1/orders") {
          const rows=await env.DB.prepare("SELECT id,order_number,customer_ref,customer_name,customer_email,amount_minor,currency,status,description,paid_at,created_at,updated_at FROM orders WHERE merchant_id=? ORDER BY created_at DESC LIMIT 100").bind(merchantId).all();
          return json({orders:rows.results || []},200,origin);
        }
        if (request.method === "POST" && url.pathname === "/api/v1/provider-connections") {
          const provider=String(body.provider_code || "").toLowerCase();
          const rail=String(body.rail_type || "");
          const environment=String(body.environment || "test");
          if (!/^[a-z0-9_-]{2,40}$/.test(provider) || !["upi_api","gateway"].includes(rail) || !["test","live"].includes(environment)) return json({error:"Invalid provider_code, rail_type or environment"},400,origin);
          const credential=body.credentials && typeof body.credentials === "object" && !Array.isArray(body.credentials) ? JSON.stringify(body.credentials) : "";
          if (credential.length > 12000) return json({error:"Provider credentials payload is too large"},413,origin);
          let encrypted=null;
          if (credential) {
            if (!env.WEBHOOK_ENCRYPTION_KEY) return json({error:"Credential encryption is not configured; connection not saved"},503,origin);
            encrypted=await encryptSecret(credential,env.WEBHOOK_ENCRYPTION_KEY);
          }
          const id=makeId();
          try {
            await env.DB.prepare("INSERT INTO merchant_payment_provider_connections (id,merchant_id,provider_code,rail_type,environment,status,credential_ciphertext,credential_key_version,public_config_json) VALUES (?,?,?,?,?,'pending_review',?,?,?)")
              .bind(id,merchantId,provider,rail,environment,encrypted,encrypted ? "v1" : null,JSON.stringify(redactPublicConfig(body.public_config && typeof body.public_config === "object" && !Array.isArray(body.public_config) ? body.public_config : {})).slice(0,4000)).run();
          } catch { return json({error:"Provider connection already exists or could not be saved"},409,origin); }
          return json({id,provider_code:provider,rail_type:rail,environment,status:"pending_review",credentials_returned:false},201,origin);
        }
        if (request.method === "GET" && url.pathname === "/api/v1/provider-connections") {
          const rows=await env.DB.prepare("SELECT id,provider_code,rail_type,environment,status,public_config_json,verified_at,created_at,updated_at,CASE WHEN credential_ciphertext IS NULL THEN 0 ELSE 1 END AS credentials_configured FROM merchant_payment_provider_connections WHERE merchant_id=? ORDER BY created_at DESC").bind(merchantId).all();
          return json({connections:rows.results || []},200,origin);
        }
        if (request.method === "POST" && url.pathname === "/api/v1/routing-rules") {
          const min=body.min_amount_minor == null ? null : Number(body.min_amount_minor);
          const max=body.max_amount_minor == null ? null : Number(body.max_amount_minor);
          const rails=Array.isArray(body.allowed_rails) ? [...new Set(body.allowed_rails)] : [];
          const currency=String(body.currency || "INR").toUpperCase();
          const feeMode=String(body.fee_mode || "merchant_absorbs");
          if (!rails.length || rails.some(x=>!["upi_api","gateway","direct_upi"].includes(x)) || !/^[A-Z]{3}$/.test(currency) || (min!==null && (!Number.isSafeInteger(min)||min<0)) || (max!==null && (!Number.isSafeInteger(max)||max<0)) || (min!==null&&max!==null&&min>max) || !["merchant_absorbs","customer_pays","disabled"].includes(feeMode)) return json({error:"Invalid routing rule"},400,origin);
          const id=makeId();
          await env.DB.prepare("INSERT INTO payment_routing_rules (id,merchant_id,priority,enabled,min_amount_minor,max_amount_minor,currency,allowed_rails_json,preferred_provider,fee_mode) VALUES (?,?,?,?,?,?,?,?,?,?)")
            .bind(id,merchantId,Math.max(1,Math.min(10000,Number(body.priority)||100)),body.enabled===false?0:1,min,max,currency,JSON.stringify(rails),String(body.preferred_provider || "").slice(0,40)||null,feeMode).run();
          return json({id,status:"saved",note:"Rules select only merchant-configured rails. They do not create provider access."},201,origin);
        }
        if (request.method === "GET" && url.pathname === "/api/v1/routing-rules") {
          const rows=await env.DB.prepare("SELECT id,priority,enabled,min_amount_minor,max_amount_minor,currency,allowed_rails_json,preferred_provider,fee_mode,created_at,updated_at FROM payment_routing_rules WHERE merchant_id=? ORDER BY priority ASC").bind(merchantId).all();
          return json({rules:rows.results || []},200,origin);
        }
        if (request.method === "POST" && url.pathname === "/api/v1/payment-attempts") {
          const orderId=String(body.order_id || "");
          const idem=String(request.headers.get("idempotency-key") || body.idempotency_key || "");
          if (!/^[0-9a-f-]{36}$/i.test(orderId) || !/^[A-Za-z0-9._:-]{8,128}$/.test(idem)) return json({error:"Valid order_id and idempotency-key (8-128 characters) are required"},400,origin);
          const order=await env.DB.prepare("SELECT id,amount_minor,currency,status FROM orders WHERE id=? AND merchant_id=?").bind(orderId,merchantId).first();
          if (!order) return json({error:"Order not found"},404,origin);
          if (order.status==="paid" || order.status==="cancelled" || order.status==="expired") return json({error:"Order cannot accept another payment attempt"},409,origin);
          const prior=await env.DB.prepare("SELECT id,order_id,rail_type,status,amount_minor,currency FROM payment_attempts WHERE merchant_id=? AND idempotency_key=?").bind(merchantId,idem).first();
          if (prior) {
            if (prior.order_id!==orderId || Number(prior.amount_minor)!==Number(order.amount_minor) || prior.currency!==order.currency) return json({error:"Idempotency key reused with different payment details"},409,origin);
            return json({attempt:prior,replayed:true},200,origin);
          }
          const active=await env.DB.prepare("SELECT id,status FROM payment_attempts WHERE merchant_id=? AND order_id=? AND status IN ('created','pending','unknown') ORDER BY created_at DESC LIMIT 1").bind(merchantId,orderId).first();
          if (active) return json({error:"An earlier attempt is unresolved; resolve it before trying another rail",active_attempt:active},409,origin);
          const connections=await env.DB.prepare("SELECT rail_type,provider_code FROM merchant_payment_provider_connections WHERE merchant_id=? AND status='active' AND environment='live'").bind(merchantId).all();
          const merchant=await env.DB.prepare("SELECT upi_id,business_name,upi_account_type,upi_ownership_verified FROM merchants WHERE id=?").bind(merchantId).first();
          const eligibleConnections=(connections.results||[]).filter(x=>PROVIDER_ADAPTERS.has(x.provider_code,x.rail_type));
          const available=[...new Set(eligibleConnections.map(x=>x.rail_type))];
          if (merchant?.upi_id && merchant.upi_account_type === "business" && Number(merchant.upi_ownership_verified) === 1) available.push("direct_upi");
          const ruleRows=await env.DB.prepare("SELECT id,priority,enabled,min_amount_minor,max_amount_minor,currency,allowed_rails_json,fee_mode FROM payment_routing_rules WHERE merchant_id=? AND enabled=1 ORDER BY priority ASC").bind(merchantId).all();
          let selected=null;
          for (const rule of ruleRows.results||[]) {
            if (rule.currency!==order.currency || (rule.min_amount_minor!=null&&order.amount_minor<rule.min_amount_minor) || (rule.max_amount_minor!=null&&order.amount_minor>rule.max_amount_minor)) continue;
            let choices=[]; try{choices=JSON.parse(rule.allowed_rails_json)}catch{}
            const rail=choices.find(x=>available.includes(x));
            if(rail){selected={rail,ruleId:rule.id,feeMode:rule.fee_mode};break;}
          }
          if(!selected){
            const rail=["upi_api","gateway","direct_upi"].find(x=>available.includes(x));
            if(rail) selected={rail,ruleId:null,feeMode:"merchant_absorbs"};
          }
          if(!selected) return json({error:"No implemented live adapter or approved business UPI profile is available. Provider connection records alone do not activate payment rails."},409,origin);
          const id=makeId();
          const provider=eligibleConnections.find(x=>x.rail_type===selected.rail)?.provider_code || null;
          let upiIntent=null;
          if(selected.rail==="direct_upi"){
            if(order.currency!=="INR" || order.amount_minor>100000000) return json({error:"Direct UPI intent supports INR amounts up to ₹10,00,000 per attempt"},400,origin);
            try { upiIntent=buildUpiIntent({upiId:merchant.upi_id,payeeName:merchant.business_name,amountMinor:order.amount_minor,currency:order.currency,transactionId:id}); }
            catch { return json({error:"Merchant UPI details are not valid for intent generation"},409,origin); }
          }
          const initialStatus=selected.rail==="direct_upi"?"pending":"created";
          await env.DB.batch([
            env.DB.prepare("INSERT INTO payment_attempts (id,merchant_id,order_id,rail_type,provider_code,status,amount_minor,currency,idempotency_key) VALUES (?,?,?,?,?,?,?,?,?)").bind(id,merchantId,orderId,selected.rail,provider,initialStatus,order.amount_minor,order.currency,idem),
            env.DB.prepare("UPDATE orders SET status='awaiting_payment',updated_at=datetime('now') WHERE id=? AND merchant_id=?").bind(orderId,merchantId),
            env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,action,resource_type,resource_id,metadata_json) VALUES (?,?,?,'payment_attempt',?,?)").bind(makeId(),merchantId,"payment_attempt.created",id,JSON.stringify({rail:selected.rail,provider}))
          ]);
          return json({attempt:{id,order_id:orderId,rail_type:selected.rail,provider_code:provider,status:initialStatus,amount_minor:order.amount_minor,currency:order.currency},upi_intent:upiIntent,routing:{rule_id:selected.ruleId,fee_mode:selected.feeMode},note:"Payment is not confirmed. UPI intent only starts a transfer; merchant bank evidence or an authorised provider confirmation is still required."},201,origin);
        }
        const directReviewRoute=url.pathname.match(/^\/api\/v1\/payment-attempts\/([0-9a-f-]{36})\/confirm-direct-upi$/i);
        if (request.method === "POST" && directReviewRoute) {
          const attemptId=directReviewRoute[1];
          const attempt=await env.DB.prepare("SELECT p.id,p.order_id,p.rail_type,p.status,p.amount_minor,p.currency,p.transaction_id,o.status AS order_status FROM payment_attempts p JOIN orders o ON o.id=p.order_id AND o.merchant_id=p.merchant_id WHERE p.id=? AND p.merchant_id=?").bind(attemptId,merchantId).first();
          if(!attempt) return json({error:"Payment attempt not found"},404,origin);
          if(attempt.rail_type!=="direct_upi" || !["created","pending","unknown"].includes(attempt.status) || attempt.transaction_id) return json({error:"Only an unresolved Direct UPI attempt can be reviewed"},409,origin);
          if(body.merchant_attests_received_credit!==true) return json({error:"Merchant must explicitly attest that the credit is visible in their own UPI/bank app"},400,origin);
          const reference=String(body.merchant_reference||"").trim().slice(0,120);
          const postedAt=String(body.credited_at||"").trim().slice(0,50);
          const amount=Number(body.credited_amount_minor);
          const currency=String(body.currency||attempt.currency).toUpperCase();
          if(reference.length<4 || !Number.isSafeInteger(amount) || amount!==Number(attempt.amount_minor) || currency!==attempt.currency || !postedAt || Number.isNaN(Date.parse(postedAt)) || Date.parse(postedAt)>Date.now()+5*60*1000) return json({error:"A valid merchant-side reference, exact credited amount, matching currency and valid credit time are required"},400,origin);
          if(attempt.order_status!=="awaiting_payment") return json({error:"Order is not awaiting payment"},409,origin);
          const duplicate=await env.DB.prepare("SELECT id FROM merchant_payment_confirmations WHERE merchant_id=? AND merchant_reference=?").bind(merchantId,reference).first();
          if(duplicate) return json({error:"This merchant reference has already been used"},409,origin);
          const confirmationId=makeId();
          const evidenceHash=await sha256(JSON.stringify({attemptId,reference,postedAt,amount,currency,actor:"merchant_attestation"}));
          try {
            const results=await env.DB.batch([
              env.DB.prepare("INSERT INTO merchant_payment_confirmations (id,merchant_id,order_id,payment_attempt_id,merchant_reference,amount_minor,currency,credited_at,attestation_hash,status) SELECT ?,p.merchant_id,p.order_id,p.id,?,?,?, ?,?,'merchant_confirmed' FROM payment_attempts p JOIN orders o ON o.id=p.order_id AND o.merchant_id=p.merchant_id AND o.status='awaiting_payment' AND o.amount_minor=p.amount_minor AND o.currency=p.currency WHERE p.id=? AND p.merchant_id=? AND p.rail_type='direct_upi' AND p.status IN ('created','pending','unknown') AND p.transaction_id IS NULL").bind(confirmationId,reference,amount,currency,postedAt,evidenceHash,attemptId,merchantId),
              env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,actor,action,resource_type,resource_id,metadata_json) SELECT ?,?,'merchant','payment.merchant_confirmed','payment_attempt',?,? WHERE EXISTS (SELECT 1 FROM merchant_payment_confirmations WHERE id=? AND merchant_id=?)").bind(makeId(),merchantId,attemptId,JSON.stringify({confirmation_id:confirmationId,merchant_reference:reference,amount_minor:amount,currency,credited_at:postedAt,bank_verified:false}),confirmationId,merchantId)
            ]);
            if(!results?.[0]?.meta?.changes) return json({error:"Attempt was already confirmed or its order is no longer awaiting payment"},409,origin);
          } catch { return json({error:"Could not record confirmation; check whether this merchant reference was already used"},409,origin); }
          return json({confirmation_id:confirmationId,attempt_id:attemptId,status:"merchant_confirmed",payment_attempt_status:attempt.status,order_status:attempt.order_status,bank_verified:false,automatic_bank_verification:false,fulfillment_triggered:false,webhook_queued:false,note:"Merchant attestation saved only. PAYNEX has not accessed the bank account; the payment is not bank-verified and the order remains awaiting payment. The merchant must apply its own fulfilment decision."},201,origin);
        }
        if (request.method === "GET" && url.pathname === "/api/v1/ledger/journals") {
          const rows=await env.DB.prepare("SELECT id,transaction_id,source,evidence_type,currency,total_minor,status,posted_at FROM ledger_journals WHERE merchant_id=? ORDER BY posted_at DESC LIMIT 100").bind(merchantId).all();
          return json({journals:rows.results||[],note:"Merchant accounting mirror only; these entries do not move or custody funds."},200,origin);
        }
        const ledgerDetail=url.pathname.match(/^\/api\/v1\/ledger\/journals\/([0-9a-f-]{36})$/i);
        if (request.method === "GET" && ledgerDetail) {
          const journal=await env.DB.prepare("SELECT id,transaction_id,source,evidence_type,evidence_reference_hash,currency,total_minor,status,posted_at FROM ledger_journals WHERE id=? AND merchant_id=?").bind(ledgerDetail[1],merchantId).first();
          if(!journal) return json({error:"Ledger journal not found"},404,origin);
          const entries=await env.DB.prepare("SELECT e.account_code,a.account_name,a.account_type,e.side,e.amount_minor,e.currency FROM ledger_entries e JOIN ledger_accounts a ON a.merchant_id=e.merchant_id AND a.account_code=e.account_code AND a.currency=e.currency WHERE e.journal_id=? AND e.merchant_id=? ORDER BY e.side DESC").bind(journal.id,merchantId).all();
          return json({journal,entries:entries.results||[]},200,origin);
        }
        if (request.method === "GET" && url.pathname === "/api/v1/payment-attempts") {
          const rows=await env.DB.prepare("SELECT p.id,p.order_id,p.transaction_id,p.rail_type,p.provider_code,p.provider_reference,p.status,p.amount_minor,p.currency,p.created_at,p.updated_at,c.id AS confirmation_id,c.merchant_reference,c.amount_minor AS confirmation_amount_minor,c.currency AS confirmation_currency,c.credited_at,c.status AS confirmation_status FROM payment_attempts p LEFT JOIN merchant_payment_confirmations c ON c.payment_attempt_id=p.id AND c.merchant_id=p.merchant_id WHERE p.merchant_id=? ORDER BY p.created_at DESC LIMIT 100").bind(merchantId).all();
          return json({attempts:rows.results || []},200,origin);
        }
        if (request.method === "GET" && url.pathname === "/api/v1/reconciliation") {
          const rows=await env.DB.prepare("SELECT id,source_type,file_name,status,total_rows,matched_rows,unmatched_rows,created_at,completed_at FROM reconciliation_batches WHERE merchant_id=? ORDER BY created_at DESC LIMIT 100").bind(merchantId).all();
          return json({batches:rows.results || []},200,origin);
        }
        const reconciliationDetail=url.pathname.match(/^\/api\/v1\/reconciliation\/([0-9a-f-]{36})$/i);
        if (request.method === "GET" && reconciliationDetail) {
          const batch=await env.DB.prepare("SELECT id,source_type,file_name,status,total_rows,matched_rows,unmatched_rows,created_at,completed_at FROM reconciliation_batches WHERE id=? AND merchant_id=?").bind(reconciliationDetail[1],merchantId).first();
          if(!batch) return json({error:"Reconciliation batch not found"},404,origin);
          const items=await env.DB.prepare("SELECT id,transaction_id,external_reference,amount_minor,currency,item_status,created_at FROM reconciliation_items WHERE batch_id=? AND merchant_id=? ORDER BY created_at ASC LIMIT 500").bind(batch.id,merchantId).all();
          return json({batch,items:items.results || []},200,origin);
        }
        if (request.method === "POST" && (url.pathname === "/api/v1/reconciliation/csv" || url.pathname === "/api/v1/reconciliation/rows")) return json({error:"Statement imports are disabled for this PAYNEX deployment. Use the no-upload merchant confirmation workflow instead."},410,origin);
        if (request.method === "GET" && url.pathname === "/api/v1/saas/billing") {
          const profile=await env.DB.prepare("SELECT billing_mode,fee_basis_points,grace_days,own_business_exempt FROM saas_billing_profiles WHERE merchant_id=?").bind(merchantId).first();
          const invoices=await env.DB.prepare("SELECT id,invoice_number,period_start,period_end,currency,subtotal_minor,tax_minor,total_minor,status,due_at,issued_at,paid_at FROM saas_invoices WHERE merchant_id=? ORDER BY created_at DESC LIMIT 50").bind(merchantId).all();
          return json({profile:profile||{billing_mode:"transaction_fee",fee_basis_points:100,grace_days:7,own_business_exempt:0},invoices:invoices.results||[],note:"SaaS invoices are separate from merchant payment settlement."},200,origin);
        }
      }
            return json({ error: "Not found" }, 404, origin);
    } catch {
      return json({ error: "Internal server error", request_id: makeId() }, 500, origin);
    }
  },
  async scheduled(controller, env, ctx) {
    const jobs=[deliverWebhookBatch(env),runVerificationMonitor(env),runLedgerRepair(env)];
    if(controller.cron==="0 2 1 * *"){
      const now=new Date();
      const firstThisMonth=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),1));
      const lastPreviousMonth=new Date(firstThisMonth.getTime()-86400000);
      const firstPreviousMonth=new Date(Date.UTC(lastPreviousMonth.getUTCFullYear(),lastPreviousMonth.getUTCMonth(),1));
      jobs.push(generateCommissionInvoices(env,firstPreviousMonth.toISOString().slice(0,10),lastPreviousMonth.toISOString().slice(0,10),7));
    }
    ctx.waitUntil(Promise.allSettled(jobs));
  }
};
