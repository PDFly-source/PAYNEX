import test from "node:test";
import assert from "node:assert/strict";
import { buildUpiIntent, buildSimpleUpiIntent, simplifyUpiIntent } from "../src/providers/upi-intent.js";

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

test("open-UPI-app intent defaults to no-name pa/am/cu only, QR intent keeps tr/tn", () => {
  const simple = buildSimpleUpiIntent({
    upiId: "kr69@ptyes", payeeName: "prasanta kr das", amountMinor: 100
  });
  const url = new URL(simple);
  assert.equal(url.searchParams.get("pa"), "kr69@ptyes");
  assert.equal(url.searchParams.get("pn"), null); // pn is a risk trigger; default drops it
  assert.equal(url.searchParams.get("am"), "1.00");
  assert.equal(url.searchParams.get("cu"), "INR");
  assert.equal(url.searchParams.get("tr"), null);
  assert.equal(url.searchParams.get("tn"), null);
  assert.deepEqual([...url.searchParams.keys()], ["pa", "am", "cu"]);

  const full = buildUpiIntent({
    upiId: "kr69@ptyes", payeeName: "prasanta kr das", amountMinor: 100,
    transactionId: "PNX263C09F6CD664285A1"
  });
  assert.match(full, /tr=PNX263C09F6CD664285A1/);
  assert.match(full, /tn=/);
  assert.equal(simplifyUpiIntent(full), simple);
  assert.equal(simplifyUpiIntent(full, "universal"),
    "upi://pay?pa=kr69@ptyes&pn=prasanta%20kr%20das&am=1.00&cu=INR");
  assert.equal(simplifyUpiIntent("https://example.test/pay"), null);
  assert.equal(simplifyUpiIntent("upi://pay?pa=kr69@ptyes"), null);
});

import {
  buildUpiOpenVariant, buildUpiOpenVariants, upiOpenVariantsFromIntent
} from "../src/providers/upi-intent.js";

test("open variants ladder: no_name first, universal, minimal; never tr/tn; pa verbatim @", () => {
  const variants = buildUpiOpenVariants({
    upiId: "kr69@ptyes", payeeName: "prasanta kr das", amountMinor: 100
  });
  assert.deepEqual(variants.map((v) => v.id), ["no_name", "universal", "minimal"]);
  assert.equal(variants[0].label, "Without payee name");
  assert.match(variants[0].hint, /May be blocked/);
  assert.equal(variants[1].label, "With payee name");
  assert.equal(variants[0].intent, "upi://pay?pa=kr69@ptyes&am=1.00&cu=INR");
  assert.equal(variants[1].intent,
    "upi://pay?pa=kr69@ptyes&pn=prasanta%20kr%20das&am=1.00&cu=INR");
  assert.equal(variants[2].intent, "upi://pay?pa=kr69@ptyes&am=1.00");
  for (const v of variants) {
    assert.doesNotMatch(v.intent, /[?&](tr|tn)=/);
    assert.doesNotMatch(v.intent, /\+/); // space is %20, never literal +
    const url = new URL(v.intent);
    assert.equal(url.searchParams.get("pa"), "kr69@ptyes");
    assert.equal(url.searchParams.get("am"), "1.00");
  }
  // Amount always 2-decimal, including paise-offset amounts.
  assert.match(buildUpiOpenVariant({
    upiId: "kr69@ptyes", payeeName: "prasanta kr das", amountMinor: 109, variant: "minimal"
  }), /am=1\.09$/);
  assert.throws(() => buildUpiOpenVariant({
    upiId: "kr69@ptyes", payeeName: "x", amountMinor: 100, variant: "full"
  }), /Unknown UPI open variant/);
});

test("variants derived from a full QR intent strip tr/tn and normalise encoding", () => {
  const full = buildUpiIntent({
    upiId: "kr69@ptyes", payeeName: "prasanta kr das", amountMinor: 500,
    transactionId: "PNX209E759056E04B27A7"
  });
  const variants = upiOpenVariantsFromIntent(full);
  assert.deepEqual(variants.map((v) => v.id), ["no_name", "universal", "minimal"]);
  assert.equal(variants[0].intent, "upi://pay?pa=kr69@ptyes&am=5.00&cu=INR");
  assert.equal(variants[1].intent,
    "upi://pay?pa=kr69@ptyes&pn=prasanta%20kr%20das&am=5.00&cu=INR");
  assert.equal(simplifyUpiIntent(full, "no_name"),
    "upi://pay?pa=kr69@ptyes&am=5.00&cu=INR");
  assert.equal(simplifyUpiIntent(full, "minimal"),
    "upi://pay?pa=kr69@ptyes&am=5.00");
  assert.equal(simplifyUpiIntent(full, "bogus"), null);
  assert.equal(upiOpenVariantsFromIntent("https://example.test"), null);
  // QR intent itself keeps tr/tn and %20 (device-proven scan path).
  assert.match(full, /pn=prasanta%20kr%20das/);
  assert.match(full, /tr=PNX209E759056E04B27A7/);
});

import { mobileFromUpiId } from "../src/providers/upi-intent.js";

test("pa is verbatim @ (never %40) in QR + intent, pn %20; legacy %40 input normalises", () => {
  const full = buildUpiIntent({
    upiId: "kr69@ptyes", payeeName: "prasanta kr das", amountMinor: 100,
    transactionId: "PNX12345678"
  });
  assert.equal(full,
    "upi://pay?pa=kr69@ptyes&pn=prasanta%20kr%20das&am=1.00&cu=INR&tr=PNX12345678&tn=PAYNEX%20PNX12345678");
  assert.doesNotMatch(full, /%40/);
  for (const v of buildUpiOpenVariants({
    upiId: "kr69@ptyes", payeeName: "prasanta kr das", amountMinor: 100
  })) {
    assert.match(v.intent, /^upi:\/\/pay\?pa=kr69@ptyes(&|$)/);
    assert.doesNotMatch(v.intent, /%40/);
  }
  // Orders minted before this change carry %40; simplifying must
  // still work and emit verbatim @.
  assert.equal(
    simplifyUpiIntent("upi://pay?pa=kr69%40ptyes&pn=prasanta%20kr%20das&am=1.00&cu=INR&tr=PNX12345678", "universal"),
    "upi://pay?pa=kr69@ptyes&pn=prasanta%20kr%20das&am=1.00&cu=INR");
  assert.equal(mobileFromUpiId("9876543210@paytm"), "9876543210");
  assert.equal(mobileFromUpiId("kr69@ptyes"), null);
  assert.equal(mobileFromUpiId("1234567890@paytm"), null);
});
