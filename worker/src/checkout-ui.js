/**
 * Shared hosted-checkout success celebration + UPI fallback UI.
 * Used by the gateway checkout (/c/:token) and the payment-link page
 * (/pay/:token) so the payer sees one premium Glassmorphism/Liquid
 * Glass success animation and the same honest fallback everywhere.
 *
 * Honesty rules baked into the copy:
 *  - Success shows only after the server reports status=confirmed;
 *    the label says exactly how it confirmed (auto-confirmed on a
 *    notification match, or confirmed by the owner) and Bank
 *    verified: No. The animation never invents a confirmation.
 *  - Payment paths are ordered by what actually succeeds: QR scan
 *    first (device-proven), then copy UPI ID + exact amount and
 *    pay-to-mobile-number guidance. "Open UPI App" (app-to-app
 *    intent) is secondary and labelled may-be-blocked: NPCI has
 *    disallowed P2P intent transactions to personal VPAs since
 *    1 Apr 2024, so Paytm (UPI Risk Policy) and other apps may block
 *    it and no intent can be guaranteed in any app. PAYNEX cannot
 *    override the payer app/bank.
 *  - Sound respects autoplay policy: the chime plays when the
 *    browser allows it (the payer already tapped Proceed/Open UPI,
 *    which unlocks WebAudio on most browsers); if the AudioContext
 *    is still suspended it plays on the next tap. The visual
 *    animation always plays.
 */

import { MERCHANT_INTENT_NOTICE, SCREENSHOT_UTR_LABEL, VERIFICATION_PRIORITY, VERIFICATION_PRIORITY_NOTE, VERIFICATION_WAITING_COPY } from "./verify-intent.js";
export { MERCHANT_INTENT_NOTICE, SCREENSHOT_UTR_LABEL, VERIFICATION_PRIORITY, VERIFICATION_PRIORITY_NOTE, VERIFICATION_WAITING_COPY };

export const CHECKOUT_INTENT_NOTICE =
  "Open UPI App may be blocked: since 1 April 2024 NPCI does not allow " +
  "app-to-app (intent) payments to a personal UPI ID, so Paytm and other " +
  "apps can decline it under their UPI Risk Policy. It is not guaranteed " +
  "to work in any app, and PAYNEX cannot override your app or bank. " +
  "Scanning the QR code is the reliable way to pay.";

export const CHECKOUT_FALLBACK_GUIDANCE =
  "If your UPI app declined or blocked the app-to-app request, that is " +
  "expected for some apps: since 1 April 2024 NPCI does not allow " +
  "app-to-app (intent) payments to a personal UPI ID, and apps such as " +
  "Paytm decline them under their UPI Risk Policy (wallet accounts and " +
  "self-payments can also be blocked). PAYNEX cannot override your app " +
  "or bank, and no app-to-app request is guaranteed. These ways work: " +
  "scan the QR code with any UPI app, save or share the QR image and " +
  "open it from your UPI app's Scan \u2192 gallery option, or copy the " +
  "UPI ID and the exact amount and pay manually. Do not change the amount.";

/** Pay-to-mobile-number guidance. Shows the number only when the VPA
 *  itself is a mobile number; otherwise stays generic — PAYNEX does
 *  not invent or expose a number it was not given. */
export function checkoutMobileGuidance({ upiId, payeeName, amountText }) {
  const local = String(upiId || "").trim().split("@")[0] || "";
  const mobile = /^[6-9]\d{9}$/.test(local) ? local : null;
  const name = String(payeeName || "").trim();
  const verify = name ? ` and check the name shows ${name}` : " and check the payee name";
  return mobile
    ? `Or pay to mobile number ${mobile}: in your UPI app choose ` +
      `\u201cPay to mobile number\u201d / \u201cPay to contact\u201d, enter ${mobile}${verify}, ` +
      `then pay exactly \u20B9${amountText}.`
    : `Or pay to the owner's UPI-registered mobile number: in your UPI app ` +
      `choose \u201cPay to mobile number\u201d / \u201cPay to contact\u201d, enter the owner's ` +
      `number${verify}, then pay exactly \u20B9${amountText}.`;
}

