import test from "node:test";
import assert from "node:assert/strict";
import { matchesIdempotentPaymentRequest } from "../src/idempotency.js";

const original = {
  payment_link_id: "link-123",
  amount_minor: 100,
  currency: "INR"
};

test("allows retry for the exact same payment request", () => {
  assert.equal(matchesIdempotentPaymentRequest(original, {
    payment_link_id: "link-123",
    amount_minor: 100,
    currency: "INR"
  }), true);
});

test("rejects reusing a key for another payment link", () => {
  assert.equal(matchesIdempotentPaymentRequest(original, {
    payment_link_id: "link-456",
    amount_minor: 100,
    currency: "INR"
  }), false);
});

test("rejects reusing a key for a different amount or currency", () => {
  assert.equal(matchesIdempotentPaymentRequest(original, {
    payment_link_id: "link-123",
    amount_minor: 101,
    currency: "INR"
  }), false);
  assert.equal(matchesIdempotentPaymentRequest(original, {
    payment_link_id: "link-123",
    amount_minor: 100,
    currency: "USD"
  }), false);
});

test("fails closed for missing or incomplete transaction records", () => {
  assert.equal(matchesIdempotentPaymentRequest(null, original), false);
  assert.equal(matchesIdempotentPaymentRequest(original, null), false);
  assert.equal(matchesIdempotentPaymentRequest({}, original), false);
});
