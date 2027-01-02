import test from "node:test";
import assert from "node:assert/strict";
import {
  CHECKOUT_SUCCESS_CSS, CHECKOUT_SUCCESS_JS, CHECKOUT_FALLBACK_GUIDANCE,
  CHECKOUT_INTENT_NOTICE, checkoutSuccessHtml, checkoutPrimaryHtml,
  checkoutFallbackHtml, checkoutMobileGuidance, checkoutVerifyHtml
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
  assert.match(CHECKOUT_FALLBACK_GUIDANCE, /NPCI/);
  assert.match(CHECKOUT_FALLBACK_GUIDANCE, /1 April 2024/);
  assert.match(CHECKOUT_FALLBACK_GUIDANCE, /UPI Risk Policy/);
  assert.match(CHECKOUT_FALLBACK_GUIDANCE, /no app-to-app request is guaranteed/);
  assert.doesNotMatch(CHECKOUT_FALLBACK_GUIDANCE, /(?<!not |no app-to-app request is )guaranteed/i);
  assert.match(html, /data-px-save-qr/);
  assert.match(html, /data-px-share-qr/);
  assert.match(html, /Save QR image/);
  assert.match(html, /Share QR/);
  assert.match(html, /may be blocked/);
  assert.match(html, /Pay to mobile number/);
  // QR actions come before the intent variant links.
  assert.ok(html.indexOf("Save QR image") < html.indexOf("Open UPI App"));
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

test("primary block: Scan QR first, save/share QR, copy, mobile guidance", () => {
  const html = checkoutPrimaryHtml({
    upiId: "kr69@ptyes", payeeName: "prasanta kr das", amountText: "1.00"
  });
  assert.match(html, /1\. Scan QR to pay \(recommended\)/);
  assert.match(html, /data-px-save-qr/);
  assert.match(html, /data-px-share-qr/);
  assert.match(html, /Scan \u2192 gallery/);
  assert.match(html, /2\. Or copy and pay manually/);
  assert.match(html, /Copy UPI ID/);
  assert.match(html, /Copy amount \u20B91\.00/);
  assert.match(html, /data-px-copy="kr69@ptyes"/);
  assert.match(html, /Pay to mobile number/);
  assert.doesNotMatch(html, /Open UPI App/);
  assert.ok(html.indexOf("Scan QR") < html.indexOf("Copy UPI ID"));
  // Mobile number shown only when the VPA itself is one.
  assert.match(checkoutMobileGuidance({
    upiId: "9876543210@paytm", payeeName: "A B", amountText: "5.00"
  }), /mobile number 9876543210/);
  assert.doesNotMatch(checkoutMobileGuidance({
    upiId: "kr69@ptyes", payeeName: "A B", amountText: "5.00"
  }), /\d{10}/);
});

test("intent notice: NPCI rule, may be blocked, not guaranteed, QR reliable", () => {
  assert.match(CHECKOUT_INTENT_NOTICE, /may be blocked/);
  assert.match(CHECKOUT_INTENT_NOTICE, /NPCI/);
  assert.match(CHECKOUT_INTENT_NOTICE, /1 April 2024/);
  assert.match(CHECKOUT_INTENT_NOTICE, /personal UPI ID/);
  assert.match(CHECKOUT_INTENT_NOTICE, /UPI Risk Policy/);
  assert.match(CHECKOUT_INTENT_NOTICE, /not guaranteed/);
  assert.match(CHECKOUT_INTENT_NOTICE, /Scanning the QR code is the reliable way/);
});

test("checkout JS: QR save/share + copy delegation, white-backed PNG", () => {
  assert.match(CHECKOUT_SUCCESS_JS, /data-px-save-qr/);
  assert.match(CHECKOUT_SUCCESS_JS, /data-px-share-qr/);
  assert.match(CHECKOUT_SUCCESS_JS, /data-px-copy/);
  assert.match(CHECKOUT_SUCCESS_JS, /navigator\.canShare/);
  assert.match(CHECKOUT_SUCCESS_JS, /navigator\.share/);
  assert.match(CHECKOUT_SUCCESS_JS, /paynex-qr\.png/);
  assert.match(CHECKOUT_SUCCESS_JS, /fillStyle = "#ffffff"/);
  assert.match(CHECKOUT_SUCCESS_JS, /AbortError/);
});

test("verify block: notification first, UTR second, screenshot third, one Verify", () => {
  const html = checkoutVerifyHtml({ amountText: "1.07" });
  assert.match(html, /1\. Waiting for notification/);
  assert.match(html, /2\. Notification didn't confirm\? Paste UTR/);
  assert.match(html, /3\. UTR problem\? Upload screenshot/);
  assert.ok(html.indexOf("1. Waiting for notification") <
    html.indexOf("2. Notification didn't confirm"));
  assert.ok(html.indexOf("2. Notification didn't confirm") <
    html.indexOf("3. UTR problem"));
  assert.match(html, /id="pxVerify"/);
  assert.match(html, /Paste 12-digit UTR/);
  assert.match(html, /id="pxUtrInput"/);
  // Exact payable amount (incl. paise offset) prefilled.
  assert.match(html, /id="pxUtrAmount"[^>]*value="1\.07"/);
  assert.match(html, /Upload payment screenshot/);
  assert.match(html, /type="file" id="pxShotInput" accept="image\/png,image\/jpeg,image\/webp"/);
  assert.match(html, /id="pxUtrBtn">Verify \u2014 auto-match</);
  assert.match(html, /id="pxVerifyResult"/);
  assert.match(html, /Screenshot\/UTR matched/);
  assert.match(html, /Bank verified: No/);
  // Prominent frame, big targets — not a muted footnote.
  assert.match(CHECKOUT_SUCCESS_CSS, /\.px-verify\{[^}]*border:2px solid rgba\(166,226,46/);
  assert.match(CHECKOUT_SUCCESS_CSS, /\.px-verify h3\{[^}]*font-size:20px/);
  assert.match(CHECKOUT_SUCCESS_CSS, /\.px-verify-result\.ok/);
  assert.match(CHECKOUT_SUCCESS_CSS, /\.px-tick/);
});

test("verify JS: paste 12-digit UTR auto-matches, screenshot+UTR one submit, inline success", () => {
  assert.match(CHECKOUT_SUCCESS_JS, /wirePaynexVerify/);
  assert.match(CHECKOUT_SUCCESS_JS, /lastAutoUtr/);
  assert.match(CHECKOUT_SUCCESS_JS, /addEventListener\("input"/);
  assert.match(CHECKOUT_SUCCESS_JS, /pxVerifyResult/);
  assert.match(CHECKOUT_SUCCESS_JS, /px-tick/);
  assert.match(CHECKOUT_SUCCESS_JS, /Verifying\\u2026 auto-matching|Verifying… auto-matching/);
  // Screenshot chosen -> screenshot endpoint carrying UTR+amount;
  // UTR only -> utr endpoint. One button decides.
  assert.match(CHECKOUT_SUCCESS_JS, /var url = file \? opts\.screenshotUrl : opts\.utrUrl/);
  assert.match(CHECKOUT_SUCCESS_JS, /Screenshot selected: /);
});