export const CHECKOUT_SUCCESS_CSS = `
  .px-success{position:fixed;inset:0;z-index:50;display:none;align-items:center;justify-content:center;
    padding:20px;background:radial-gradient(700px 420px at 50% 30%,rgba(0,208,255,.25),transparent 65%),
    rgba(7,25,46,.72);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px)}
  .px-success.show{display:flex}
  .px-success-card{position:relative;width:100%;max-width:380px;text-align:center;border-radius:28px;
    padding:34px 26px 26px;overflow:hidden;color:#fff;
    background:linear-gradient(160deg,rgba(255,255,255,.13),rgba(255,255,255,.04));
    border:1px solid rgba(166,226,46,.45);
    box-shadow:0 30px 80px rgba(0,0,0,.6),0 0 60px rgba(166,226,46,.18),inset 0 1px 0 rgba(255,255,255,.22);
    animation:px-pop .6s cubic-bezier(.2,1.45,.36,1) both}
  .px-success-card::after{content:"";position:absolute;inset:0;pointer-events:none;
    background:linear-gradient(115deg,transparent 32%,rgba(255,255,255,.17) 50%,transparent 68%);
    transform:translateX(-130%);animation:px-shine 1s .5s ease-out both}
  @keyframes px-shine{to{transform:translateX(130%)}}
  @keyframes px-pop{from{opacity:0;transform:translateY(26px) scale(.92)}to{opacity:1;transform:none}}
  .px-rings{position:relative;width:132px;height:132px;margin:2px auto 6px}
  .px-ring{position:absolute;inset:0;border-radius:50%;border:2px solid rgba(166,226,46,.55);
    animation:px-ring 2.2s ease-out infinite}
  .px-ring.r2{animation-delay:.44s;border-color:rgba(0,208,255,.52);box-shadow:0 0 18px rgba(0,208,255,.25)}
  .px-ring.r3{animation-delay:.88s;border-color:rgba(242,184,75,.5);box-shadow:0 0 18px rgba(242,184,75,.22)}
  .px-ring.r4{animation-delay:1.32s;border-color:rgba(166,226,46,.45);box-shadow:0 0 18px rgba(166,226,46,.25)}
  .px-ring.r5{animation-delay:1.76s;border-color:rgba(0,208,255,.4)}
  @keyframes px-ring{0%{transform:scale(.62);opacity:.95}100%{transform:scale(1.28);opacity:0}}
  .px-check-wrap{position:absolute;inset:16px;border-radius:50%;display:flex;align-items:center;justify-content:center;
    background:radial-gradient(circle at 32% 28%,rgba(255,255,255,.35),rgba(166,226,46,.16) 55%,rgba(0,208,255,.14));
    border:1px solid rgba(255,255,255,.35);box-shadow:0 0 44px rgba(166,226,46,.45),inset 0 1px 0 rgba(255,255,255,.5)}
  .px-check{width:62px;height:62px}
  .px-check circle{fill:none;stroke:rgba(166,226,46,.35);stroke-width:3}
  .px-check path{fill:none;stroke:#A6E22E;stroke-width:6;stroke-linecap:round;stroke-linejoin:round;
    stroke-dasharray:60;stroke-dashoffset:60;filter:drop-shadow(0 0 6px rgba(166,226,46,.95)) drop-shadow(0 0 18px rgba(166,226,46,.55))}
  .px-success.show .px-check path{animation:px-draw .7s .25s cubic-bezier(.65,0,.35,1) forwards}
  @keyframes px-draw{to{stroke-dashoffset:0}}
  .px-success-amount{font-size:42px;color:#A6E22E;text-shadow:0 0 26px rgba(166,226,46,.35);font-weight:800;letter-spacing:.5px;font-variant-numeric:tabular-nums;margin-top:8px}
  .px-success-title{font-size:20px;font-weight:800;margin-top:2px}
  .px-success-label{display:inline-block;margin-top:12px;padding:6px 14px;border-radius:999px;font-size:13px;font-weight:700;
    color:#D8F7A8;background:rgba(166,226,46,.14);border:1px solid rgba(166,226,46,.5)}
  .px-success-sub{margin-top:12px;font-size:13px;line-height:1.55;color:#A9C1D1}
  .px-success-btn{margin-top:20px;width:100%;min-height:50px;border:0;border-radius:16px;cursor:pointer;
    background:linear-gradient(135deg,#00D0FF,#A6E22E);color:#04101E;font-weight:800;font-size:16px}
  .px-confetti{position:absolute;inset:0;pointer-events:none;overflow:hidden}
  .px-confetti i{position:absolute;top:-14px;width:8px;height:13px;border-radius:2px;opacity:0;
    animation:px-fall linear forwards}
  @keyframes px-fall{0%{opacity:1;transform:translateY(0) rotate(0)}100%{opacity:0;transform:translateY(480px) rotate(640deg)}}
  .px-confetti b{position:absolute;width:7px;height:7px;opacity:0;pointer-events:none;
    transform:rotate(45deg);animation:px-twinkle 1.1s ease-in-out infinite}
  @keyframes px-twinkle{0%,100%{opacity:0;transform:rotate(45deg) scale(.5)}50%{opacity:.95;transform:rotate(45deg) scale(1.25)}}
  .px-primary{margin-top:14px;text-align:left}
  .px-primary h3{margin:0 0 4px;font-size:16px;color:#D8F7A8}
  .px-primary p{margin:0 0 10px;font-size:13px;line-height:1.55;color:#A9C1D1}
  .px-primary .px-note{margin-top:10px;font-size:12.5px;color:#F3E3BC}
  .px-fallback{display:none;margin-top:14px;padding:14px;border-radius:16px;text-align:left;
    background:linear-gradient(160deg,rgba(242,184,75,.13),rgba(255,255,255,.04));
    border:1px solid rgba(242,184,75,.45);box-shadow:inset 0 1px 0 rgba(255,255,255,.14)}
  .px-fallback.show{display:block;animation:px-pop .45s cubic-bezier(.2,1.3,.36,1) both}
  .px-fallback h3{margin:0 0 6px;font-size:15px;color:#FFE1A8}
  .px-fallback p{margin:0 0 10px;font-size:13px;line-height:1.55;color:#F3E3BC}
  .px-fallback .px-var{display:flex;align-items:center;justify-content:space-between;gap:10px;
    padding:11px 13px;margin-top:8px;border-radius:13px;text-decoration:none;color:#fff;
    background:rgba(0,208,255,.09);border:1px solid rgba(0,208,255,.4);font-size:14px;font-weight:700}
  .px-fallback .px-var small{display:block;font-weight:500;color:#A9C1D1;font-size:12px;margin-top:2px}
  .px-fallback .px-var span:last-child{color:#5EDBFF;font-size:18px}
  /* Prominent by design (owner report 2027-01-02: payers could not
     find screenshot/UTR verify). This block sits DIRECTLY under the
     QR on every checkout — never below the pay options/guidance —
     with a lime/cyan glass frame, big heading and 54px targets. */
  .px-verify{margin-top:16px;text-align:left;padding:18px;border-radius:20px;
    background:linear-gradient(160deg,rgba(166,226,46,.16),rgba(0,208,255,.12) 55%,rgba(255,255,255,.04));
    border:2px solid rgba(166,226,46,.65);
    box-shadow:0 0 0 1px rgba(0,208,255,.25),0 14px 34px rgba(0,0,0,.35),0 0 34px rgba(166,226,46,.16),inset 0 1px 0 rgba(255,255,255,.25)}
  .px-verify h3{margin:0 0 6px;font-size:20px;line-height:1.3;color:#D8F7A8;font-weight:800}
  .px-verify p{margin:0 0 10px;font-size:13.5px;line-height:1.55;color:#D7E6F2}
  .px-verify .px-warn{color:#F3E3BC;font-size:12.5px;margin-top:12px}
  .px-verify label{display:block;font-size:13px;font-weight:700;color:#D8F7A8;margin-top:14px}
  .px-verify input[type=text],.px-verify input[type=number]{width:100%;box-sizing:border-box;min-height:54px;
    padding:14px;border-radius:14px;border:1.5px solid rgba(0,208,255,.55);
    background:rgba(3,11,22,.72);color:#fff;font-size:17px;letter-spacing:.6px;margin-top:6px}
  .px-verify input[type=text]:focus,.px-verify input[type=number]:focus{outline:2px solid rgba(166,226,46,.8);outline-offset:1px}
  .px-verify .px-shot{display:flex;align-items:center;justify-content:center;gap:8px;min-height:56px;
    margin-top:14px;padding:12px;border-radius:14px;cursor:pointer;text-align:center;
    border:2px dashed rgba(94,219,255,.75);background:rgba(0,208,255,.10);
    color:#BDEFFF;font-size:15px;font-weight:800}
  .px-verify .px-shot:active{background:rgba(0,208,255,.22)}
  .px-verify input[type=file]{position:absolute;width:1px;height:1px;opacity:0;overflow:hidden}
  .px-verify .px-shot-name{margin-top:8px;font-size:12.5px;color:#D8F7A8;word-break:break-all}
  .px-verify .px-verify-btn{width:100%;min-height:56px;margin-top:14px;border:0;border-radius:16px;cursor:pointer;
    background:linear-gradient(135deg,#00D0FF,#A6E22E);color:#04101E;font-weight:800;font-size:17px;
    box-shadow:0 10px 26px rgba(166,226,46,.28)}
  .px-verify .px-verify-btn[disabled]{opacity:.55;cursor:wait}
  .px-verify-result{display:none;margin-top:14px;padding:13px 14px;border-radius:14px;font-size:14px;line-height:1.55}
  .px-verify-result.show{display:block;animation:px-pop .45s cubic-bezier(.2,1.35,.36,1) both}
  .px-verify-result.ok{background:rgba(166,226,46,.16);border:1.5px solid rgba(166,226,46,.7);color:#E4FBC0;font-weight:700}
  .px-verify-result.err{background:rgba(255,107,107,.13);border:1.5px solid rgba(255,107,107,.55);color:#FFD2D2}
  .px-verify-result .px-tick{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;
    margin-right:8px;border-radius:50%;background:#A6E22E;color:#04101E;font-weight:900;vertical-align:-7px;
    box-shadow:0 0 18px rgba(166,226,46,.75);animation:px-pop .5s cubic-bezier(.2,1.6,.36,1) both}
  @media (prefers-reduced-motion:reduce){
    .px-success-card,.px-fallback.show,.px-verify-result.show,.px-verify-result .px-tick{animation:none}
    .px-ring,.px-confetti{display:none}
    .px-success-card::after{animation:none;display:none}
    .px-success.show .px-check path{animation:none;stroke-dashoffset:0}
  }
`;

function escHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Hidden success overlay; JS fills amount/label and adds .show. */
export function checkoutSuccessHtml() {
  return `<div class="px-success" id="pxSuccess" role="dialog" aria-modal="true" aria-label="Payment successful">
    <div class="px-success-card">
      <div class="px-confetti" id="pxConfetti"></div>
      <div class="px-rings">
        <div class="px-ring"></div><div class="px-ring r2"></div><div class="px-ring r3"></div><div class="px-ring r4"></div><div class="px-ring r5"></div>
        <div class="px-check-wrap">
          <svg class="px-check" viewBox="0 0 64 64" aria-hidden="true">
            <circle cx="32" cy="32" r="29"></circle>
            <path d="M19 33.5 L28.5 43 L46 23"></path>
          </svg>
        </div>
      </div>
      <div class="px-success-title">Payment successful</div>
      <div class="px-success-amount" id="pxSuccessAmount"></div>
      <div><span class="px-success-label" id="pxSuccessLabel"></span></div>
      <div class="px-success-sub">Bank verified: No. Money went directly to the owner's UPI account; PAYNEX never held it.</div>
      <button class="px-success-btn" id="pxSuccessDone" type="button">Done</button>
    </div>
  </div>`;
}

/**
 * Primary payment block shown under the big QR on every checkout:
 * Scan QR (recommended) with one-tap Save QR image / Share QR (the
 * share sheet lets the payer pick their UPI app; where the app
 * supports it, it opens the image in its QR scanner — otherwise the
 * saved image opens via Scan \u2192 gallery), Copy UPI ID + exact
 * amount, and pay-to-mobile-number guidance. Uses the host page's
 * .row/.btn classes; buttons are wired by CHECKOUT_SUCCESS_JS
 * delegation (data-px-save-qr / data-px-share-qr / data-px-copy),
 * so this works in server-rendered and client-injected markup.
 */
