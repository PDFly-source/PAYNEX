import test from "node:test";
import assert from "node:assert/strict";
import { buildUpiIntent } from "../src/providers/upi-intent.js";

test("builds an INR UPI intent with exact amount and transaction reference", () => {
  const intent = buildUpiIntent({
    upiId: "merchant@bank",
    payeeName: "PAYNEX Store & Services",
    amountMinor: 100,
    transactionId: "PNX_ORDER_123456"
  });
  const url = new URL(intent);
  assert.equal(url.protocol, "upi:");
  assert.equal(url.hostname, "pay");
  assert.equal(url.searchParams.get("pa"), "merchant@bank");
  assert.equal(url.searchParams.get("pn"), "PAYNEX Store & Services");
  assert.equal(url.searchParams.get("am"), "1.00");
  assert.equal(url.searchParams.get("cu"), "INR");
  assert.equal(url.searchParams.get("tr"), "PNX_ORDER_123456");
  assert.equal(url.searchParams.get("tn"), "PAYNEX PNX_ORDER_123456");
});

test("rejects malformed VPA, zero/fractional amounts, non-INR and invalid references", () => {
  const base = { upiId: "merchant@bank", payeeName: "Merchant", amountMinor: 100, transactionId: "PNX_ORDER_123456" };
  assert.throws(() => buildUpiIntent({ ...base, upiId: "not-a-vpa" }), /UPI ID/);
  assert.throws(() => buildUpiIntent({ ...base, amountMinor: 0 }), /integer number of paise/);
  assert.throws(() => buildUpiIntent({ ...base, amountMinor: 1.5 }), /integer number of paise/);
  assert.throws(() => buildUpiIntent({ ...base, currency: "USD" }), /INR only/);
  assert.throws(() => buildUpiIntent({ ...base, transactionId: "bad id" }), /transaction reference/);
});
