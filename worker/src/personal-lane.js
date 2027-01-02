/**
 * Personal collection lane (Route B).
 *
 * Owner-operated collection into the owner's OWN personal UPI ID, with no PSP and
 * no third-party KYC. This module is intentionally isolated from merchant checkout:
 *
 *  - It never enables personal UPI on public merchant checkout (migration 0019 gate
 *    stays intact).
 *  - It never marks a payment as bank-verified. A signed LocalProof observation can
 *    only produce `observed_paid`; `confirmed` requires the owner's explicit
 *    attestation that the credit is visible in their own UPI/bank app.
 *  - Every order carries a unique paise offset so two customers paying the same
 *    amount stay distinguishable.
 *  - Hard caps (daily, monthly, per-order, open orders, payer allowlist) exist to
 *    limit bank/NPCI risk on a personal VPA, not to make it risk-free.
 *
 * PAYNEX never holds, pools or settles customer funds in this lane.
 */
import { buildUpiIntent, simplifyUpiIntent } from "./providers/upi-intent.js";
import { newPublicToken, validateCheckoutLinkInput } from "./public-link.js";

export const PERSONAL_ORDER_STATUSES = ["pending", "observed_paid", "confirmed", "expired", "cancelled"];
export const MAX_OFFSET_PAISE = 9;
export const ORDER_TTL_MINUTES = 30;
export const OBSERVATION_GRACE_MINUTES = 30;
export const OBSERVATION_CLOCK_SKEW_MINUTES = 5;
const REFERENCE_RE = /^[A-Za-z0-9_-]{8,80}$/;
const UPI_RE = /^[A-Za-z0-9._-]{2,128}@[A-Za-z0-9.-]{2,128}$/;

const text = (value, max) => String(value ?? "").trim().slice(0, max);

/**
 * Pick the lowest free paise offset for a base amount.
 * Returns null when every slot in 1..maxOffset is already taken by a live order.
 */
export function allocateOffset(baseAmountMinor, occupiedOffsets, maxOffset = MAX_OFFSET_PAISE) {
  if (!Number.isSafeInteger(baseAmountMinor) || baseAmountMinor < 1) {
    throw new Error("Base amount must be a positive integer number of paise");
  }
  const limit = Math.max(1, Math.min(MAX_OFFSET_PAISE, Number(maxOffset) || MAX_OFFSET_PAISE));
  const taken = new Set((occupiedOffsets || []).map((value) => Number(value)));
  for (let offset = 1; offset <= limit; offset += 1) {
    if (!taken.has(offset)) return offset;
  }
  return null;
}

/**
 * Pure cap check for a new order. Caps are measured on money already received or
 * expected today / this month, so a spike is blocked before a second payer arrives.
 */
export function checkCaps({ amountMinor, dailyReceivedMinor = 0, monthlyReceivedMinor = 0, openOrders = 0, profile = {} }) {
  const maxOrder = Number(profile.max_order_minor ?? 0);
  const dailyCap = Number(profile.daily_cap_minor ?? 0);
  const monthlyCap = Number(profile.monthly_cap_minor ?? 0);
  const maxOpen = Number(profile.max_open_orders ?? 0);
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 1) return { ok: false, reason: "invalid_amount" };
  if (maxOrder && amountMinor > maxOrder) return { ok: false, reason: "amount_above_per_order_cap" };
  if (dailyCap && dailyReceivedMinor + amountMinor > dailyCap) return { ok: false, reason: "daily_cap_reached" };
  if (monthlyCap && monthlyReceivedMinor + amountMinor > monthlyCap) return { ok: false, reason: "monthly_cap_reached" };
  if (maxOpen && openOrders >= maxOpen) return { ok: false, reason: "too_many_open_orders" };
  return { ok: true, reason: null };
}

const toMs = (value) => {
  const raw = String(value ?? "").trim();
  if (!raw) return NaN;
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(raw) ? raw.replace(" ", "T") + "Z" : raw;
  return Date.parse(normalized);
};