export function checkoutPrimaryHtml({ upiId, payeeName, amountText, merchantIntent = false, openIntent = null, recommendedApps = [] }) {
  // Smart routing learned from the owner's per-app Rs1 test matrix:
  // apps that accepted the intent first, blocked apps named last.
  // Guidance only — a web page cannot force a specific UPI app.
  const routingNote = Array.isArray(recommendedApps) && recommendedApps.length
    ? `<p class="px-note">Owner-tested app order for the payment request: ${recommendedApps.map((a) => escHtml(a.app_label || a.app_package) + (a.last_status === "blocked" ? " (blocked in test — use QR)" : a.last_status === "success" ? " (tested OK)" : "")).join(" \u2192 ")}. QR scan works in every UPI app.</p>`
    : "";
  if (merchantIntent) {
    // Merchant Intent Mode: app-to-app is the supported route for a
    // verified merchant VPA, so Open UPI App is primary; QR/copy are
    // the fallback. Still honest: the payer app/bank can decline.
    return `<div class="px-primary">
    <h3>1. Pay with your UPI app (merchant payment)</h3>
    <p>This is a verified merchant UPI ID, so opening your UPI app is the supported way to pay. Check the merchant name and exact amount in your app before entering your PIN.</p>
    ${openIntent ? `<a class="btn" id="openUpiBtn" data-px-open href="${escHtml(openIntent)}" style="display:flex;align-items:center;justify-content:center;text-decoration:none">Open UPI App \u2014 pay \u20B9${escHtml(amountText)}</a>` : ""}
    <h3 style="margin-top:16px">2. Or scan / save the QR</h3>
    <div class="row">
      <button class="btn secondary" type="button" data-px-save-qr>Save QR image</button>
      <button class="btn secondary" type="button" data-px-share-qr>Share QR</button>
    </div>
    <div class="row">
      <button class="btn secondary" type="button" data-px-copy="${escHtml(upiId)}" data-px-copy-label="UPI ID">Copy UPI ID</button>
      <button class="btn secondary" type="button" data-px-copy="${escHtml(amountText)}" data-px-copy-label="Amount">Copy amount \u20B9${escHtml(amountText)}</button>
    </div>
    ${routingNote}<p class="px-note">${escHtml(MERCHANT_INTENT_NOTICE)}</p>
  </div>`;
  }
  return `<div class="px-primary">
    <h3>1. Scan QR to pay (recommended)</h3>
    <p>Scan the QR code above with any UPI app. On this phone, save or share the QR image, then open it from your UPI app\u2019s Scan \u2192 gallery option \u2014 or share it straight to your UPI app where it supports opening QR images.</p>
    <div class="row">
      <button class="btn" type="button" data-px-save-qr>Save QR image</button>
      <button class="btn" type="button" data-px-share-qr>Share QR</button>
    </div>
    <h3 style="margin-top:16px">2. Or copy and pay manually</h3>
    <div class="row">
      <button class="btn secondary" type="button" data-px-copy="${escHtml(upiId)}" data-px-copy-label="UPI ID">Copy UPI ID</button>
      <button class="btn secondary" type="button" data-px-copy="${escHtml(amountText)}" data-px-copy-label="Amount">Copy amount \u20B9${escHtml(amountText)}</button>
    </div>
    ${routingNote}<p class="px-note">${escHtml(checkoutMobileGuidance({ upiId, payeeName, amountText }))}</p>
  </div>`;
}

/**
 * Return-without-payment fallback panel (hidden until shown).
 * variants: [{id,label,hint,intent}] from buildUpiOpenVariants /
 * upiOpenVariantsFromIntent. QR save/share + copy come first; the
 * intent variants are last and labelled may-be-blocked.
 */
