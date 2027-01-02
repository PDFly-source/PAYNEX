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

test("success: no violet anywhere, five rings, shine, sparkles", () => {
  const all = CHECKOUT_SUCCESS_CSS + CHECKOUT_SUCCESS_JS + checkoutSuccessHtml();
  assert.doesNotMatch(all, /8B5CF6|139,92,246|violet/i);
  assert.match(checkoutSuccessHtml(), /px-ring r4/);
  assert.match(checkoutSuccessHtml(), /px-ring r5/);
  assert.match(CHECKOUT_SUCCESS_CSS, /px-shine/);
  assert.match(CHECKOUT_SUCCESS_CSS, /px-twinkle/);
  assert.match(CHECKOUT_SUCCESS_JS, /createElement\("b"\)/);
});

test("success JS: amount count-up lands on exact string, reduced-motion instant", () => {
  assert.match(CHECKOUT_SUCCESS_JS, /countUpAmount/);
  assert.match(CHECKOUT_SUCCESS_JS, /requestAnimationFrame/);
  assert.match(CHECKOUT_SUCCESS_JS, /matchMedia\("\(prefers-reduced-motion: reduce\)"\)/);
  assert.match(CHECKOUT_SUCCESS_JS, /parseFloat\(match\[2\]/);
  // Final frame / reduced-motion path set the caller's exact text.
  assert.match(CHECKOUT_SUCCESS_JS, /if \(p >= 1\) \{ el\.textContent = amountText; return; \}/);
  assert.ok(CHECKOUT_SUCCESS_JS.includes("(?:\\.[0-9]+)"), "decimal regex survives template literal");
});

test("success JS: richer chime via master gain + compressor, 4 notes + harmonics", () => {
  assert.match(CHECKOUT_SUCCESS_JS, /createDynamicsCompressor/);
  assert.match(CHECKOUT_SUCCESS_JS, /master\.gain\.value = 0\.9/);
  assert.match(CHECKOUT_SUCCESS_JS, /master\.connect\(compressor\); compressor\.connect\(ctx\.destination\)/);
  assert.match(CHECKOUT_SUCCESS_JS, /\[659\.25, 880\.0, 1108\.73, 1318\.51\]/);
  assert.match(CHECKOUT_SUCCESS_JS, /freq \* 2/);
  assert.match(CHECKOUT_SUCCESS_JS, /freq \* 3/);
  assert.match(CHECKOUT_SUCCESS_JS, /createStereoPanner/);
  assert.match(CHECKOUT_SUCCESS_JS, /navigator\.vibrate\(\[50, 60, 50, 60, 130\]\)/);
});
