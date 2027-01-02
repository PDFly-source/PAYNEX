import test from "node:test";
import assert from "node:assert/strict";
import {
  CHECKOUT_SUCCESS_CSS, CHECKOUT_SUCCESS_JS, CHECKOUT_FALLBACK_GUIDANCE,
  checkoutSuccessHtml, checkoutFallbackHtml
} from "../src/checkout-ui.js";
import { buildUpiOpenVariants } from "../src/providers/upi-intent.js";

test("success overlay: animated check, rings, confetti, honest label slots", () => {
  const html = checkoutSuccessHtml();
  assert.match(html, /id="pxSuccess"/);
  assert.match(html, /px-check/);
  assert.match(html, /px-ring/);
  assert.match(html, /id="pxConfetti"/);
  assert.match(html, /Payment successful/);
  assert.match(html, /Bank verified: No/);
  assert.match(CHECKOUT_SUCCESS_CSS, /px-draw/);
  assert.match(CHECKOUT_SUCCESS_CSS, /prefers-reduced-motion/);
});

test("success JS: chime with autoplay-safe queue, return detection, fallback wiring", () => {
  assert.match(CHECKOUT_SUCCESS_JS, /showPaynexSuccess/);
  assert.match(CHECKOUT_SUCCESS_JS, /AudioContext/);
  assert.match(CHECKOUT_SUCCESS_JS, /armPaynexUpiReturn/);
  assert.match(CHECKOUT_SUCCESS_JS, /visibilitychange/);
  assert.match(CHECKOUT_SUCCESS_JS, /showPaynexFallback/);
  assert.match(CHECKOUT_SUCCESS_JS, /navigator\.vibrate/);
});

test("fallback panel: variants + copy, honest cannot-override wording, escaped", () => {
  const variants = buildUpiOpenVariants({
    upiId: "kr69@ptyes", payeeName: "prasanta kr das", amountMinor: 100
  });
  const html = checkoutFallbackHtml({ upiId: "kr69@ptyes", amountText: "1.00", variants });
  assert.match(html, /Payment not completed yet/);
  assert.match(html, /Copy UPI ID/);
  assert.match(html, /Copy amount/);
  assert.match(html, /Without payee name/);
  assert.match(html, /Simplest request/);
  assert.doesNotMatch(html, /[?&](tr|tn)=/);
  assert.match(CHECKOUT_FALLBACK_GUIDANCE, /cannot override/);
  assert.match(CHECKOUT_FALLBACK_GUIDANCE, /self-payment/);
  assert.doesNotMatch(CHECKOUT_FALLBACK_GUIDANCE, /guarantee/i);
  const evil = checkoutFallbackHtml({
    upiId: 'x"><script>alert(1)</script>', amountText: "1.00", variants: []
  });
  assert.doesNotMatch(evil, /<script>alert/);
});
