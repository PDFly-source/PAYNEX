// Scheduled sweep for the personal collection lane.
//
// The sweep is bookkeeping and hygiene only:
//   - expire pending orders whose TTL has passed
//   - re-run observation matching through the existing matcher
//   - record what it saw in personal_sweep_runs
//   - raise one reminder per merchant per kind per UTC day
//
// It never moves money, never transitions an order to confirmed, and never
// touches bank_verified. Reminders are owner-facing rows, not transfers.

import { matchPendingObservations } from "./personal-lane.js";

export const SWEEP_TRIGGERS = ["schedule", "manual"];
export const SWEEP_REMINDER_KINDS = ["pending_orders", "unmatched_credits"];
export const DEFAULT_SWEEP_INTERVAL_HOURS = 24;
export const MAX_SWEEP_MERCHANTS_PER_RUN = 25;

function toMs(value) {
  if (!value) return NaN;
  const normalised = String(value).trim().replace(" ", "T");
  const withZone = /[zZ]|[+-]\d\d:?\d\d$/.test(normalised) ? normalised : normalised + "Z";
  return new Date(withZone).getTime();
}

export function sweepDay(nowMs) {
  const value = Number(nowMs);
  return new Date(Number.isFinite(value) ? value : Date.now()).toISOString().slice(0, 10);
}

export function reminderDedupeKey(merchantId, kind, nowMs) {
  return String(merchantId) + ":" + String(kind) + ":" + sweepDay(nowMs);
}

export function sweepIntervalHours(profile) {
  if (!profile) return DEFAULT_SWEEP_INTERVAL_HOURS;
  const raw = Number(profile.sweep_interval_hours);
  if (!Number.isFinite(raw)) return DEFAULT_SWEEP_INTERVAL_HOURS;
  return Math.max(1, Math.min(168, raw));
}

export function sweepIsDue(profile, nowMs = Date.now()) {
  if (!profile || !Number(profile.enabled)) return false;
  const last = toMs(profile.last_sweep_at);
  if (!Number.isFinite(last)) return true;
  return Number(nowMs) - last >= sweepIntervalHours(profile) * 3600 * 1000;
}

export function planSweepReminders({ pendingOrders = 0, unmatchedCredits = 0 } = {}) {
  const kinds = [];
  if (Number(pendingOrders) > 0) kinds.push("pending_orders");
  if (Number(unmatchedCredits) > 0) kinds.push("unmatched_credits");
  return { kinds, needsReminder: kinds.length > 0 };
}

export function summariseSweep(run = {}) {
  return {
    run_id: run.id || null,
    status: run.status || "completed",
    trigger: run.trigger || "schedule",
    expired_orders: Number(run.expired_orders || 0),
    matched: Number(run.matched || 0),
    ambiguous: Number(run.ambiguous || 0),
    pending_orders: Number(run.pending_orders || 0),
    unmatched_credits: Number(run.unmatched_credits || 0),
    reminders_created: Number(run.reminders_created || 0),
    bank_verified: false
  };
}