export function checkoutFallbackHtml({ upiId, payeeName, amountText, variants, merchantIntent = false }) {
  const variantLinks = (variants || [])
    .filter((v) => v && v.intent)
    .map((v) => merchantIntent
      ? `<a class="px-var" data-px-open href="${escHtml(v.intent)}">
        <span>Open UPI App \u2014 merchant payment<small>${escHtml(v.hint)}</small></span><span aria-hidden="true">\u203a</span>
      </a>`
      : `<a class="px-var" data-px-open href="${escHtml(v.intent)}">
        <span>Open UPI App \u2014 ${escHtml(v.label)} (may be blocked)<small>${escHtml(v.hint)}</small></span><span aria-hidden="true">\u203a</span>
      </a>`)
    .join("");
  return `<div class="px-fallback" id="pxFallback" role="alert">
    <h3>Payment not completed yet?</h3>
    <p>${escHtml(merchantIntent ? MERCHANT_INTENT_NOTICE : CHECKOUT_FALLBACK_GUIDANCE)}</p>
    <div class="row">
      <button class="btn" type="button" data-px-save-qr>Save QR image</button>
      <button class="btn" type="button" data-px-share-qr>Share QR</button>
    </div>
    <div class="row">
      <button class="btn secondary" type="button" data-px-copy="${escHtml(upiId)}" data-px-copy-label="UPI ID">Copy UPI ID</button>
      <button class="btn secondary" type="button" data-px-copy="${escHtml(amountText)}" data-px-copy-label="Amount">Copy amount \u20B9${escHtml(amountText)}</button>
    </div>
    <p style="margin-top:10px">${escHtml(checkoutMobileGuidance({ upiId, payeeName, amountText }))}</p>
    ${variantLinks}
  </div>`;
}

/**
 * Verification priority block: 1 notification waiting (instant),
 * 2 UTR paste only if notification fails, 3 screenshot only if UTR
 * has a problem (stored; owner app OCRs — this page/server do no
 * OCR). Wired by
 * window.wirePaynexVerify in CHECKOUT_SUCCESS_JS.
 */
export function checkoutVerifyHtml({ amountText }) {
  return `<section class="px-verify" id="pxVerify" aria-label="Payment confirmation priority: notification first, then UTR, then screenshot">
    <h3>1. Waiting for notification — instant confirmation</h3>
    <p>${escHtml(VERIFICATION_WAITING_COPY)} As soon as the owner's UPI/bank credit notification matches, this page confirms automatically — you do not need to paste a UTR or upload a screenshot. Bank verified: No.</p>
    <h3 style="margin-top:16px;font-size:17px">2. Notification didn't confirm? Paste UTR</h3>
    <p>Only if the notification fails: paste the 12-digit UTR (reference number) from your UPI app success screen with the exact amount — it auto-matches as \u201c${escHtml(SCREENSHOT_UTR_LABEL)}\u201d on an exact amount + unique UTR match.</p>
    <label for="pxUtrInput">Paste 12-digit UTR<input type="text" id="pxUtrInput" inputmode="numeric" autocomplete="off" maxlength="14" placeholder="e.g. 412345678901"></label>
    <label for="pxUtrAmount">Exact amount paid (\u20B9)<input type="number" id="pxUtrAmount" inputmode="decimal" step="0.01" min="0" value="${escHtml(amountText)}"></label>
    <h3 style="margin-top:16px;font-size:17px">3. UTR problem? Upload screenshot</h3>
    <p>Only if the UTR has a problem: upload the payment success screenshot. It is stored and OCR-verified in the owner app (UTR + exact amount + payee + success must read clearly).</p>
    <label class="px-shot" for="pxShotInput">\uD83D\uDCF7 Upload payment screenshot</label>
    <input type="file" id="pxShotInput" accept="image/png,image/jpeg,image/webp">
    <div class="px-shot-name" id="pxShotName" aria-live="polite"></div>
    <button class="px-verify-btn" type="button" id="pxUtrBtn">Verify \u2014 auto-match</button>
    <div class="px-verify-result" id="pxVerifyResult" role="status" aria-live="polite"></div>
    <p class="px-warn">Any one proof confirms exactly once — if the notification confirms first, UTR/screenshot are only duplicates and never double-confirm. Duplicate UTR/screenshot, replay and repeated attempts are blocked and reviewed. Use only your real payment UTR/screenshot.</p>
  </section>`;
}
/**
 * Client JS (no template literals inside, safe to embed in a page
 * template). Defines:
 *  - window.showPaynexSuccess(amountText, label)
 *  - window.armPaynexUpiReturn(onReturn): call when an Open-UPI link
 *    is tapped; onReturn fires once when the payer comes back to this
 *    page (visibilitychange/pageshow/focus) so the page can poll and
 *    show the fallback instantly if still unpaid.
 *  - window.wirePaynexFallback(onOpenTap): variant links inside
 *    #pxFallback. Copy / Save QR / Share QR buttons anywhere on the
 *    page (data-px-copy / data-px-save-qr / data-px-share-qr) are
 *    wired by click delegation; Save/Share render the on-page QR
 *    SVG to a white-backed PNG.
 *  - window.playPaynexChime()
 */
