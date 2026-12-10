import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_SWEEP_INTERVAL_HOURS,
  handlePersonalSweepRequest,
  planSweepReminders,
  reminderDedupeKey,
  runPersonalSweep,
  summariseSweep,
  sweepDay,
  sweepIntervalHours,
  sweepIsDue,
  sweepMerchant
} from "../src/personal-sweep.js";

const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const NOW = Date.UTC(2026, 11, 10, 6, 30, 0);

test("sweep ignores unrelated routes", async () => {
  const request = new Request("https://paynex.example/api/v1/personal/profile");
  const result = await handlePersonalSweepRequest(request, {}, "*", async () => "merchant-1", json);
  assert.equal(result, null);
});

test("sweep requires an authenticated owner", async () => {
  const request = new Request("https://paynex.example/api/v1/personal/sweep");
  const result = await handlePersonalSweepRequest(request, {}, "*", async () => null, json);
  assert.equal(result.status, 401);
});

test("sweep returns 404 for an unknown sweep route", async () => {
  const request = new Request("https://paynex.example/api/v1/personal/sweep/nope");
  const result = await handlePersonalSweepRequest(request, {}, "*", async () => "merchant-1", json);
  assert.equal(result.status, 404);
});

test("sweep day is the UTC calendar day", () => {
  assert.equal(sweepDay(NOW), "2026-12-10");
  assert.equal(sweepDay(Date.UTC(2026, 11, 10, 23, 59, 59)), "2026-12-10");
  assert.equal(sweepDay(Date.UTC(2026, 11, 11, 0, 0, 1)), "2026-12-11");
});

test("reminder dedupe key is stable within a day and differs across days", () => {
  const a = reminderDedupeKey("m1", "pending_orders", NOW);
  const b = reminderDedupeKey("m1", "pending_orders", NOW + 3600 * 1000);
  const c = reminderDedupeKey("m1", "pending_orders", NOW + 24 * 3600 * 1000);
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.equal(a, "m1:pending_orders:2026-12-10");
});

test("reminder dedupe key separates merchants and kinds", () => {
  assert.notEqual(
    reminderDedupeKey("m1", "pending_orders", NOW),
    reminderDedupeKey("m2", "pending_orders", NOW)
  );
  assert.notEqual(
    reminderDedupeKey("m1", "pending_orders", NOW),
    reminderDedupeKey("m1", "unmatched_credits", NOW)
  );
});

test("sweep interval is clamped to the supported range", () => {
  assert.equal(sweepIntervalHours({ sweep_interval_hours: 24 }), 24);
  assert.equal(sweepIntervalHours({ sweep_interval_hours: 0 }), 1);
  assert.equal(sweepIntervalHours({ sweep_interval_hours: 500 }), 168);
  assert.equal(sweepIntervalHours({}), DEFAULT_SWEEP_INTERVAL_HOURS);
  assert.equal(sweepIntervalHours(null), DEFAULT_SWEEP_INTERVAL_HOURS);
});

test("a disabled lane is never due", () => {
  assert.equal(sweepIsDue({ enabled: 0, last_sweep_at: null }, NOW), false);
  assert.equal(sweepIsDue(null, NOW), false);
});

test("a lane with no previous sweep is due immediately", () => {
  assert.equal(sweepIsDue({ enabled: 1, last_sweep_at: null, sweep_interval_hours: 24 }, NOW), true);
});

test("sweep due follows the configured interval", () => {
  const justRan = new Date(NOW - 60 * 1000).toISOString();
  const hoursAgo23 = new Date(NOW - 23 * 3600 * 1000).toISOString();
  const hoursAgo25 = new Date(NOW - 25 * 3600 * 1000).toISOString();
  assert.equal(sweepIsDue({ enabled: 1, last_sweep_at: justRan, sweep_interval_hours: 24 }, NOW), false);
  assert.equal(sweepIsDue({ enabled: 1, last_sweep_at: hoursAgo23, sweep_interval_hours: 24 }, NOW), false);
  assert.equal(sweepIsDue({ enabled: 1, last_sweep_at: hoursAgo25, sweep_interval_hours: 24 }, NOW), true);
});