export async function sweepMerchant(env, merchantId, { nowMs = Date.now(), trigger = "schedule" } = {}) {
  const runId = crypto.randomUUID();
  const safeTrigger = SWEEP_TRIGGERS.includes(trigger) ? trigger : "schedule";
  await env.DB.prepare(
    "INSERT INTO personal_sweep_runs (id,merchant_id,trigger,status) VALUES (?,?,?,'running')"
  ).bind(runId, merchantId, safeTrigger).run();

  try {
    const expired = await env.DB.prepare(
      "UPDATE personal_collection_orders SET status='expired' WHERE merchant_id=? AND status='pending' AND datetime(expires_at)<=datetime('now')"
    ).bind(merchantId).run();
    const expiredOrders = Number(expired.meta && expired.meta.changes ? expired.meta.changes : 0);

    const matchResult = await matchPendingObservations(env, merchantId);
    const matched = Number(matchResult && matchResult.matched ? matchResult.matched : 0);
    const ambiguous = Number(matchResult && matchResult.ambiguous ? matchResult.ambiguous : 0);

    const pendingRow = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM personal_collection_orders WHERE merchant_id=? AND status='pending'"
    ).bind(merchantId).first();
    const unmatchedRow = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM localproof_observations WHERE merchant_id=? AND match_state='unmatched' AND direction='credit'"
    ).bind(merchantId).first();
    const pendingOrders = Number(pendingRow && pendingRow.n ? pendingRow.n : 0);
    const unmatchedCredits = Number(unmatchedRow && unmatchedRow.n ? unmatchedRow.n : 0);

    const plan = planSweepReminders({ pendingOrders, unmatchedCredits });
    let remindersCreated = 0;
    for (const kind of plan.kinds) {
      const result = await env.DB.prepare(
        `INSERT OR IGNORE INTO personal_sweep_reminders
           (id,merchant_id,sweep_run_id,kind,dedupe_key,summary_json)
         VALUES (?,?,?,?,?,?)`
      ).bind(
        crypto.randomUUID(),
        merchantId,
        runId,
        kind,
        reminderDedupeKey(merchantId, kind, nowMs),
        JSON.stringify({ pending_orders: pendingOrders, unmatched_credits: unmatchedCredits, day: sweepDay(nowMs) })
      ).run();
      remindersCreated += Number(result.meta && result.meta.changes ? result.meta.changes : 0);
    }

    await env.DB.prepare(
      `UPDATE personal_sweep_runs
          SET status='completed', finished_at=datetime('now'), expired_orders=?, matched=?, ambiguous=?,
              pending_orders=?, unmatched_credits=?, reminders_created=?
        WHERE id=? AND merchant_id=?`
    ).bind(expiredOrders, matched, ambiguous, pendingOrders, unmatchedCredits, remindersCreated, runId, merchantId).run();

    await env.DB.prepare(
      "UPDATE personal_collection_profiles SET last_sweep_at=datetime('now'), updated_at=datetime('now') WHERE merchant_id=?"
    ).bind(merchantId).run();

    await env.DB.prepare(
      `INSERT INTO audit_logs (id,merchant_id,actor,action,resource_type,resource_id,metadata_json)
       VALUES (?,?,'system','personal_collection.sweep_completed','personal_sweep_run',?,?)`
    ).bind(crypto.randomUUID(), merchantId, runId, JSON.stringify({
      trigger: safeTrigger, expired_orders: expiredOrders, matched, ambiguous,
      pending_orders: pendingOrders, unmatched_credits: unmatchedCredits, reminders_created: remindersCreated
    })).run();

    return summariseSweep({
      id: runId, status: "completed", trigger: safeTrigger, expired_orders: expiredOrders,
      matched, ambiguous, pending_orders: pendingOrders, unmatched_credits: unmatchedCredits,
      reminders_created: remindersCreated
    });
  } catch (error) {
    const message = String((error && error.message) || error).slice(0, 300);
    await env.DB.prepare(
      "UPDATE personal_sweep_runs SET status='failed', finished_at=datetime('now'), error=? WHERE id=? AND merchant_id=?"
    ).bind(message, runId, merchantId).run();
    // last_sweep_at is intentionally left untouched so the next schedule retries.
    return { run_id: runId, status: "failed", trigger: safeTrigger, error: message, bank_verified: false };
  }
}

export async function runPersonalSweep(env, { nowMs = Date.now(), trigger = "schedule" } = {}) {
  const due = await env.DB.prepare(
    `SELECT p.merchant_id FROM personal_collection_profiles p
      WHERE p.enabled=1
        AND (p.last_sweep_at IS NULL
             OR datetime(p.last_sweep_at, '+' || p.sweep_interval_hours || ' hours') <= datetime('now'))
        -- Failed lanes remain due, but receive a short retry backoff so a
        -- repeatedly failing first page cannot starve other due merchants.
        AND NOT EXISTS (
          SELECT 1 FROM personal_sweep_runs r
           WHERE r.merchant_id=p.merchant_id
             AND r.status='failed'
             AND r.started_at >= datetime('now', '-15 minutes')
        )
      ORDER BY p.last_sweep_at IS NOT NULL, p.last_sweep_at ASC, p.merchant_id ASC
      LIMIT ?`
  ).bind(MAX_SWEEP_MERCHANTS_PER_RUN).all();
  const merchants = (due && due.results) || [];
  const results = [];
  for (const row of merchants) {
    results.push(await sweepMerchant(env, row.merchant_id, { nowMs, trigger }));
  }
  return {
    ran: results.length,
    completed: results.filter((r) => r.status === "completed").length,
    failed: results.filter((r) => r.status === "failed").length,
    bank_verified: false
  };
}