export const CHECKOUT_SUCCESS_JS = `
(function () {
  var audioCtx = null;
  var chimeQueued = false;
  function ensureAudio() {
    try {
      if (!audioCtx) {
        var AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        audioCtx = new AC();
      }
      if (audioCtx.state === "suspended") audioCtx.resume();
      return audioCtx;
    } catch (e) { return null; }
  }
  // Unlock audio on the payer's own taps (Proceed / Open UPI) so the
  // success chime is allowed later; autoplay policy forbids otherwise.
  document.addEventListener("pointerdown", function () { ensureAudio(); }, { passive: true });
  function playChimeNow() {
    var ctx = ensureAudio();
    if (!ctx || ctx.state !== "running") return false;
    // Master gain into a compressor: clearly audible like the
    // PhonePe/GPay success sound, with peaks tamed so the richer
    // stack never clips or distorts on a phone speaker.
    var master = ctx.createGain();
    master.gain.value = 0.9;
    var compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -18;
    compressor.knee.value = 18;
    compressor.ratio.value = 12;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.24;
    master.connect(compressor); compressor.connect(ctx.destination);
    var t0 = ctx.currentTime + 0.02;
    function tone(freq, start, peak, decay, pan) {
      var osc = ctx.createOscillator();
      var gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(peak, start + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + decay);
      osc.connect(gain);
      if (ctx.createStereoPanner && pan) {
        var panner = ctx.createStereoPanner();
        panner.pan.value = pan;
        gain.connect(panner); panner.connect(master);
      } else {
        gain.connect(master);
      }
      osc.start(start); osc.stop(start + decay + 0.05);
    }
    // Soft bass foundation, then E5 A5 C#6 E6 arpeggio widening
    // across the stereo field, each note with harmonic shimmer.
    tone(110.0, t0, 0.34, 1.1, 0);
    tone(164.81, t0, 0.18, 1.1, 0);
    var notes = [659.25, 880.0, 1108.73, 1318.51];
    var pans = [-0.28, -0.1, 0.1, 0.28];
    notes.forEach(function (freq, i) {
      var start = t0 + i * 0.11;
      tone(freq, start, 0.5, 1.05, pans[i]);
      tone(freq * 2, start, 0.17, 0.8, pans[i]);
      tone(freq * 3, start, 0.05, 0.55, pans[i]);
    });
    return true;
  }
  window.playPaynexChime = function () {
    if (playChimeNow()) return;
    // Still locked by autoplay policy: play on the next tap instead.
    if (chimeQueued) return;
    chimeQueued = true;
    var once = function () {
      document.removeEventListener("pointerdown", once);
      chimeQueued = false;
      playChimeNow();
    };
    document.addEventListener("pointerdown", once, { passive: true });
  };
  function spawnConfetti() {
    var host = document.getElementById("pxConfetti");
    if (!host) return;
    host.textContent = "";
    var colors = ["#A6E22E", "#00D0FF", "#F2B84B", "#D8F7A8", "#7FE8FF"];
    for (var i = 0; i < 72; i++) {
      var piece = document.createElement("i");
      piece.style.left = (Math.random() * 100) + "%";
      piece.style.background = colors[i % colors.length];
      piece.style.animationDuration = (1.7 + Math.random() * 1.6) + "s";
      piece.style.animationDelay = (Math.random() * 0.5) + "s";
      if (i % 4 === 0) piece.style.borderRadius = "50%";
      else if (i % 4 === 1) piece.style.clipPath = "polygon(50% 0,100% 50%,50% 100%,0 50%)";
      else if (i % 4 === 2) piece.style.clipPath = "polygon(50% 0,100% 100%,0 100%)";
      else { piece.style.width = "5px"; piece.style.height = "16px"; }
      host.appendChild(piece);
    }
    for (var j = 0; j < 20; j++) {
      var spark = document.createElement("b");
      spark.style.left = (4 + Math.random() * 92) + "%";
      spark.style.top = (4 + Math.random() * 88) + "%";
      spark.style.background = colors[j % colors.length];
      spark.style.boxShadow = "0 0 12px " + colors[j % colors.length];
      spark.style.animationDelay = (Math.random() * 0.9) + "s";
      host.appendChild(spark);
    }
  }
  // Count the amount up to the exact confirmed figure, then land
  // on the caller's exact string. Reduced motion: exact, instantly.
  function countUpAmount(el, amountText) {
    var match = String(amountText).match(/^([^0-9]*)([0-9][0-9,]*(?:\\.[0-9]+)?)(.*)$/);
    var reduced = window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!match || reduced || !window.requestAnimationFrame) {
      el.textContent = amountText;
      return;
    }
    var prefix = match[1], suffix = match[3];
    var target = parseFloat(match[2].replace(/,/g, ""));
    var decimals = (match[2].split(".")[1] || "").length;
    if (!isFinite(target) || target <= 0) { el.textContent = amountText; return; }
    var duration = 1150;
    var started = null;
    function frame(now) {
      if (started === null) started = now;
      var p = Math.min(1, (now - started) / duration);
      var eased = 1 - Math.pow(1 - p, 3);
      if (p >= 1) { el.textContent = amountText; return; }
      el.textContent = prefix + (target * eased).toLocaleString("en-IN", {
        minimumFractionDigits: decimals, maximumFractionDigits: decimals
      }) + suffix;
      window.requestAnimationFrame(frame);
    }
    el.textContent = prefix + (0).toFixed(decimals) + suffix;
    window.requestAnimationFrame(frame);
  }
  var successShown = false;
  window.showPaynexSuccess = function (amountText, label) {
    var overlay = document.getElementById("pxSuccess");
    if (!overlay || successShown) return;
    successShown = true;
    var amountEl = document.getElementById("pxSuccessAmount");
    if (amountEl) countUpAmount(amountEl, amountText || "");
    var labelEl = document.getElementById("pxSuccessLabel");
    if (labelEl) labelEl.textContent = label || "Payment confirmed";
    overlay.classList.add("show");
    spawnConfetti();
    window.playPaynexChime();
    if (navigator.vibrate) { try { navigator.vibrate([50, 60, 50, 60, 130]); } catch (e) {} }
    var done = document.getElementById("pxSuccessDone");
    if (done) done.onclick = function () { overlay.classList.remove("show"); };
  };
  var armedReturn = null;
  var leftPage = false;
  window.armPaynexUpiReturn = function (onReturn) {
    armedReturn = onReturn;
    leftPage = false;
  };
  function maybeReturned() {
    if (!armedReturn || !leftPage) return;
    var cb = armedReturn;
    armedReturn = null;
    leftPage = false;
    cb();
  }
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") { if (armedReturn) leftPage = true; }
    else maybeReturned();
  });
  window.addEventListener("pageshow", maybeReturned);
  window.addEventListener("focus", maybeReturned);
  // --- Primary QR actions (delegation: works for server-rendered and
  // client-injected markup, primary block and fallback panel alike) ---
  function flashBtn(btn, text) {
    if (!btn || btn.dataset.pxBusy) return;
    btn.dataset.pxBusy = "1";
    var old = btn.textContent;
    btn.textContent = text;
    setTimeout(function () { btn.textContent = old; delete btn.dataset.pxBusy; }, 1800);
  }
  async function copyValue(value) {
    try { await navigator.clipboard.writeText(value); return true; }
    catch (e) {
      var ta = document.createElement("textarea");
      ta.value = value;
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand("copy"); } catch (e2) {}
      ta.remove();
      return ok;
    }
  }
  // Render the on-page QR SVG to a PNG blob on solid white with a
  // quiet zone, so the saved/shared image scans from any gallery.
  function qrPngBlob() {
    return new Promise(function (resolve) {
      var svg = document.querySelector("[data-px-qr] svg") ||
        document.querySelector(".qr-wrap svg");
      if (!svg) { resolve(null); return; }
      try {
        var clone = svg.cloneNode(true);
        clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
        clone.setAttribute("width", "880");
        clone.setAttribute("height", "880");
        var xml = new XMLSerializer().serializeToString(clone);
        var img = new Image();
        img.onload = function () {
          try {
            var canvas = document.createElement("canvas");
            canvas.width = 1040; canvas.height = 1040;
            var ctx = canvas.getContext("2d");
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, 1040, 1040);
            ctx.drawImage(img, 80, 80, 880, 880);
            canvas.toBlob(function (blob) { resolve(blob); }, "image/png");
          } catch (e) { resolve(null); }
        };
        img.onerror = function () { resolve(null); };
        img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(xml);
      } catch (e) { resolve(null); }
    });
  }
  function downloadBlob(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }
  document.addEventListener("click", async function (event) {
    var copyBtn = event.target.closest ? event.target.closest("[data-px-copy]") : null;
    if (copyBtn) {
      var ok = await copyValue(copyBtn.getAttribute("data-px-copy") || "");
      flashBtn(copyBtn, ok
        ? (copyBtn.getAttribute("data-px-copy-label") || "Value") + " copied"
        : "Copy failed");
      return;
    }
    var saveBtn = event.target.closest ? event.target.closest("[data-px-save-qr]") : null;
    if (saveBtn) {
      var blob = await qrPngBlob();
      if (blob) { downloadBlob(blob, "paynex-qr.png"); flashBtn(saveBtn, "QR saved"); }
      else flashBtn(saveBtn, "QR unavailable");
      return;
    }
    var shareBtn = event.target.closest ? event.target.closest("[data-px-share-qr]") : null;
    if (shareBtn) {
      var qrBlob = await qrPngBlob();
      if (!qrBlob) { flashBtn(shareBtn, "QR unavailable"); return; }
      var file = null;
      try { file = new File([qrBlob], "paynex-qr.png", { type: "image/png" }); } catch (e) {}
      // Share sheet lets the payer pick their UPI app; apps that
      // support it open the image in their QR scanner. Where file
      // sharing is unavailable, save the image for Scan > gallery.
      if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: "PAYNEX QR" });
          return;
        } catch (e) {
          if (e && e.name === "AbortError") return;
        }
      }
      downloadBlob(qrBlob, "paynex-qr.png");
      flashBtn(shareBtn, "QR saved - open in UPI app");
    }
  });
  window.wirePaynexFallback = function (onOpenTap) {
    var panel = document.getElementById("pxFallback");
    if (!panel) return;
    if (onOpenTap) {
      panel.querySelectorAll("[data-px-open]").forEach(function (link) {
        link.addEventListener("click", onOpenTap);
      });
    }
  };
  window.showPaynexFallback = function () {
    var panel = document.getElementById("pxFallback");
    if (panel) panel.classList.add("show");
  };
  // --- Screenshot/UTR verification wiring. The page does NO OCR:
  // UTR+amount are typed by the payer; a screenshot is downscaled in
  // the browser (fits the 512KB server cap), stored, and OCR-verified
  // later in the owner app. onResult(data, ok) reports every outcome.
  function readScreenshot(file) {
    return new Promise(function (resolve) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        try {
          var scale = Math.min(1, 1280 / Math.max(img.width, img.height));
          var canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
          URL.revokeObjectURL(url);
          var dataUrl = canvas.toDataURL("image/jpeg", 0.82);
          resolve({ content_type: "image/jpeg", data_base64: dataUrl.split(",")[1] || "" });
        } catch (e) { URL.revokeObjectURL(url); resolve(null); }
      };
      img.onerror = function () { URL.revokeObjectURL(url); resolve(null); };
      img.src = url;
    });
  }
  window.wirePaynexVerify = function (opts) {
    opts = opts || {};
    var verifyBtn = document.getElementById("pxUtrBtn");
    var utrInput = document.getElementById("pxUtrInput");
    var shotInput = document.getElementById("pxShotInput");
    var shotName = document.getElementById("pxShotName");
    var resultEl = document.getElementById("pxVerifyResult");
    var busy = false;
    var lastAutoUtr = "";
    function showResult(data, ok) {
      if (!resultEl) return;
      var confirmed = !!(data && (data.auto_confirmed ||
        data.status === "confirmed" || data.order_status === "confirmed"));
      resultEl.className = "px-verify-result show " + (confirmed || ok ? "ok" : "err");
      resultEl.textContent = "";
      if (confirmed) {
        var tick = document.createElement("span");
        tick.className = "px-tick";
        tick.textContent = "\u2713";
        resultEl.appendChild(tick);
        resultEl.appendChild(document.createTextNode(
          (data.confirmation_label || "Auto-confirmed \u2022 Screenshot/UTR matched") +
          ". Payment confirmed. Bank verified: No."));
      } else if (ok) {
        resultEl.textContent = data.note ||
          "Recorded. Waiting — 1) notification first, 2) UTR, 3) screenshot (Bank verified: No).";
      } else {
        resultEl.textContent = (data && data.error) ||
          "Could not verify. Check the 12-digit UTR and exact amount, then try again.";
      }
    }
    function report(data, ok) {
      showResult(data || {}, ok);
      if (opts.onResult) opts.onResult(data || {}, ok);
    }
    function cleanUtr() {
      return utrInput ? (utrInput.value || "").replace(/[\s-]/g, "") : "";
    }
    function amountMinor() {
      var el = document.getElementById("pxUtrAmount");
      var rupees = el ? parseFloat(el.value) : NaN;
      return isFinite(rupees) && rupees > 0 ? Math.round(rupees * 100) : undefined;
    }
    // One Verify button for every combination: UTR only, screenshot
    // only (stored for owner-app OCR), or screenshot + UTR (instant
    // auto-match on exact amount + unique UTR).
    async function submitVerify() {
      if (busy) return;
      var utr = cleanUtr();
      var file = shotInput && shotInput.files && shotInput.files[0];
      if (!file && !/^\d{12}$/.test(utr)) {
        report({ error: "Notification confirms first. If it failed, paste the exact 12-digit UTR; upload a screenshot only if the UTR has a problem." }, false);
        if (utrInput) utrInput.focus();
        return;
      }
      if (utr && !/^\d{12}$/.test(utr)) {
        report({ error: "UTR must be exactly 12 digits. Check it on your UPI app success screen." }, false);
        return;
      }
      busy = true;
      if (verifyBtn) {
        verifyBtn.disabled = true;
        verifyBtn.textContent = "Verifying\u2026 auto-matching";
      }
      try {
        var url = file ? opts.screenshotUrl : opts.utrUrl;
        if (!url) throw new Error("verify url missing");
        var body = {
          utr: utr || undefined,
          amount_minor: amountMinor()
        };
        if (file) {
          var shot = await readScreenshot(file);
          if (!shot || !shot.data_base64) {
            report({ error: "Could not read that image. Try a PNG/JPEG screenshot." }, false);
            return;
          }
          body.filename = file.name || "payment-screenshot.jpg";
          body.content_type = shot.content_type;
          body.data_base64 = shot.data_base64;
        }
        var res = await fetch(url, {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify(body)
        });
        var data = await res.json().catch(function () { return {}; });
        report(data, res.ok);
      } catch (e) {
        report({ error: "Network error. Please try again." }, false);
      } finally {
        busy = false;
        if (verifyBtn) {
          verifyBtn.disabled = false;
          verifyBtn.textContent = "Verify \u2014 auto-match";
        }
      }
    }
    if (verifyBtn) verifyBtn.onclick = submitVerify;
    if (shotInput) shotInput.addEventListener("change", function () {
      var file = shotInput.files && shotInput.files[0];
      if (shotName) {
        shotName.textContent = file
          ? "Screenshot selected: " + file.name +
            (/^\d{12}$/.test(cleanUtr())
              ? " \u2014 tap Verify to auto-match now (UTR priority 2)."
              : " \u2014 screenshot is priority 3: tap Verify to send it for owner OCR, or paste the UTR (priority 2) if you have it.")
          : "";
      }
    });
    // Paste/type a full 12-digit UTR and it auto-matches immediately
    // (once per distinct UTR; the Verify button still works manually).
    if (utrInput) utrInput.addEventListener("input", function () {
      var utr = cleanUtr();
      if (/^\d{12}$/.test(utr) && utr !== lastAutoUtr) {
        lastAutoUtr = utr;
        setTimeout(submitVerify, 350);
      }
    });
  };
})();
`;