/**
 * Does a signed observation plausibly belong to this order?
 * Credit direction only, exact payable amount (offset included), and a bounded window.
 */
export function observationFitsOrder(observation, order) {
  if (!observation || !order) return false;
  if (String(observation.direction || "unknown") !== "credit") return false;
  if (String(observation.currency || "INR").toUpperCase() !== "INR") return false;
  if (!Number.isSafeInteger(Number(observation.amount_minor))) return false;
  if (Number(observation.amount_minor) !== Number(order.payable_amount_minor)) return false;
  const observedAt = toMs(observation.observed_at);
  const createdAt = toMs(order.created_at);
  const expiresAt = toMs(order.expires_at);
  if (!Number.isFinite(observedAt) || !Number.isFinite(createdAt) || !Number.isFinite(expiresAt)) return false;
  const earliest = createdAt - OBSERVATION_CLOCK_SKEW_MINUTES * 60 * 1000;
  const latest = expiresAt + OBSERVATION_GRACE_MINUTES * 60 * 1000;
  return observedAt >= earliest && observedAt <= latest;
}

/**
 * Resolve one observation against candidate orders.
 * Ambiguity is never auto-resolved: it is returned for owner review instead.
 */
export function matchObservation(observation, orders) {
  const candidates = (orders || []).filter((order) => observationFitsOrder(observation, order));
  if (candidates.length === 0) return { status: "none", orderId: null };
  if (candidates.length > 1) {
    return { status: "ambiguous", orderId: null, candidateIds: candidates.map((order) => order.id) };
  }
  return { status: "matched", orderId: candidates[0].id };
}

function reference() {
  return "PC" + crypto.randomUUID().replace(/-/g, "").toUpperCase();
}

function validateProfileInput(body) {
  const upiId = text(body.upi_id, 128);
  const payeeName = text(body.payee_name, 100);
  if (!UPI_RE.test(upiId)) throw new Error("A valid personal UPI ID is required");
  if (!payeeName) throw new Error("A payee name is required");
  if (body.account_type && String(body.account_type) !== "personal") {
    throw new Error("This lane only accepts a personal UPI account; business UPI uses merchant checkout");
  }
  if (body.risk_acknowledged !== true) {
    throw new Error("Explicit acknowledgement of personal-UPI risk is required");
  }
  const int = (value, fallback) => {
    if (value === undefined || value === null) return fallback;
    const parsed = Number(value);
    if (!Number.isSafeInteger(parsed) || parsed < 1) throw new Error("Cap values must be positive integers in paise");
    return parsed;
  };
  const profile = {
    upi_id: upiId,
    payee_name: payeeName,
    daily_cap_minor: int(body.daily_cap_minor, 200000),
    monthly_cap_minor: int(body.monthly_cap_minor, 2000000),
    max_order_minor: int(body.max_order_minor, 200000),
    max_open_orders: Math.max(1, Math.min(50, int(body.max_open_orders, 5))),
    allowlist_only: body.allowlist_only === false ? 0 : 1,
    sweep_interval_hours: Math.max(1, Math.min(168, int(body.sweep_interval_hours, 24))),
    enabled: body.enabled === false ? 0 : 1
  };
  if (profile.max_order_minor > profile.daily_cap_minor) {
    throw new Error("Per-order cap cannot exceed the daily cap");
  }
  if (profile.daily_cap_minor > profile.monthly_cap_minor) {
    throw new Error("Daily cap cannot exceed the monthly cap");
  }
  return profile;
}

async function receivedTotals(env, merchantId) {
  const row = await env.DB.prepare(
    `SELECT
       COALESCE(SUM(CASE WHEN datetime(created_at) >= datetime('now','start of day') THEN payable_amount_minor ELSE 0 END),0) AS daily_minor,
       COALESCE(SUM(payable_amount_minor),0) AS monthly_minor,
       COALESCE(SUM(CASE WHEN status IN ('pending','observed_paid') THEN 1 ELSE 0 END),0) AS open_orders
     FROM personal_collection_orders
     WHERE merchant_id=? AND status IN ('pending','observed_paid','confirmed')
       AND datetime(created_at) >= datetime('now','start of month')`
  ).bind(merchantId).first();
  return {
    dailyReceivedMinor: Number(row?.daily_minor || 0),
    monthlyReceivedMinor: Number(row?.monthly_minor || 0),
    openOrders: Number(row?.open_orders || 0)
  };
}

