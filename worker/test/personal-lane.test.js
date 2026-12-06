import test from "node:test";
import assert from "node:assert/strict";
import {
  allocateOffset,
  checkCaps,
  observationFitsOrder,
  matchObservation,
  handlePersonalLaneRequest,
  MAX_OFFSET_PAISE
} from "../src/personal-lane.js";

const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

test("personal lane ignores unrelated routes", async () => {
  const request = new Request("https://paynex.example/api/v1/merchant/upi");
  const result = await handlePersonalLaneRequest(request, {}, "*", async () => "merchant-1", json);
  assert.equal(result, null);
});

test("personal lane requires an authenticated owner", async () => {
  const request = new Request("https://paynex.example/api/v1/personal/profile");
  const result = await handlePersonalLaneRequest(request, {}, "*", async () => null, json);
  assert.equal(result.status, 401);
});

test("personal lane returns 404 for an unknown personal route", async () => {
  const request = new Request("https://paynex.example/api/v1/personal/does-not-exist");
  const result = await handlePersonalLaneRequest(request, {}, "*", async () => "merchant-1", json);
  assert.equal(result.status, 404);
});

test("offset allocation picks the lowest free paise slot", () => {
  assert.equal(allocateOffset(10000, []), 1);
  assert.equal(allocateOffset(10000, [1, 2]), 3);
  assert.equal(allocateOffset(10000, [1, 3]), 2);
  assert.equal(allocateOffset(10000, [1, 2, 3, 4, 5, 6, 7, 8]), 9);
});

test("offset allocation returns null when every slot is occupied", () => {
  const all = Array.from({ length: MAX_OFFSET_PAISE }, (_, index) => index + 1);
  assert.equal(allocateOffset(10000, all), null);
});

test("offset allocation rejects an invalid base amount", () => {
  assert.throws(() => allocateOffset(0, []), /positive integer/);
  assert.throws(() => allocateOffset(-5, []), /positive integer/);
});

test("caps allow an order inside every limit", () => {
  const profile = { daily_cap_minor: 200000, monthly_cap_minor: 2000000, max_order_minor: 200000, max_open_orders: 5 };
  assert.deepEqual(
    checkCaps({ amountMinor: 50000, dailyReceivedMinor: 0, monthlyReceivedMinor: 0, openOrders: 0, profile }),
    { ok: true, reason: null }
  );
});

test("caps block an order above the per-order limit", () => {
  const profile = { daily_cap_minor: 200000, monthly_cap_minor: 2000000, max_order_minor: 20000, max_open_orders: 5 };
  const result = checkCaps({ amountMinor: 20001, dailyReceivedMinor: 0, monthlyReceivedMinor: 0, openOrders: 0, profile });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "amount_above_per_order_cap");
});

test("caps block a daily spike even when the single order is small", () => {
  const profile = { daily_cap_minor: 100000, monthly_cap_minor: 2000000, max_order_minor: 50000, max_open_orders: 5 };
  const result = checkCaps({ amountMinor: 40000, dailyReceivedMinor: 70000, monthlyReceivedMinor: 70000, openOrders: 1, profile });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "daily_cap_reached");
});

test("caps block a monthly limit breach", () => {
  const profile = { daily_cap_minor: 100000, monthly_cap_minor: 150000, max_order_minor: 50000, max_open_orders: 5 };
  const result = checkCaps({ amountMinor: 50000, dailyReceivedMinor: 0, monthlyReceivedMinor: 120000, openOrders: 0, profile });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "monthly_cap_reached");
});

test("caps block too many open orders", () => {
  const profile = { daily_cap_minor: 100000, monthly_cap_minor: 2000000, max_order_minor: 50000, max_open_orders: 2 };
  const result = checkCaps({ amountMinor: 1000, dailyReceivedMinor: 0, monthlyReceivedMinor: 0, openOrders: 2, profile });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "too_many_open_orders");
});

const order = {
  id: "order-1",
  payable_amount_minor: 10001,
  created_at: "2026-12-06 16:00:00",
  expires_at: "2026-12-06 16:30:00"
};

const observation = (overrides = {}) => ({
  id: "obs-1",
  amount_minor: 10001,
  currency: "INR",
  direction: "credit",
  observed_at: "2026-12-06T16:05:00Z",
  ...overrides
});

test("a credit observation with the exact payable amount matches the order", () => {
  assert.equal(observationFitsOrder(observation(), order), true);
  assert.deepEqual(matchObservation(observation(), [order]), { status: "matched", orderId: "order-1" });
});

test("a debit observation never matches", () => {
  assert.equal(observationFitsOrder(observation({ direction: "debit" }), order), false);
  assert.equal(matchObservation(observation({ direction: "debit" }), [order]).status, "none");
});

test("an unknown-direction observation never matches", () => {
  assert.equal(observationFitsOrder(observation({ direction: "unknown" }), order), false);
});

test("the base amount without the paise offset does not match", () => {
  assert.equal(observationFitsOrder(observation({ amount_minor: 10000 }), order), false);
});

test("a credit outside the order window does not match", () => {
  assert.equal(observationFitsOrder(observation({ observed_at: "2026-12-06T18:00:00Z" }), order), false);
  assert.equal(observationFitsOrder(observation({ observed_at: "2026-12-06T15:00:00Z" }), order), false);
});

test("a credit within the grace window after expiry still matches", () => {
  assert.equal(observationFitsOrder(observation({ observed_at: "2026-12-06T16:55:00Z" }), order), true);
});

test("two plausible orders are reported as ambiguous instead of guessed", () => {
  const twin = { ...order, id: "order-2" };
  const result = matchObservation(observation(), [order, twin]);
  assert.equal(result.status, "ambiguous");
  assert.equal(result.orderId, null);
  assert.deepEqual(result.candidateIds, ["order-1", "order-2"]);
});

test("non-INR observations never match", () => {
  assert.equal(observationFitsOrder(observation({ currency: "USD" }), order), false);
});

test("a missing amount never matches", () => {
  assert.equal(observationFitsOrder(observation({ amount_minor: null }), order), false);
});