export async function handlePersonalSweepRequest(request, env, origin, authenticate, json) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (!path.startsWith("/api/v1/personal/sweep")) return null;
  const respond = (data, status = 200) => json(data, status, origin);

  const merchantId = await authenticate(request, env);
  if (!merchantId) return respond({ error: "Unauthorised" }, 401);

  if (path === "/api/v1/personal/sweep" && request.method === "GET") {
    const profile = await env.DB.prepare(
      "SELECT enabled,sweep_interval_hours,last_sweep_at FROM personal_collection_profiles WHERE merchant_id=?"
    ).bind(merchantId).first();
    const runs = await env.DB.prepare(
      `SELECT id,trigger,status,started_at,finished_at,expired_orders,matched,ambiguous,
              pending_orders,unmatched_credits,reminders_created,error
         FROM personal_sweep_runs WHERE merchant_id=? ORDER BY started_at DESC LIMIT 10`
    ).bind(merchantId).all();
    const reminders = await env.DB.prepare(
      `SELECT id,kind,summary_json,created_at,acknowledged_at,acknowledged_note
         FROM personal_sweep_reminders WHERE merchant_id=? AND acknowledged_at IS NULL
        ORDER BY created_at DESC LIMIT 20`
    ).bind(merchantId).all();
    return respond({
      configured: Boolean(profile),
      enabled: Boolean(profile && profile.enabled),
      interval_hours: sweepIntervalHours(profile || {}),
      last_sweep_at: profile ? profile.last_sweep_at : null,
      due: sweepIsDue(profile, Date.now()),
      runs: runs.results || [],
      reminders: (reminders.results || []).map((row) => ({
        id: row.id,
        kind: row.kind,
        summary: JSON.parse(row.summary_json || "{}"),
        created_at: row.created_at,
        acknowledged_at: row.acknowledged_at
      })),
      bank_verified: false,
      note: "A sweep expires stale pending orders and raises reminders. It never moves money and never confirms a payment."
    }, 200);
  }

  if (path === "/api/v1/personal/sweep/run" && request.method === "POST") {
    let body = {};
    try { body = await request.json(); } catch { body = {}; }
    const trigger = SWEEP_TRIGGERS.includes(body.trigger) ? body.trigger : "manual";
    const summary = await sweepMerchant(env, merchantId, { nowMs: Date.now(), trigger });
    return respond(summary, summary.status === "failed" ? 500 : 200);
  }

  const ack = path.match(/^\/api\/v1\/personal\/sweep\/reminders\/([A-Za-z0-9-]{8,64})\/acknowledge$/);
  if (ack && request.method === "POST") {
    let body = {};
    try { body = await request.json(); } catch { body = {}; }
    const note = typeof body.note === "string" ? body.note.slice(0, 200) : null;
    const result = await env.DB.prepare(
      "UPDATE personal_sweep_reminders SET acknowledged_at=datetime('now'), acknowledged_note=? WHERE id=? AND merchant_id=? AND acknowledged_at IS NULL"
    ).bind(note, ack[1], merchantId).run();
    const changed = Number(result.meta && result.meta.changes ? result.meta.changes : 0);
    return respond({ acknowledged: changed === 1, reminder_id: ack[1] }, changed === 1 ? 200 : 404);
  }

  return respond({ error: "Unknown sweep route" }, 404);
}
