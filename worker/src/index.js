import { initiatePaytmPayment, fetchPaytmPaymentStatus, verifyPaytmCallbackFields } from "./providers/paytm.js";
import { buildUpiIntent } from "./providers/upi-intent.js";
import { matchesIdempotentPaymentRequest } from "./idempotency.js";
import { validateMerchantUpiId } from "./merchant-upi.js";
import { calculateSaasFee } from "./payments-core.js";
import { redactPublicConfig } from "./public-config.js";
import { buildMerchantCollectionJournal, isBalancedJournal } from "./ledger.js";
import { PROVIDER_ADAPTERS } from "./provider-adapters.js";
const json = (data, status = 200, origin = "*") => new Response(JSON.stringify(data), {
  status,
  headers: {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "GET,POST,OPTIONS",
    "access-control-allow-headers": "content-type,authorization,x-api-key,x-admin-token,idempotency-key",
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
  const routeClass = url.pathname.startsWith("/api/pay/") && url.pathname.endsWith("/initiate") ? "payment-initiate" : "api";
  const limit = routeClass === "payment-initiate" ? 20 : 120;
  const windowSeconds = 60;
  const key = await sha256(routeClass + ":" + ip);
  try {
    const row = await env.DB.prepare(
      "INSERT INTO rate_limits (key,window_started_at,request_count) VALUES (?,unixepoch(),1) ON CONFLICT(key) DO UPDATE SET request_count=CASE WHEN window_started_at <= unixepoch()-? THEN 1 ELSE request_count+1 END, window_started_at=CASE WHEN window_started_at <= unixepoch()-? THEN unixepoch() ELSE window_started_at END RETURNING request_count"
    ).bind(key, windowSeconds, windowSeconds).first();
    const count = Number(row?.request_count || 0);
    return count > limit ? { limited: true, retryAfter: windowSeconds } : { limited: false };
  } catch {
    return { limited: false, unavailable: true };
  }
}
async function authenticateAdmin(request, env) {
  const supplied = request.headers.get("x-admin-token") || "";
  const expected = env.ADMIN_API_TOKEN || env.ADMIN_ACCESS_KEY || "";
  if (!expected || !supplied || supplied.length > 512) return false;
  const [a, b] = await Promise.all([sha256(supplied), sha256(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function authenticate(request, env) {
  let key = request.headers.get("x-api-key") || request.headers.get("authorization") || "";
  if (key.toLowerCase().startsWith("bearer ")) key = key.slice(7);
  if (!key) return null;
  const keyHash = await sha256(key);
  const row = await env.DB.prepare(
    "SELECT k.merchant_id FROM api_keys k JOIN merchants m ON m.id=k.merchant_id WHERE k.key_hash = ? AND k.revoked_at IS NULL AND m.status = 'active'"
  ).bind(keyHash).first();
  if (row) {
    await env.DB.prepare("UPDATE api_keys SET last_used_at = datetime('now') WHERE key_hash = ?")
      .bind(keyHash).run();
  }
  return row?.merchant_id || null;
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
  if (existing && (existing.merchant_id !== tx.merchant_id || Number(existing.total_minor) !== Number(tx.amount_minor) || existing.currency !== tx.currency)) {
    throw new Error("Existing ledger journal does not match the verified transaction");
  }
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
  if (!isBalancedJournal(rows.results || []) || (rows.results || []).length !== 2 || (rows.results || []).some(row => Number(row.amount_minor) !== Number(tx.amount_minor))) {
    throw new Error("Ledger journal is incomplete or unbalanced");
  }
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

async function runSaasBillingInvoiceCycle(env, scheduledTime) {
  const now = new Date(scheduledTime || Date.now());
  if (now.getUTCDate() !== 1) return { skipped: true };
  const periodStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0,10);
  const periodEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0,10);
  const profiles = await env.DB.prepare("SELECT merchant_id,billing_mode,fee_basis_points,grace_days,own_business_exempt FROM saas_billing_profiles WHERE billing_mode='transaction_fee' AND own_business_exempt=0").all();
  let created = 0;
  for (const profile of profiles.results || []) {
    const transactions = await env.DB.prepare("SELECT id,amount_minor,currency FROM transactions WHERE merchant_id=? AND status='verified' AND currency='INR' AND date(created_at)>=date(?) AND date(created_at)<date(?) ORDER BY created_at ASC").bind(profile.merchant_id,periodStart,periodEnd).all();
    const eligible = transactions.results || [];
    const lines = eligible.map(tx => ({ tx, fee: calculateSaasFee(Number(tx.amount_minor),Number(profile.fee_basis_points)) })).filter(x => x.fee > 0);
    if (!lines.length) continue;
    const subtotal = lines.reduce((sum,line)=>sum+line.fee,0);
    if (!Number.isSafeInteger(subtotal)) continue;
    const invoiceId=makeId();
    const merchantSuffix=String(profile.merchant_id).replaceAll("-","").slice(0,8).toUpperCase();
    const invoiceNumber="PNX-"+periodStart.replaceAll("-","")+"-"+merchantSuffix;
    const dueAt=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),1+Number(profile.grace_days||7))).toISOString();
    const inserted=await env.DB.prepare("INSERT OR IGNORE INTO saas_invoices (id,merchant_id,invoice_number,period_start,period_end,currency,subtotal_minor,tax_minor,total_minor,status,due_at,issued_at) VALUES (?,?,?,?,?,'INR',?,0,?,'issued',?,datetime('now'))")
      .bind(invoiceId,profile.merchant_id,invoiceNumber,periodStart,periodEnd,subtotal,subtotal,dueAt).run();
    if (!inserted.meta?.changes) continue;
    const statements=lines.map(line=>env.DB.prepare("INSERT INTO saas_invoice_lines (id,invoice_id,source_transaction_id,description,quantity,unit_amount_minor,line_total_minor) VALUES (?,?,?, ?,1,?,?)")
      .bind(makeId(),invoiceId,line.tx.id,"PAYNEX transaction SaaS fee ("+profile.fee_basis_points+" bps)",line.fee,line.fee));
    if (statements.length) await env.DB.batch(statements);
    created++;
  }
  return { period_start:periodStart,period_end:periodEnd,invoices_created:created };
}

function corsOrigin(request, env) {
  const origin = request.headers.get("origin") || "*";
  const configured = (env.CORS_ORIGIN || "").split(",").map(x => x.trim()).filter(Boolean);
  return origin && configured.includes(origin) ? origin : "null";
}
export default {
  async fetch(request, env) {
    const origin = corsOrigin(request, env);
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "access-control-allow-origin": origin,
          "access-control-allow-methods": "GET,POST,OPTIONS",
          "access-control-allow-headers": "content-type,authorization,x-api-key,x-admin-token,idempotency-key",
          "access-control-max-age": "600",
          "vary": "Origin"
        }
      });
    }
    const url = new URL(request.url);
    if (request.method === "GET" && ["/", "/dashboard", "/dashboard/"].includes(url.pathname) && env.ASSETS) {
      const assetUrl = new URL("/index.html", request.url);
      return env.ASSETS.fetch(new Request(assetUrl, request));
    }
    if (url.pathname.startsWith("/api/")) {
      const rate = await enforceRateLimit(env, request, url);
      if (rate.limited) {
        return new Response(JSON.stringify({ error: "Rate limit exceeded", retry_after_seconds: rate.retryAfter }), {
          status: 429,
          headers: {
            "content-type": "application/json; charset=utf-8",
            "retry-after": String(rate.retryAfter),
            "cache-control": "no-store",
            "access-control-allow-origin": origin,
            "vary": "Origin"
          }
        });
      }
    }
    try {
      if (url.pathname.startsWith("/api/admin/")) {
        if (!(env.ADMIN_API_TOKEN || env.ADMIN_ACCESS_KEY)) return json({ error: "Admin access is not configured" }, 503, origin);
        if (!await authenticateAdmin(request, env)) return json({ error: "Unauthorised" }, 401, origin);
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
        const merchantBillingRoute = url.pathname.match(/^\/api\/admin\/merchants\/([0-9a-f-]{36})\/saas-billing$/i);
        if (request.method === "POST" && merchantBillingRoute) {
          const body = await request.json().catch(() => ({}));
          const mode=String(body.billing_mode || "transaction_fee");
          const fee=Number(body.fee_basis_points ?? 100);
          const grace=Number(body.grace_days ?? 7);
          const exempt=body.own_business_exempt===true?1:0;
          if(!["transaction_fee","subscription","free"].includes(mode) || !Number.isInteger(fee) || fee<0 || fee>200 || !Number.isInteger(grace) || grace<0 || grace>60) return json({error:"Invalid SaaS billing profile; fee must be 0-200 bps and grace_days 0-60"},400,origin);
          const merchant=await env.DB.prepare("SELECT id FROM merchants WHERE id=?").bind(merchantBillingRoute[1]).first();
          if(!merchant) return json({error:"Merchant not found"},404,origin);
          await env.DB.prepare("INSERT INTO saas_billing_profiles (merchant_id,billing_mode,fee_basis_points,grace_days,own_business_exempt) VALUES (?,?,?,?,?) ON CONFLICT(merchant_id) DO UPDATE SET billing_mode=excluded.billing_mode,fee_basis_points=excluded.fee_basis_points,grace_days=excluded.grace_days,own_business_exempt=excluded.own_business_exempt,updated_at=datetime('now')")
            .bind(merchant.id,mode,fee,grace,exempt).run();
          await env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,actor,action,resource_type,resource_id,metadata_json) VALUES (?,?,'admin','saas_billing_profile.updated','merchant',?,?)")
            .bind(makeId(),merchant.id,merchant.id,JSON.stringify({billing_mode:mode,fee_basis_points:fee,grace_days:grace,own_business_exempt:!!exempt})).run();
          return json({merchant_id:merchant.id,billing_mode:mode,fee_basis_points:fee,grace_days:grace,own_business_exempt:!!exempt},200,origin);
        }
        const merchantReviewRoute = url.pathname.match(/^\/api\/admin\/merchants\/([0-9a-f-]{36})\/reviews$/i);
        if (request.method === "GET" && merchantReviewRoute) {
          const rows = await env.DB.prepare("SELECT id,review_type,status,reviewer_id,evidence_ref,notes,reviewed_at,created_at FROM merchant_review_records WHERE merchant_id=? ORDER BY created_at DESC").bind(merchantReviewRoute[1]).all();
          return json({reviews:rows.results || []},200,origin);
        }
        if (request.method === "POST" && merchantReviewRoute) {
          const body = await request.json().catch(() => ({}));
          const reviewType=String(body.review_type || "");
          const reviewStatus=String(body.status || "pending");
          if (!["identity","business","bank_ownership","risk"].includes(reviewType) || !["pending","approved","rejected","expired"].includes(reviewStatus)) return json({error:"Invalid review_type or status"},400,origin);
          const merchant=await env.DB.prepare("SELECT id FROM merchants WHERE id=?").bind(merchantReviewRoute[1]).first();
          if(!merchant) return json({error:"Merchant not found"},404,origin);
          const id=makeId();
          await env.DB.prepare("INSERT INTO merchant_review_records (id,merchant_id,review_type,status,reviewer_id,evidence_ref,notes,reviewed_at) VALUES (?,?,?,?,?,?,?,CASE WHEN ? IN ('approved','rejected','expired') THEN datetime('now') ELSE NULL END)")
            .bind(id,merchant.id,reviewType,reviewStatus,"admin",String(body.evidence_ref||"").slice(0,500)||null,String(body.notes||"").slice(0,1000)||null,reviewStatus).run();
          if (reviewType === "bank_ownership") {
            await env.DB.prepare("UPDATE merchants SET upi_ownership_verified=CASE WHEN upi_account_type='business' AND upi_id IS NOT NULL AND ?='approved' THEN 1 ELSE 0 END WHERE id=?")
              .bind(reviewStatus,merchant.id).run();
          }
          await env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,actor,action,resource_type,resource_id,metadata_json) VALUES (?,?,'admin',?,'merchant_review',?,?)")
            .bind(makeId(),merchant.id,"merchant_review."+reviewStatus,id,JSON.stringify({review_type:reviewType})).run();
          return json({id,merchant_id:merchant.id,review_type:reviewType,status:reviewStatus},201,origin);
        }
        if (request.method === "GET" && url.pathname === "/api/admin/merchants") {
          const status = url.searchParams.get("status") || "pending";
          if (!["pending", "active", "suspended"].includes(status)) return json({ error: "Invalid merchant status" }, 400, origin);
          const rows = await env.DB.prepare(
            "SELECT m.id,m.business_name,m.email,m.upi_id,m.currency,m.status,m.created_at,(SELECT COUNT(*) FROM api_keys k WHERE k.merchant_id=m.id AND k.revoked_at IS NULL) AS active_key_count FROM merchants m WHERE m.status=? ORDER BY m.created_at DESC LIMIT 100"
          ).bind(status).all();
          return json({ merchants: rows.results || [] }, 200, origin);
        }
        const match = url.pathname.match(/^\/api\/admin\/merchants\/([0-9a-f-]{36})\/(approve|suspend|reactivate)$/i);
        if (request.method === "POST" && match) {
          const [, merchantId, action] = match;
          if (action === "approve") {
            const reviews = await env.DB.prepare("SELECT review_type,status FROM merchant_review_records WHERE merchant_id=? AND review_type IN ('identity','business','bank_ownership')").bind(merchantId).all();
            const approved = new Set((reviews.results || []).filter(x => x.status === "approved").map(x => x.review_type));
            if (!["identity","business","bank_ownership"].every(x => approved.has(x))) {
              return json({ error: "Merchant approval requires approved identity, business and bank ownership review records.", required_reviews: ["identity","business","bank_ownership"] }, 409, origin);
            }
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
        if(prior) return json({received:true,duplicate:true},200,origin);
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
          const fulfillment=await fulfillVerifiedTransaction(env,transactionId);
          await env.DB.prepare("INSERT OR IGNORE INTO provider_events (provider,provider_event_id,transaction_id) VALUES ('upi_partner',?,?)").bind(eventId,transactionId).run();
          await enqueueVerifiedTransactionEvent(env,transactionId,"payment.succeeded");
          return json({received:true,duplicate:true,fulfillment},200,origin);
        }
        if(tx.status!=="pending" || tx.provider_reference && tx.provider_reference!==providerReference) return json({error:"Transaction is not eligible for verification"},409,origin);
        const updated=await env.DB.prepare("UPDATE transactions SET status='verified',method='upi_partner',provider_reference=?,verification_source='authorised_upi_partner_webhook',verified_at=datetime('now'),updated_at=datetime('now') WHERE id=? AND status='pending' AND amount_minor=? AND currency=?").bind(providerReference,transactionId,payment.amount_minor,payment.currency).run();
        if(!updated.meta?.changes) return json({error:"Transaction changed during verification"},409,origin);
        const evidenceHash=await sha256(rawBody);
        await env.DB.prepare("INSERT INTO verification_attempts (id,transaction_id,provider,attempt_type,outcome,provider_reference,evidence_hash,reason_code) VALUES (?,?,'upi_partner','webhook','verified',?,?,?)").bind(makeId(),transactionId,providerReference,evidenceHash,"signed_settled_bank_partner_event").run();
        const ledger=await postMerchantCollectionLedger(env,transactionId,"authorised_upi_partner_webhook",evidenceHash);
        const fulfillment=await fulfillVerifiedTransaction(env,transactionId);
        await env.DB.prepare("INSERT OR IGNORE INTO provider_events (provider,provider_event_id,transaction_id) VALUES ('upi_partner',?,?)").bind(eventId,transactionId).run();
        await enqueueVerifiedTransactionEvent(env,transactionId,"payment.succeeded");
        return json({received:true,transaction_id:transactionId,status:"verified",ledger,fulfillment},200,origin);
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
          "SELECT p.id,p.merchant_id,p.amount_minor,p.currency,p.expires_at,m.upi_id,m.upi_account_type,m.upi_ownership_verified,m.business_name,o.id AS offer_id,o.kind AS offer_kind FROM payment_links p JOIN merchants m ON m.id=p.merchant_id LEFT JOIN offer_payment_links opl ON opl.payment_link_id=p.id LEFT JOIN offer_catalog o ON o.id=opl.offer_id AND o.status='active' WHERE p.id=? AND p.status='active' AND m.status='active'"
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
        if (!paytmEnabled && (!row.upi_id || row.upi_account_type !== "business" || Number(row.upi_ownership_verified) !== 1)) {
          return json({ error: "Direct UPI public checkout is disabled until the merchant's business UPI account ownership has been approved." }, 409, origin);
        }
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
        const reviews = await env.DB.prepare("SELECT review_type,status FROM merchant_review_records WHERE merchant_id=? AND review_type IN ('identity','business','bank_ownership')").bind(merchantId).all();
        const approved = new Set((reviews.results || []).filter(x => x.status === "approved").map(x => x.review_type));
        if (!["identity","business","bank_ownership"].every(x => approved.has(x))) {
          return json({ error: "Live API key issuance is blocked until identity, business and bank ownership reviews are approved by an administrator.", required_reviews: ["identity","business","bank_ownership"] }, 403, origin);
        }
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
        const rows = await env.DB.prepare("SELECT id,offer_id,transaction_id,customer_ref,customer_email,CASE WHEN status='active' AND expires_at<=datetime('now') THEN 'expired' ELSE status END AS status,starts_at,expires_at,created_at FROM subscriptions WHERE merchant_id=? ORDER BY created_at DESC LIMIT 100").bind(merchantId).all();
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
          if(body.merchant_confirmed_in_bank_statement!==true) return json({error:"Merchant must explicitly confirm the credit in their own bank statement"},400,origin);
          const bankReference=String(body.bank_reference||"").trim().slice(0,120);
          const bankPostedAt=String(body.bank_posted_at||"").trim().slice(0,50);
          const bankAmount=Number(body.bank_amount_minor);
          const bankCurrency=String(body.currency||attempt.currency).toUpperCase();
          if(bankReference.length<4 || !Number.isSafeInteger(bankAmount) || bankAmount!==Number(attempt.amount_minor) || bankCurrency!==attempt.currency || !bankPostedAt || Number.isNaN(Date.parse(bankPostedAt))) return json({error:"Bank reference, valid posting date, exact amount and matching currency are required"},400,origin);
          const existing=await env.DB.prepare("SELECT id FROM transactions WHERE merchant_id=? AND method='direct_upi' AND provider_reference=?").bind(merchantId,bankReference).first();
          if(existing) return json({error:"This bank reference has already been used for another transaction"},409,origin);
          if(attempt.order_status!=="awaiting_payment") return json({error:"Order is not awaiting payment"},409,origin);
          const transactionId=makeId();
          const evidenceHash=await sha256(JSON.stringify({bankReference,bankPostedAt,bankAmount,currency:bankCurrency,source:"merchant_manual_bank_review"}));
          try {
            const results=await env.DB.batch([
              env.DB.prepare("INSERT INTO transactions (id,merchant_id,amount_minor,currency,status,method,payer_reference,provider_reference,verification_source,verified_at) SELECT ?,p.merchant_id,p.amount_minor,p.currency,'verified','direct_upi',?,?, 'merchant_manual_bank_review',datetime('now') FROM payment_attempts p JOIN orders o ON o.id=p.order_id AND o.merchant_id=p.merchant_id AND o.status='awaiting_payment' AND o.amount_minor=p.amount_minor AND o.currency=p.currency WHERE p.id=? AND p.merchant_id=? AND p.status IN ('created','pending','unknown') AND p.transaction_id IS NULL").bind(transactionId,String(body.payer_reference||"").slice(0,120)||null,bankReference,attemptId,merchantId),
              env.DB.prepare("UPDATE payment_attempts SET transaction_id=?,provider_reference=?,status='verified',updated_at=datetime('now') WHERE id=? AND merchant_id=? AND status IN ('created','pending','unknown') AND transaction_id IS NULL").bind(transactionId,bankReference,attemptId,merchantId),
              env.DB.prepare("UPDATE orders SET status='paid',paid_at=datetime('now'),updated_at=datetime('now') WHERE id=? AND merchant_id=? AND status='awaiting_payment'").bind(attempt.order_id,merchantId),
              env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,actor,action,resource_type,resource_id,metadata_json) SELECT ?,?,'merchant',?,'payment_attempt',?,? WHERE EXISTS (SELECT 1 FROM transactions WHERE id=? AND merchant_id=?)").bind(makeId(),merchantId,"payment_attempt.direct_upi_verified",attemptId,JSON.stringify({transaction_id:transactionId,bank_reference:bankReference,bank_posted_at:bankPostedAt,amount_minor:bankAmount,currency:bankCurrency,verification_source:"merchant_manual_bank_review"}),transactionId,merchantId),
              env.DB.prepare("INSERT INTO verification_attempts (id,transaction_id,provider,attempt_type,outcome,provider_reference,evidence_hash,reason_code) SELECT ?,?,'direct_upi','reconciliation','verified',?,?,? WHERE EXISTS (SELECT 1 FROM transactions WHERE id=? AND merchant_id=?)").bind(makeId(),transactionId,bankReference,evidenceHash,"merchant_manual_bank_statement_attestation",transactionId,merchantId)
            ]);
            if(!results?.[0]?.meta?.changes || !results?.[2]?.meta?.changes) return json({error:"Attempt was already processed or its order is no longer awaiting payment"},409,origin);
          } catch { return json({error:"Could not record bank-statement review; verify the reference is unique and retry"},409,origin); }
          const postVerification=await Promise.allSettled([
            enqueueVerifiedTransactionEvent(env,transactionId,"payment.succeeded"),
            fulfillVerifiedTransaction(env,transactionId),
            postMerchantCollectionLedger(env,transactionId,"merchant_manual_bank_review",evidenceHash)
          ]);
          const webhookQueued=postVerification[0].status==="fulfilled";
          const fulfillment=postVerification[1].status==="fulfilled"?postVerification[1].value:{pending:true};
          const ledger=postVerification[2].status==="fulfilled"?postVerification[2].value:{pending:true};
          if(!webhookQueued || postVerification[1].status!=="fulfilled" || postVerification[2].status!=="fulfilled") {
            await env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,actor,action,resource_type,resource_id,metadata_json) VALUES (?,?,'system','payment.post_verification_processing_failed','transaction',?,?)")
              .bind(makeId(),merchantId,transactionId,JSON.stringify({webhook_queued:webhookQueued,fulfillment_pending:postVerification[1].status!=="fulfilled",ledger_pending:postVerification[2].status!=="fulfilled"})).run();
          }
          return json({attempt_id:attemptId,transaction_id:transactionId,status:"verified",verification_source:"merchant_manual_bank_review",webhook_queued:webhookQueued,fulfillment,ledger,post_verification_processing_pending:!webhookQueued || postVerification[1].status!=="fulfilled" || postVerification[2].status!=="fulfilled",note:"Merchant attestation recorded. PAYNEX did not independently access or verify the bank account."},201,origin);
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
          const rows=await env.DB.prepare("SELECT id,order_id,transaction_id,rail_type,provider_code,provider_reference,status,amount_minor,currency,created_at,updated_at FROM payment_attempts WHERE merchant_id=? ORDER BY created_at DESC LIMIT 100").bind(merchantId).all();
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
        if (request.method === "POST" && url.pathname === "/api/v1/reconciliation/rows") {
          if (!Array.isArray(body.rows) || body.rows.length<1 || body.rows.length>500) return json({error:"rows must contain 1-500 statement rows"},400,origin);
          const id=makeId();
          await env.DB.prepare("INSERT INTO reconciliation_batches (id,merchant_id,source_type,file_name,status,total_rows) VALUES (?,?,'manual',?,'processing',?)").bind(id,merchantId,String(body.file_name||"manual-import.csv").slice(0,160),body.rows.length).run();
          let matched=0, unmatched=0;
          for (const row of body.rows) {
            const ref=String(row.external_reference||"").slice(0,160);
            const amount=Number(row.amount_minor);
            const currency=String(row.currency||"INR").toUpperCase();
            const candidates=ref ? await env.DB.prepare("SELECT id,provider_reference,amount_minor,currency FROM transactions WHERE merchant_id=? AND provider_reference=?").bind(merchantId,ref).all() : {results:[]};
            const exact=(candidates.results||[]).filter(tx=>Number(tx.amount_minor)===amount&&tx.currency===currency);
            const status=exact.length===1?"matched":exact.length>1?"duplicate":(candidates.results||[]).length?"amount_mismatch":"unmatched";
            if(status==="matched") matched++; else unmatched++;
            await env.DB.prepare("INSERT INTO reconciliation_items (id,batch_id,merchant_id,transaction_id,external_reference,amount_minor,currency,item_status,row_data_json) VALUES (?,?,?,?,?,?,?,?,?)")
              .bind(makeId(),id,merchantId,status==="matched"?exact[0].id:null,ref||null,Number.isSafeInteger(amount)&&amount>0?amount:null,currency,status,JSON.stringify({posted_at:String(row.posted_at||"").slice(0,40)})).run();
          }
          await env.DB.prepare("UPDATE reconciliation_batches SET status=?,matched_rows=?,unmatched_rows=?,completed_at=datetime('now') WHERE id=? AND merchant_id=?").bind(unmatched?"needs_review":"completed",matched,unmatched,id,merchantId).run();
          return json({batch_id:id,total_rows:body.rows.length,matched_rows:matched,unmatched_rows:unmatched,status:unmatched?"needs_review":"completed",note:"Only existing transaction provider references are matched. Customer-entered UTR alone never verifies a payment."},201,origin);
        }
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
    ctx.waitUntil(Promise.allSettled([deliverWebhookBatch(env), runVerificationMonitor(env), runSaasBillingInvoiceCycle(env, controller.scheduledTime), runLedgerRepair(env)]));
  }
};
