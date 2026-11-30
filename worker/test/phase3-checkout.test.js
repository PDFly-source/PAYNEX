import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createCheckoutSessionToken, chooseUniquePaiseOffset, buildCheckoutStatusPayload, TERMINAL_CHECKOUT_STATES } from "../src/checkout-session.js";
import { PAYMENT_ADAPTERS, getPaymentAdapter, validateAdapterPayment } from "../src/providers/registry.js";

const migration = await readFile(new URL("../migrations/0017_phase3_unified_checkout.sql", import.meta.url), "utf8");
const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
const checkout = await readFile(new URL("../../dashboard/checkout.html", import.meta.url), "utf8");

test("checkout session token is high-entropy hex and unique", () => {
  const first = createCheckoutSessionToken(webcrypto);
  const second = createCheckoutSessionToken(webcrypto);
  assert.match(first, /^[a-f0-9]{64}$/);
  assert.notEqual(first, second);
});

test("unique-paise allocator chooses an unused bounded offset and fails when full", () => {
  assert.equal(chooseUniquePaiseOffset({ occupiedOffsets: [1, 2], maxOffsetPaise: 4 }), 3);
  assert.equal(chooseUniquePaiseOffset({ occupiedOffsets: [1, 2, 3], maxOffsetPaise: 3 }), null);
  assert.throws(() => chooseUniquePaiseOffset({ maxOffsetPaise: 10 }), /1 to 9/);
});

test("checkout status payload exposes only payment and fulfilment state", () => {
  assert.deepEqual(buildCheckoutStatusPayload({
    id: "tx-1", status: "pending", amount_minor: 101, currency: "INR",
    verified_at: null, fulfillment_status: "pending", subscription_expires_at: null
  }), {
    transaction_id: "tx-1", status: "pending", amount_minor: 101, currency: "INR",
    verified_at: null, fulfillment_status: "pending", subscription_expires_at: null
  });
  assert.deepEqual(TERMINAL_CHECKOUT_STATES, ["verified", "failed", "expired", "refunded"]);
});

test("BYOK registry never treats stored merchant keys as a live adapter", () => {
  assert.equal(getPaymentAdapter("phonepe").checkout_enabled, false);
  assert.equal(getPaymentAdapter("razorpay").adapter_status, "contract_only");
  assert.equal(getPaymentAdapter("unknown"), null);
  assert.ok(PAYMENT_ADAPTERS.every((adapter) => adapter.checkout_enabled === false));
});

test("provider payment validation fails closed on unsigned, mismatched or non-authoritative evidence", () => {
  const expected = { merchant_reference: "order-1", amount_minor: 101, currency: "INR" };
  const good = { ...expected, provider_transaction_id: "bank-1", authoritative: true, signature_verified: true, status: "succeeded" };
  assert.equal(validateAdapterPayment({ expected, actual: good }), true);
  assert.throws(() => validateAdapterPayment({ expected, actual: { ...good, amount_minor: 100 } }), /amount mismatch/);
  assert.throws(() => validateAdapterPayment({ expected, actual: { ...good, signature_verified: false } }), /authenticated authoritative/);
  assert.throws(() => validateAdapterPayment({ expected, actual: { ...good, status: "pending" } }), /authenticated authoritative/);
});

test("Phase 3 migration stores sessions, provider credentials and bounded unique-paise reservations", () => {
  for (const table of ["checkout_sessions","merchant_provider_connections","merchant_checkout_preferences","merchant_unique_paise_slots"]) {
    assert.match(migration, new RegExp("CREATE TABLE IF NOT EXISTS " + table + "\\b"));
  }
  assert.match(migration, /unique_paise_offset_minor INTEGER NOT NULL DEFAULT 0/);
  assert.match(migration, /PRIMARY KEY\(merchant_id,base_amount_minor,offset_paise\)/);
  assert.match(migration, /status TEXT NOT NULL DEFAULT 'pending_review'/);
});

test("unified checkout session API only creates pending direct-UPI transactions and SSE is capability-token protected", () => {
  assert.ok(worker.includes('url.pathname === "/api/checkout-sessions"'));
  assert.ok(worker.includes("status,method,verification_source,provider_code,provider_order_id,base_amount_minor,unique_paise_offset_minor"));
  assert.ok(worker.includes("const paymentMethod = paytmEnabled ? \"paytm_pg\" : \"upi_intent\""));
  assert.ok(worker.includes("const verificationSource = paytmEnabled ? \"paytm_pg\" : \"unverified\""));
  assert.ok(worker.includes("VALUES (?,?,?,?,?,'pending',?,?,?,?,?,?)"));
  assert.ok(worker.includes('url.pathname.match(/^\\/api\\/checkout-sessions'));
  assert.ok(worker.includes('content-type":"text/event-stream'));
  assert.ok(worker.includes('secretMatches(await sha256(token),session.token_hash)'));
  assert.ok(worker.includes('TERMINAL_CHECKOUT_STATES.includes(row.status)'));
  assert.ok(checkout.includes('new EventSource(url)'));
  assert.ok(checkout.includes('api("/api/checkout-sessions"'));
});

test("unique-paise amount is bounded, disclosed and never treated as payment evidence", () => {
  assert.ok(worker.includes("chooseUniquePaiseOffset"));
  assert.ok(worker.includes("unique_paise_offset_minor:offset"));
  assert.ok(worker.includes("No unique-paise amount is currently available"));
  assert.ok(worker.includes('provider_order_id,base_amount_minor,unique_paise_offset_minor'));
  assert.ok(worker.includes("UPI intent is not payment confirmation"));
});

test("BYOK credential onboarding encrypts credentials and leaves every connection pending review", () => {
  assert.ok(worker.includes('url.pathname === "/api/v1/merchant/provider-connections"'));
  assert.ok(worker.includes("encryptSecret(credentialText,env.WEBHOOK_ENCRYPTION_KEY)"));
  assert.ok(worker.includes("'pending_review'"));
  assert.ok(worker.includes("Credentials are never returned"));
  assert.ok(worker.includes("checkout_enabled:false"));
});