test("sweep accepts the D1 datetime format without a zone suffix", () => {
  const stored = "2026-12-08 06:30:00";
  assert.equal(sweepIsDue({ enabled: 1, last_sweep_at: stored, sweep_interval_hours: 24 }, NOW), true);
});

test("reminder planning raises one reminder per non-empty kind", () => {
  assert.deepEqual(planSweepReminders({ pendingOrders: 0, unmatchedCredits: 0 }), { kinds: [], needsReminder: false });
  assert.deepEqual(planSweepReminders({ pendingOrders: 2, unmatchedCredits: 0 }).kinds, ["pending_orders"]);
  assert.deepEqual(planSweepReminders({ pendingOrders: 0, unmatchedCredits: 1 }).kinds, ["unmatched_credits"]);
  assert.deepEqual(
    planSweepReminders({ pendingOrders: 3, unmatchedCredits: 2 }).kinds,
    ["pending_orders", "unmatched_credits"]
  );
});

test("sweep summary never reports a bank verification", () => {
  const summary = summariseSweep({ id: "run-1", expired_orders: 2, matched: 1, pending_orders: 4, unmatched_credits: 1 });
  assert.equal(summary.bank_verified, false);
  assert.equal(summary.run_id, "run-1");
  assert.equal(summary.expired_orders, 2);
  assert.equal(summary.status, "completed");
});

test("a failed sweep records the failure and leaves the lane due for a retry", async () => {
  const statements = [];
  const env = {
    DB: {
      prepare(sql) {
        return {
          bind(...args) {
            statements.push({ sql, args });
            return {
              async run() {
                if (sql.includes("UPDATE personal_collection_orders")) throw new Error("D1 write failed");
                return { meta: { changes: 0 } };
              },
              async first() { return null; },
              async all() { return { results: [] }; }
            };
          }
        };
      }
    }
  };
  const result = await sweepMerchant(env, "merchant-1", { nowMs: NOW, trigger: "schedule" });
  assert.equal(result.status, "failed");
  assert.equal(result.bank_verified, false);
  assert.match(result.error, /D1 write failed/);
  const markedFailed = statements.find((entry) => entry.sql.includes("status='failed'"));
  assert.ok(markedFailed, "the run row must be marked failed");
  const touchedSweepTimestamp = statements.find((entry) => entry.sql.includes("last_sweep_at=datetime('now')"));
  assert.equal(touchedSweepTimestamp, undefined, "a failed sweep must not claim the lane was swept");
});

test("the scheduled runner applies a failed-lane backoff and stable ordering", async () => {
  let dueQuery = "";
  const env = {
    DB: {
      prepare(sql) {
        if (sql.includes("SELECT p.merchant_id FROM personal_collection_profiles")) dueQuery = sql;
        return {
          bind(...args) {
            return {
              async run() { return { meta: { changes: 0 } }; },
              async first() { return { n: 0 }; },
              async all() {
                if (sql.includes("personal_collection_profiles")) {
                  return { results: [{ merchant_id: "m1" }, { merchant_id: "m2" }] };
                }
                return { results: [] };
              }
            };
          }
        };
      }
    }
  };
  const result = await runPersonalSweep(env, { nowMs: NOW, trigger: "schedule" });
  assert.equal(result.ran, 2);
  assert.equal(result.bank_verified, false);
  assert.equal(result.completed + result.failed, 2);
  assert.match(dueQuery, /NOT EXISTS\s*\(\s*SELECT 1 FROM personal_sweep_runs/i);
  assert.match(dueQuery, /r\.status='failed'/);
  assert.match(dueQuery, /datetime\('now', '-15 minutes'\)/);
  assert.match(dueQuery, /ORDER BY p\.last_sweep_at IS NOT NULL, p\.last_sweep_at ASC, p\.merchant_id ASC/);
});
