import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
if (!globalThis.crypto) Object.defineProperty(globalThis, "crypto", { value: webcrypto });
import {
  generatePaytmSignature,
  verifyPaytmSignature,
  initiatePaytmPayment,
  fetchPaytmPaymentStatus,
  verifyPaytmCallbackFields
} from "../src/providers/paytm.js";

const merchantKey = "1234567890123456";
const base = {
  mid: "TESTMID123",
  merchantKey,
  environment: "staging"
};

test("Paytm checksum round-trips and rejects altered payloads", async () => {
  const payload = JSON.stringify({ mid: base.mid, orderId: "PNX_TEST_1" });
  const signature = await generatePaytmSignature(payload, merchantKey, "YWJj");
  assert.equal(await verifyPaytmSignature(payload, merchantKey, signature), true);
  assert.equal(await verifyPaytmSignature(payload + "x", merchantKey, signature), false);
  assert.equal(await verifyPaytmSignature(payload, "6543210987654321", signature), false);
});

test("Paytm checksum requires a 16-byte merchant key", async () => {
  await assert.rejects(() => generatePaytmSignature("{}", "short"), /16 bytes/);
});

test("Paytm initiate signs exact body and returns txnToken only on signed success", async () => {
  const fetchImpl = async (url, options) => {
    const sent = JSON.parse(options.body);
    assert.equal(await verifyPaytmSignature(JSON.stringify(sent.body), merchantKey, sent.head.signature), true);
    assert.match(String(url), /securestage\.paytmpayments\.com\/theia\/api\/v1\/initiateTransaction/);
    const responseBody = { resultInfo: { resultStatus: "S", resultMsg: "Success" }, txnToken: "sandbox-token" };
    const signature = await generatePaytmSignature(JSON.stringify(responseBody), merchantKey, "YWJj");
    return new Response(JSON.stringify({ body: responseBody, head: { signature } }), { status: 200 });
  };
  const result = await initiatePaytmPayment({
    ...base, orderId: "PNX_TEST_1", amountMinor: 100, customerId: "cust_1",
    callbackUrl: "https://paynex.example/api/providers/paytm/callback", fetchImpl
  });
  assert.equal(result.txnToken, "sandbox-token");
  assert.equal(result.amount, "1.00");
});

test("Paytm production requires the exact merchant website name configured in the dashboard", async () => {
  await assert.rejects(() => initiatePaytmPayment({
    ...base, environment: "production", orderId: "PNX_PROD_TEST", amountMinor: 100,
    callbackUrl: "https://paynex.example/api/providers/paytm/callback",
    fetchImpl: async () => { throw new Error("must not call Paytm without website name"); }
  }), /PAYTM_WEBSITE_NAME/);
});

test("Paytm status accepts only signed, matching order/MID/amount", async () => {
  const fetchImpl = async (_url, options) => {
    const sent = JSON.parse(options.body);
    assert.equal(sent.body.orderId, "PNX_TEST_2");
    const responseBody = {
      mid: base.mid, orderId: "PNX_TEST_2", txnAmount: "1.00", txnId: "BANK_TXN_1",
      resultInfo: { resultStatus: "TXN_SUCCESS" }
    };
    const signature = await generatePaytmSignature(JSON.stringify(responseBody), merchantKey, "YWJj");
    return new Response(JSON.stringify({ body: responseBody, head: { signature } }), { status: 200 });
  };
  const result = await fetchPaytmPaymentStatus({
    ...base, orderId: "PNX_TEST_2", expectedAmountMinor: 100, fetchImpl
  });
  assert.equal(result.status, "succeeded");
  assert.equal(result.providerTransactionId, "BANK_TXN_1");
  await assert.rejects(() => fetchPaytmPaymentStatus({
    ...base, orderId: "PNX_TEST_2", expectedAmountMinor: 200, fetchImpl
  }), /amount mismatch/);
});

test("Paytm callback checksum requires the exact signed fields", async () => {
  const canonical = "1.00|PNX_TEST_3|TXN_SUCCESS";
  const CHECKSUMHASH = await generatePaytmSignature(canonical, merchantKey, "YWJj");
  assert.equal(await verifyPaytmCallbackFields({
    ORDERID: "PNX_TEST_3", STATUS: "TXN_SUCCESS", TXNAMOUNT: "1.00", CHECKSUMHASH
  }, merchantKey), false); // canonical includes TXNAMOUNT too; no partial field matching
  const fullCanonical = "PNX_TEST_3|TXN_SUCCESS|1.00";
  const fullSignature = await generatePaytmSignature(fullCanonical, merchantKey, "YWJj");
  assert.equal(await verifyPaytmCallbackFields({
    ORDERID: "PNX_TEST_3", STATUS: "TXN_SUCCESS", TXNAMOUNT: "1.00", CHECKSUMHASH: fullSignature
  }, merchantKey), true);
});
