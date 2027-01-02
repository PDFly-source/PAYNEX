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
 *  - Fallback copy states the payer's own app/bank may decline for
 *    its security or self-payment rules and PAYNEX cannot override
 *    that. No intent variant is presented as guaranteed.
 *  - Sound respects autoplay policy: the chime plays when the
 *    browser allows it (the payer already tapped Proceed/Open UPI,
 *    which unlocks WebAudio on most browsers); if the AudioContext
 *    is still suspended it plays on the next tap. The visual
 *    animation always plays.
 */

export const CHECKOUT_FALLBACK_GUIDANCE =
  "If your UPI app declines or blocks this payment request, that is your " +
  "app or bank's own security rule (some apps, e.g. wallet accounts, do " +
  "not permit paying a personal UPI ID from an app-to-app request, and " +
  "paying your own UPI ID may be blocked as a self-payment). PAYNEX " +
  "cannot override your app or bank. These ways still work: scan the QR " +
  "code with any UPI app, try a simpler payment request below, or copy " +
  "the UPI ID and the exact amount and pay manually. Do not change the amount.";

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
  @media (prefers-reduced-motion:reduce){
    .px-success-card,.px-fallback.show{animation:none}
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
      <div class="px-success-sub">Bank verified: No. Money went directly to the owner's personal UPI; PAYNEX never held it.</div>
      <button class="px-success-btn" id="pxSuccessDone" type="button">Done</button>
    </div>
  </div>`;
}

/**
 * Return-without-payment fallback panel (hidden until shown).
 * variants: [{id,label,hint,intent}] from buildUpiOpenVariants /
 * upiOpenVariantsFromIntent. Copy buttons carry data-px-copy values.
 */
export function checkoutFallbackHtml({ upiId, amountText, variants }) {
  const variantLinks = (variants || [])
    .filter((v) => v && v.intent)
    .map((v) => `<a class="px-var" data-px-open href="${escHtml(v.intent)}">
        <span>Open UPI App — ${escHtml(v.label)}<small>${escHtml(v.hint)}</small></span><span aria-hidden="true">›</span>
      </a>`)
    .join("");
  return `<div class="px-fallback" id="pxFallback" role="alert">
    <h3>Payment not completed yet?</h3>
    <p>${escHtml(CHECKOUT_FALLBACK_GUIDANCE)}</p>
    <div class="row">
      <button class="btn secondary" type="button" data-px-copy="${escHtml(upiId)}" data-px-copy-label="UPI ID">Copy UPI ID</button>
      <button class="btn secondary" type="button" data-px-copy="${escHtml(amountText)}" data-px-copy-label="Amount">Copy amount ₹${escHtml(amountText)}</button>
    </div>
    ${variantLinks}
    <p style="margin-top:10px">Fastest reliable way: scan the QR code above with any UPI app (another phone works too), then submit your UTR if asked.</p>
  </div>`;
}

/**
 * Client JS (no template literals inside, safe to embed in a page
 * template). Defines:
 *  - window.showPaynexSuccess(amountText, label)
 *  - window.armPaynexUpiReturn(onReturn): call when an Open-UPI link
 *    is tapped; onReturn fires once when the payer comes back to this
 *    page (visibilitychange/pageshow/focus) so the page can poll and
 *    show the fallback instantly if still unpaid.
 *  - window.wirePaynexFallback(onOpenTap): copy buttons + variant
 *    links inside #pxFallback.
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
  window.wirePaynexFallback = function (onOpenTap) {
    var panel = document.getElementById("pxFallback");
    if (!panel) return;
    panel.querySelectorAll("[data-px-copy]").forEach(function (btn) {
      btn.onclick = async function () {
        var value = btn.getAttribute("data-px-copy") || "";
        try { await navigator.clipboard.writeText(value); }
        catch (e) {
          var ta = document.createElement("textarea");
          ta.value = value;
          document.body.appendChild(ta);
          ta.select();
          document.execCommand("copy");
          ta.remove();
        }
        var old = btn.textContent;
        btn.textContent = (btn.getAttribute("data-px-copy-label") || "Value") + " copied";
        setTimeout(function () { btn.textContent = old; }, 1600);
      };
    });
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
})();
`;