/**
 * Match every unmatched credit observation for a merchant against live orders.
 * Called from the observer path and from the reconcile endpoint.
 */
export async function matchPendingObservations(env, merchantId) {
  const orders = await env.DB.prepare(
    `SELECT id,payable_amount_minor,created_at,expires_at FROM personal_collection_orders
     WHERE merchant_id=? AND status='pending' AND datetime(expires_at) > datetime('now','-1 hour')`
  ).bind(merchantId).all();
  const candidates = orders.results || [];
  if (candidates.length === 0) return { matched: 0, ambiguous: 0 };

  const observations = await env.DB.prepare(
    `SELECT id,amount_minor,currency,direction,observed_at FROM localproof_observations
     WHERE merchant_id=? AND match_state='unmatched' AND direction='credit'
       AND datetime(received_at) > datetime('now','-1 day')
     ORDER BY observed_at ASC LIMIT 100`
  ).bind(merchantId).all();

  let matched = 0;
  let ambiguous = 0;
  for (const observation of observations.results || []) {
    const result = matchObservation(observation, candidates.filter((order) => !order.__matched));
    if (result.status === "matched") {
      const order = candidates.find((row) => row.id === result.orderId);
      if (!order || order.__matched) continue;
      const update = await env.DB.prepare(
        `UPDATE personal_collection_orders
            SET status='observed_paid', observation_id=?, observed_at=?
          WHERE id=? AND merchant_id=? AND status='pending' AND observation_id IS NULL`
      ).bind(observation.id, observation.observed_at, order.id, merchantId).run();
      if (Number(update.meta?.changes || 0) === 1) {
        order.__matched = true;
        matched += 1;
        await env.DB.batch([
          env.DB.prepare(
            "UPDATE localproof_observations SET match_state='possible_match', matched_transaction_id=NULL WHERE id=? AND merchant_id=?"
          ).bind(observation.id, merchantId),
          env.DB.prepare(
            "INSERT INTO personal_collection_events (id,merchant_id,order_id,kind,detail_json) VALUES (?,?,?,?,?)"
          ).bind(crypto.randomUUID(), merchantId, order.id, "observation_matched", JSON.stringify({
            observation_id: observation.id,
            amount_minor: Number(observation.amount_minor),
            bank_verified: false,
            note: "Signed device observation only. Owner attestation is still required."
          }))
        ]);
      }
    } else if (result.status === "ambiguous") {
      ambiguous += 1;
      await env.DB.prepare(
        "INSERT INTO personal_collection_events (id,merchant_id,order_id,kind,detail_json) VALUES (?,?,?,?,?)"
      ).bind(crypto.randomUUID(), merchantId, null, "observation_ambiguous", JSON.stringify({
        observation_id: observation.id,
        candidate_ids: result.candidateIds
      })).run();
    }
  }
  return { matched, ambiguous };
}

/**
 * Create one personal collection order.
 *
 * Shared by the owner-authenticated route and the public checkout path, so caps,
 * allowlist, offset allocation, audit events and the response shape stay identical
 * whichever door the order came through. A public caller can only ever pass the
 * amount and customer reference that the owner already fixed on a checkout link.
 */
export async function createPersonalOrder(env, { merchantId, amountMinor, customerRef = null, note = null }) {
  const profile = await env.DB.prepare(
    "SELECT * FROM personal_collection_profiles WHERE merchant_id=?"
  ).bind(merchantId).first();
  if (!profile) return { ok: false, status: 409, body: { error: "Configure the personal collection profile first" } };
  if (!Number(profile.enabled)) return { ok: false, status: 409, body: { error: "Personal collection lane is disabled" } };

  const customer = text(customerRef, 120) || null;
  if (profile.allowlist_only === 1) {
    if (!customer) return { ok: false, status: 400, body: { error: "A customer reference is required because this lane is allowlist-only" } };
    const allowed = await env.DB.prepare(
      "SELECT 1 AS ok FROM personal_collection_allowlist WHERE merchant_id=? AND customer_ref=?"
    ).bind(merchantId, customer).first();
    if (!allowed) return { ok: false, status: 403, body: { error: "This customer reference is not on the personal collection allowlist" } };
  }

  await env.DB.prepare("UPDATE personal_collection_orders SET status='expired' WHERE merchant_id=? AND status='pending' AND datetime(expires_at)<=datetime('now')").bind(merchantId).run();
  const totals = await receivedTotals(env, merchantId);
  const cap = checkCaps({ amountMinor, ...totals, profile });
  if (!cap.ok) return { ok: false, status: 429, body: { error: "Personal collection cap blocked this order", reason: cap.reason, caps: {
    daily_cap_minor: Number(profile.daily_cap_minor),
    monthly_cap_minor: Number(profile.monthly_cap_minor),
    max_order_minor: Number(profile.max_order_minor),
    max_open_orders: Number(profile.max_open_orders)
  } } };

  const occupied = await env.DB.prepare(
    "SELECT offset_paise FROM personal_collection_orders WHERE merchant_id=? AND base_amount_minor=? AND status IN ('pending','observed_paid')"
  ).bind(merchantId, amountMinor).all();
  const offset = allocateOffset(amountMinor, (occupied.results || []).map((row) => row.offset_paise));
  if (offset === null) {
    return { ok: false, status: 409, body: { error: "All unique amount slots for this base amount are in use; try again after a pending order expires", base_amount_minor: amountMinor } };
  }

  const payable = amountMinor + offset;
  const ref = reference();
  let intent;
  try {
    intent = buildUpiIntent({ upiId: profile.upi_id, payeeName: profile.payee_name, amountMinor: payable, currency: "INR", transactionId: ref });
  } catch (error) {
    return { ok: false, status: 400, body: { error: error.message } };
  }
  const id = crypto.randomUUID();
  try {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO personal_collection_orders
           (id,merchant_id,reference,base_amount_minor,offset_paise,payable_amount_minor,currency,note,customer_ref,status,expires_at)
         VALUES (?,?,?,?,?,?,'INR',?,?,'pending',datetime('now','+${ORDER_TTL_MINUTES} minutes'))`
      ).bind(id, merchantId, ref, amountMinor, offset, payable, text(note, 200) || null, customer),
      env.DB.prepare(
        "INSERT INTO personal_collection_events (id,merchant_id,order_id,kind,detail_json) VALUES (?,?,?,'order_created',?)"
      ).bind(crypto.randomUUID(), merchantId, id, JSON.stringify({ base_amount_minor: amountMinor, offset_paise: offset, payable_amount_minor: payable, customer_ref: customer }))
    ]);
  } catch {
    return { ok: false, status: 409, body: { error: "Could not reserve this unique amount; retry with the same or a different amount" } };
  }
  const row = await env.DB.prepare("SELECT expires_at,created_at FROM personal_collection_orders WHERE id=?").bind(id).first();
  return {
    ok: true,
    status: 201,
    body: {
      order_id: id,
      reference: ref,
      status: "pending",
      base_amount_minor: amountMinor,
      offset_paise: offset,
      payable_amount_minor: payable,
      currency: "INR",
      upi_intent: intent,
      upi_open_intent: simplifyUpiIntent(intent),
      qr_payload: intent,
      expires_at: row?.expires_at || null,
      created_at: row?.created_at || null,
      lane: "personal_collection",
      bank_verified: false,
      note: "Customer pays this exact amount including paise. PAYNEX marks it observed_paid from a signed device observation and confirmed only after your attestation."
    }
  };
}

export async function handlePersonalLaneRequest(request, env, origin, authenticate, json) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (!path.startsWith("/api/v1/personal/")) return null;
  const respond = (data, status = 200) => json(data, status, origin);

  const orderRoute = path.match(/^\/api\/v1\/personal\/orders\/([A-Za-z0-9-]{8,64})(?:\/(confirm|cancel))?$/);

  const merchantId = await authenticate(request, env);
  if (!merchantId) return respond({ error: "Unauthorised" }, 401);

  // ---- profile ----
  if (path === "/api/v1/personal/profile" && request.method === "GET") {
    const profile = await env.DB.prepare(
      `SELECT upi_id,payee_name,account_type,enabled,daily_cap_minor,monthly_cap_minor,max_order_minor,
              max_open_orders,allowlist_only,sweep_interval_hours,last_sweep_at,risk_acknowledged_at,updated_at
         FROM personal_collection_profiles WHERE merchant_id=?`
    ).bind(merchantId).first();
    if (!profile) return respond({ configured: false, lane: "personal_collection", bank_verified: false }, 200);
    const totals = await receivedTotals(env, merchantId);
    const lastSweep = toMs(profile.last_sweep_at);
    const sweepDue = !Number.isFinite(lastSweep) ||
      Date.now() - lastSweep >= Number(profile.sweep_interval_hours) * 3600 * 1000;
    return respond({
      configured: true,
      lane: "personal_collection",
      upi_id: profile.upi_id,
      payee_name: profile.payee_name,
      account_type: profile.account_type,
      enabled: Boolean(profile.enabled),
      caps: {
        daily_cap_minor: Number(profile.daily_cap_minor),
        monthly_cap_minor: Number(profile.monthly_cap_minor),
        max_order_minor: Number(profile.max_order_minor),
        max_open_orders: Number(profile.max_open_orders)
      },
      usage: {
        daily_minor: totals.dailyReceivedMinor,
        monthly_minor: totals.monthlyReceivedMinor,
        open_orders: totals.openOrders
      },
      allowlist_only: Boolean(profile.allowlist_only),
      sweep: { interval_hours: Number(profile.sweep_interval_hours), last_sweep_at: profile.last_sweep_at, sweep_due: sweepDue },
      bank_verified: false,
      note: "Personal UPI lane. PAYNEX never holds funds and never marks a payment bank-verified."
    }, 200);
  }

  if (path === "/api/v1/personal/profile" && request.method === "POST") {
    let body;
    try { body = await request.json(); } catch { return respond({ error: "Invalid JSON" }, 400); }
    let profile;
    try { profile = validateProfileInput(body); } catch (error) { return respond({ error: error.message }, 400); }
    await env.DB.prepare(
      `INSERT INTO personal_collection_profiles
         (merchant_id,upi_id,payee_name,account_type,enabled,daily_cap_minor,monthly_cap_minor,max_order_minor,
          max_open_orders,allowlist_only,sweep_interval_hours,risk_acknowledged_at,updated_at)
       VALUES (?,?,?,'personal',?,?,?,?,?,?,?,datetime('now'),datetime('now'))
       ON CONFLICT(merchant_id) DO UPDATE SET
         upi_id=excluded.upi_id,payee_name=excluded.payee_name,enabled=excluded.enabled,
         daily_cap_minor=excluded.daily_cap_minor,monthly_cap_minor=excluded.monthly_cap_minor,
         max_order_minor=excluded.max_order_minor,max_open_orders=excluded.max_open_orders,
         allowlist_only=excluded.allowlist_only,sweep_interval_hours=excluded.sweep_interval_hours,
         risk_acknowledged_at=datetime('now'),updated_at=datetime('now')`
    ).bind(
      merchantId, profile.upi_id, profile.payee_name, profile.enabled, profile.daily_cap_minor,
      profile.monthly_cap_minor, profile.max_order_minor, profile.max_open_orders,
      profile.allowlist_only, profile.sweep_interval_hours
    ).run();
    await env.DB.prepare(
      "INSERT INTO personal_collection_events (id,merchant_id,order_id,kind,detail_json) VALUES (?,?,NULL,'profile_saved',?)"
    ).bind(crypto.randomUUID(), merchantId, JSON.stringify({
      account_type: "personal",
      caps: {
        daily_cap_minor: profile.daily_cap_minor,
        monthly_cap_minor: profile.monthly_cap_minor,
        max_order_minor: profile.max_order_minor,
        max_open_orders: profile.max_open_orders
      },
      allowlist_only: Boolean(profile.allowlist_only),
      risk_acknowledged: true
    })).run();
    return respond({
      saved: true,
      lane: "personal_collection",
      enabled: Boolean(profile.enabled),
      note: "Personal UPI lane configured. This does not enable personal UPI on public merchant checkout and does not make any payment bank-verified."
    }, 200);
  }

  // ---- allowlist ----
  if (path === "/api/v1/personal/allowlist" && request.method === "GET") {
    const rows = await env.DB.prepare(
      "SELECT customer_ref,label,created_at FROM personal_collection_allowlist WHERE merchant_id=? ORDER BY created_at DESC LIMIT 200"
    ).bind(merchantId).all();
    return respond({ allowlist: rows.results || [] }, 200);
  }
  if (path === "/api/v1/personal/allowlist" && request.method === "POST") {
    let body;
    try { body = await request.json(); } catch { return respond({ error: "Invalid JSON" }, 400); }
    const customerRef = text(body.customer_ref, 120);
    if (customerRef.length < 2) return respond({ error: "A customer reference is required" }, 400);
    await env.DB.prepare(
      "INSERT INTO personal_collection_allowlist (merchant_id,customer_ref,label) VALUES (?,?,?) ON CONFLICT(merchant_id,customer_ref) DO UPDATE SET label=excluded.label"
    ).bind(merchantId, customerRef, text(body.label, 120) || null).run();
    return respond({ saved: true, customer_ref: customerRef }, 200);
  }
  const allowDelete = path.match(/^\/api\/v1\/personal\/allowlist\/([^/]{2,120})$/);
  if (allowDelete && request.method === "DELETE") {
    const result = await env.DB.prepare(
      "DELETE FROM personal_collection_allowlist WHERE merchant_id=? AND customer_ref=?"
    ).bind(merchantId, decodeURIComponent(allowDelete[1])).run();
    return respond({ removed: Number(result.meta?.changes || 0) }, 200);
  }

  // ---- orders ----
  if (path === "/api/v1/personal/orders" && request.method === "POST") {
    let body;
    try { body = await request.json(); } catch { return respond({ error: "Invalid JSON" }, 400); }
    const created = await createPersonalOrder(env, {
      merchantId,
      amountMinor: Number(body.amount_minor),
      customerRef: body.customer_ref,
      note: body.note
    });
    return respond(created.body, created.status);
  }

  if (path === "/api/v1/personal/orders" && request.method === "GET") {
    const status = text(url.searchParams.get("status"), 20);
    const rows = await env.DB.prepare(
      `SELECT id,reference,base_amount_minor,offset_paise,payable_amount_minor,currency,note,customer_ref,status,
              expires_at,observed_at,confirmed_at,created_at
         FROM personal_collection_orders
        WHERE merchant_id=? ${PERSONAL_ORDER_STATUSES.includes(status) ? "AND status=?" : ""}
        ORDER BY created_at DESC LIMIT 100`
    ).bind(...(PERSONAL_ORDER_STATUSES.includes(status) ? [merchantId, status] : [merchantId])).all();
    return respond({ orders: rows.results || [] }, 200);
  }

  if (orderRoute) {
    const [, id, action] = orderRoute;
    const order = await env.DB.prepare(
      "SELECT * FROM personal_collection_orders WHERE id=? AND merchant_id=?"
    ).bind(id, merchantId).first();
    if (!order) return respond({ error: "Order not found" }, 404);

    if (!action && request.method === "GET") {
      const events = await env.DB.prepare(
        "SELECT kind,detail_json,created_at FROM personal_collection_events WHERE merchant_id=? AND order_id=? ORDER BY created_at ASC LIMIT 50"
      ).bind(merchantId, id).all();
      return respond({
        order,
        events: (events.results || []).map((row) => ({ kind: row.kind, detail: JSON.parse(row.detail_json || "{}"), created_at: row.created_at })),
        bank_verified: false
      }, 200);
    }

    if (action === "cancel" && request.method === "POST") {
      const result = await env.DB.prepare(
        "UPDATE personal_collection_orders SET status='cancelled' WHERE id=? AND merchant_id=? AND status='pending'"
      ).bind(id, merchantId).run();
      if (Number(result.meta?.changes || 0) !== 1) return respond({ error: "Only a pending order can be cancelled" }, 409);
      await env.DB.prepare(
        "INSERT INTO personal_collection_events (id,merchant_id,order_id,kind,detail_json) VALUES (?,?,?,'order_cancelled','{}')"
      ).bind(crypto.randomUUID(), merchantId, id).run();
      return respond({ order_id: id, status: "cancelled" }, 200);
    }

    if (action === "confirm" && request.method === "POST") {
      let body;
      try { body = await request.json(); } catch { body = {}; }
      if (body.owner_attests_credit_visible !== true) {
        return respond({ error: "Owner must explicitly attest that the credit is visible in their own UPI/bank app" }, 400);
      }
      if (!order.observation_id) {
        return respond({ error: "No signed device observation backs this order yet; it cannot be confirmed" }, 409);
      }
      if (order.status !== "observed_paid") {
        return respond({ error: "Only an observed_paid order can be confirmed", status: order.status }, 409);
      }
      const result = await env.DB.prepare(
        "UPDATE personal_collection_orders SET status='confirmed', confirmed_at=datetime('now') WHERE id=? AND merchant_id=? AND status='observed_paid'"
      ).bind(id, merchantId).run();
      if (Number(result.meta?.changes || 0) !== 1) return respond({ error: "Order state changed; refresh and retry" }, 409);
      await env.DB.batch([
        env.DB.prepare(
          "UPDATE localproof_observations SET match_state='awaiting_bank_confirmation' WHERE id=? AND merchant_id=?"
        ).bind(order.observation_id, merchantId),
        env.DB.prepare(
          "INSERT INTO personal_collection_events (id,merchant_id,order_id,kind,detail_json) VALUES (?,?,?,'owner_confirmed',?)"
        ).bind(crypto.randomUUID(), merchantId, id, JSON.stringify({
          amount_minor: Number(order.payable_amount_minor),
          observation_id: order.observation_id,
          attestation: "owner_attests_credit_visible",
          bank_verified: false
        })),
        env.DB.prepare(
          "INSERT INTO audit_logs (id,merchant_id,actor,action,resource_type,resource_id,metadata_json) VALUES (?,?,'merchant','personal_collection.confirmed','personal_collection_order',?,?)"
        ).bind(crypto.randomUUID(), merchantId, id, JSON.stringify({ amount_minor: Number(order.payable_amount_minor), attestation: "owner_attests_credit_visible" }))
      ]);
      return respond({
        order_id: id,
        status: "confirmed",
        amount_minor: Number(order.payable_amount_minor),
        bank_verified: false,
        note: "Recorded as owner-confirmed from a signed device observation. PAYNEX did not access your bank account."
      }, 200);
    }
  }

  // ---- public checkout links ----
  if (path === "/api/v1/personal/checkout-links" && request.method === "POST") {
    let body;
    try { body = await request.json(); } catch { return respond({ error: "Invalid JSON" }, 400); }
    let input;
    try { input = validateCheckoutLinkInput(body); } catch (error) { return respond({ error: error.message }, 400); }
    const profile = await env.DB.prepare(
      "SELECT enabled FROM personal_collection_profiles WHERE merchant_id=?"
    ).bind(merchantId).first();
    if (!profile) return respond({ error: "Configure the personal collection profile first" }, 409);
    if (!Number(profile.enabled)) return respond({ error: "Personal collection lane is disabled" }, 409);
    const allowed = await env.DB.prepare(
      "SELECT 1 AS ok FROM personal_collection_allowlist WHERE merchant_id=? AND customer_ref=?"
    ).bind(merchantId, input.customerRef).first();
    if (!allowed) return respond({ error: "Add this customer reference to the personal collection allowlist first" }, 403);

    const token = newPublicToken();
    const id = crypto.randomUUID();
    await env.DB.prepare(
      `INSERT INTO personal_collection_checkout_links
         (id,merchant_id,token,label,base_amount_minor,customer_ref,note,max_uses,expires_at)
       VALUES (?,?,?,?,?,?,?,?,?)`
    ).bind(id, merchantId, token, input.label, input.amountMinor, input.customerRef, input.note, input.maxUses, input.expiresAt).run();
    await env.DB.prepare(
      "INSERT INTO personal_collection_events (id,merchant_id,order_id,kind,detail_json) VALUES (?,?,NULL,'checkout_link_created',?)"
    ).bind(crypto.randomUUID(), merchantId, JSON.stringify({
      link_id: id, base_amount_minor: input.amountMinor, customer_ref: input.customerRef, max_uses: input.maxUses
    })).run();
    return respond({
      link_id: id,
      token,
      public_path: "/pay.html?t=" + token,
      base_amount_minor: input.amountMinor,
      customer_ref: input.customerRef,
      max_uses: input.maxUses,
      expires_at: input.expiresAt,
      lane: "personal_collection",
      bank_verified: false,
      note: "Share this path on your Worker host. The amount and customer reference are fixed server-side, so the merchant API key is never exposed."
    }, 201);
  }

  if (path === "/api/v1/personal/checkout-links" && request.method === "GET") {
    const rows = await env.DB.prepare(
      `SELECT id,token,label,base_amount_minor,customer_ref,note,enabled,max_uses,uses,expires_at,created_at
         FROM personal_collection_checkout_links WHERE merchant_id=? ORDER BY created_at DESC LIMIT 200`
    ).bind(merchantId).all();
    return respond({ links: (rows.results || []).map((row) => ({
      ...row,
      public_path: "/pay.html?t=" + row.token,
      uses_remaining: Math.max(0, Number(row.max_uses) - Number(row.uses))
    })) }, 200);
  }

  const linkRoute = path.match(/^\/api\/v1\/personal\/checkout-links\/([A-Za-z0-9-]{8,64})$/);
  if (linkRoute && request.method === "DELETE") {
    const result = await env.DB.prepare(
      "UPDATE personal_collection_checkout_links SET enabled=0, updated_at=datetime('now') WHERE id=? AND merchant_id=?"
    ).bind(linkRoute[1], merchantId).run();
    return respond({ disabled: Number(result.meta?.changes || 0) }, 200);
  }

  // ---- reconciliation ----
  if (path === "/api/v1/personal/reconcile" && request.method === "POST") {
    await env.DB.prepare("UPDATE personal_collection_orders SET status='expired' WHERE merchant_id=? AND status='pending' AND datetime(expires_at)<=datetime('now')").bind(merchantId).run();
    const result = await matchPendingObservations(env, merchantId);
    return respond({ ...result, bank_verified: false }, 200);
  }

  if (path === "/api/v1/personal/unmatched" && request.method === "GET") {
    const rows = await env.DB.prepare(
      `SELECT id,amount_minor,currency,direction,observed_at,received_at,match_state,
              CASE WHEN utr_hash IS NULL THEN 0 ELSE 1 END AS reference_present
         FROM localproof_observations
        WHERE merchant_id=? AND match_state='unmatched' AND direction='credit'
        ORDER BY observed_at DESC LIMIT 100`
    ).bind(merchantId).all();
    return respond({ unmatched: rows.results || [], note: "Credits with no matching order. Raw notification text is never stored." }, 200);
  }

  return respond({ error: "Unknown personal collection route" }, 404);
}
