import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import worker from "../src/index.js";
import { handleNativeOwnerAuthRequest } from "../src/native-owner-auth.js";
import {
  extractOcrFields, payeeMatches, SCREENSHOT_UTR_LABEL, summarizeIntentTests
} from "../src/verify-intent.js";
import {
  buildMerchantUpiIntent, isMerchantUpiIntent, simplifyUpiIntent,
  parseMerchantQrPayload, merchantUpiMode,
  upiOpenVariantsFromIntent
} from "../src/providers/upi-intent.js";
import {
  checkoutPrimaryHtml, checkoutFallbackHtml, checkoutVerifyHtml
} from "../src/checkout-ui.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const readMigration = (name) => readFileSync(join(ROOT, "migrations", name), "utf8");
const BASE = "https://paynex.test";
const PNG_1X1 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=";

function createD1() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`
    CREATE TABLE merchants (id TEXT PRIMARY KEY, status TEXT DEFAULT 'active');
    CREATE TABLE transactions (id TEXT PRIMARY KEY);
    CREATE TABLE audit_logs (id TEXT PRIMARY KEY, merchant_id TEXT, actor TEXT, action TEXT,
      resource_type TEXT, resource_id TEXT, metadata_json TEXT, created_at TEXT DEFAULT (datetime('now')));
    CREATE TABLE rate_limits (key TEXT PRIMARY KEY, window_started_at INTEGER NOT NULL, request_count INTEGER NOT NULL);
    INSERT INTO merchants (id) VALUES ('owner-singleton');
  `);
  for (const name of [
    "0028_localproof_device_observation.sql",
    "0029_localproof_observation_direction.sql",
    "0037_native_owner_sessions.sql",
    "0039_owner_profile_singleton.sql",
    "0020_v2_double_entry_ledger.sql",
    "0040_personal_utr_uniqueness.sql",
    "0042_stage1_links_and_checkout.sql",
    "0043_owner_ledger_entries_and_backfill.sql",
    "0044_gateway.sql",
    "0045_master_settings.sql",
    "0046_master_orders_evidence.sql",
    "0047_screenshot_utr_merchant_intent.sql",
    "0048_merchant_sign_intent_tests.sql"
  ]) sqlite.exec(readMigration(name));
  const normalize = (args) => args.map((v) => (v === undefined ? null : v));
  return {
    sqlite,
    prepare(sql) {
      let bound = [];
      const stmt = {
        bind(...args) { bound = normalize(args); return stmt; },
        async first() { const row = sqlite.prepare(sql).get(...bound); return row === undefined ? null : row; },
        async all() { return { results: sqlite.prepare(sql).all(...bound) }; },
        async run() {
          const info = sqlite.prepare(sql).run(...bound);
          return { meta: { changes: Number(info.changes || 0) } };
        }
      };
      return stmt;
    },
    async batch(stmts) {
      sqlite.exec("BEGIN");
      try {
        const out = [];
        for (const s of stmts) out.push(await s.run());
        sqlite.exec("COMMIT");
        return out;
      } catch (err) { sqlite.exec("ROLLBACK"); throw err; }
    }
  };
}

async function setup() {
  const db = createD1();
  const env = {
    DB: db,
    ADMIN_ACCESS_KEY: "c".repeat(64),
    OWNER_ALLOWLIST_EMAIL: "owner@example.test",
    WEBHOOK_ENCRYPTION_KEY: "test-webhook-encryption-key-material-0123456789",
    WEBHOOK_ALLOWED_HOSTS: "example.test",
    ASSETS: { fetch: async () => new Response("ok") }
  };
  const signIn = await handleNativeOwnerAuthRequest(new Request(`${BASE}/api/native/owner/admin-key`, {
    method: "POST", body: JSON.stringify({ key: env.ADMIN_ACCESS_KEY })
  }), env);
  assert.equal(signIn.status, 200);
  const session = await signIn.json();
  const ownerAuth = { authorization: "Bearer " + session.access_token };
  db.sqlite.prepare(
    "INSERT OR REPLACE INTO owner_profile (id,merchant_id,owner_email,upi_id,payee_name,collection_enabled,confirmed_at) VALUES ('owner','owner-singleton','owner@example.test','owner@upi','Example Owner',1,datetime('now'))"
  ).run();
  let idem = 0;
  async function call(path, { method = "GET", headers = {}, body, auth = true } = {}) {
    const res = await worker.fetch(new Request(BASE + path, {
      method,
      headers: { "content-type": "application/json", ...(auth ? ownerAuth : {}), ...headers },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body)
    }), env);
    const textBody = await res.text();
    let data = null;
    try { data = JSON.parse(textBody); } catch { /* html */ }
    return { status: res.status, data, text: textBody, headers: res.headers };
  }
  async function createOrder(amountMinor, extra = {}) {
    const res = await call("/api/v1/owner/orders", {
      method: "POST", headers: { "idempotency-key": "verify-test-" + (++idem) },
      body: { amount_minor: amountMinor, ...extra }
    });
    assert.equal(res.status, 201, JSON.stringify(res.data));
    return res.data.order;
  }
  const orderRow = (id) => db.sqlite.prepare("SELECT * FROM owner_orders WHERE id=?").get(id);
  const ledgerCount = (id) =>
    db.sqlite.prepare("SELECT COUNT(*) AS c FROM owner_ledger_entries WHERE order_id=?").get(id).c;
  return { db, env, call, createOrder, orderRow, ledgerCount };
}

test("OCR extraction: UTR/amount/payee/time/success, conservative nulls", () => {
  const fields = extractOcrFields(
    "Payment Successful\nPaid to Example Owner\nowner@upi\n₹250.00\n" +
    "UTR: 412345678901\n02 Jan 2027 at 2:15 pm");
  assert.equal(fields.utr, "412345678901");
  assert.equal(fields.amount_minor, 25000);
  assert.equal(fields.payee_vpa, "owner@upi");
  assert.match(fields.payee_name, /Example Owner/);
  assert.equal(fields.success, true);
  assert.equal(fields.failed, false);
  // 14:15 IST = 08:45 UTC.
  assert.equal(fields.paid_at, "2027-01-02T08:45:00.000Z");

  const failed = extractOcrFields("Payment Failed Rs 100 UPI Ref No 512345678901");
  assert.equal(failed.failed, true);
  assert.equal(failed.utr, "512345678901");
  assert.equal(failed.amount_minor, 10000);

  const empty = extractOcrFields("hello world");
  assert.deepEqual(
    [empty.utr, empty.amount_minor, empty.payee_vpa, empty.paid_at],
    [null, null, null, null]);
  // Phone-like / longer digit runs are not UTRs.
  assert.equal(extractOcrFields("call 9876543210123 now").utr, null);
});

test("payee matching: VPA equality, name tokens, mismatch, unknown", () => {
  const order = { upi_id: "owner@upi", payee_name: "Example Owner" };
  assert.equal(payeeMatches(order, { payeeVpa: "OWNER@UPI" }), true);
  assert.equal(payeeMatches(order, { payeeVpa: "other@upi" }), false);
  assert.equal(payeeMatches(order, { payeeName: "EXAMPLE OWNER" }), true);
  assert.equal(payeeMatches(order, { payeeName: "Owner" }), true);
  assert.equal(payeeMatches(order, { payeeName: "Someone Else" }), false);
  assert.equal(payeeMatches(order, {}), null);
});

test("merchant intent builder: pa/pn/mc/tr/tn/am/cu/mode/orgid, never stripped", () => {
  const intent = buildMerchantUpiIntent({
    upiId: "shop@paytm", payeeName: "Example Store", amountMinor: 100,
    transactionId: "PNXORDER123456", mcc: "5411", orgid: "159761"
  });
  const url = new URL(intent);
  assert.deepEqual([...url.searchParams.keys()],
    ["pa", "pn", "mc", "tr", "tn", "am", "cu", "mode", "orgid"]);
  assert.equal(url.searchParams.get("pa"), "shop@paytm");
  assert.equal(url.searchParams.get("mc"), "5411");
  assert.equal(url.searchParams.get("mode"), "04"); // intent, NOT secure-QR 02
  assert.equal(url.searchParams.get("orgid"), "159761");
  assert.equal(url.searchParams.get("am"), "1.00");
  assert.ok(isMerchantUpiIntent(intent));
  assert.equal(simplifyUpiIntent(intent), intent);
  assert.equal(upiOpenVariantsFromIntent(intent)[0].id, "merchant");
  assert.throws(() => buildMerchantUpiIntent({
    upiId: "shop@paytm", payeeName: "Store", amountMinor: 100,
    transactionId: "PNXORDER123456", mcc: "54"
  }), /MCC/);
});

test("checkout UI: merchant primary, verify block, personal QR-first unchanged", () => {
  const merchant = checkoutPrimaryHtml({
    upiId: "shop@paytm", payeeName: "Example Store", amountText: "1.00",
    merchantIntent: true, openIntent: "upi://pay?pa=shop@paytm&mc=5411&mode=04"
  });
  assert.match(merchant, /Pay with your UPI app \(merchant payment\)/);
  assert.doesNotMatch(merchant, /may be blocked/);
  const personal = checkoutPrimaryHtml({
    upiId: "owner@upi", payeeName: "Example Owner", amountText: "1.00"
  });
  assert.match(personal, /Scan QR to pay \(recommended\)/);
  const verify = checkoutVerifyHtml({ amountText: "250.00" });
  assert.match(verify, /12-digit UTR/);
  assert.match(verify, /pxShotInput/);
  assert.match(verify, /Screenshot\/UTR matched/);
  const fallback = checkoutFallbackHtml({
    upiId: "shop@paytm", payeeName: "Store", amountText: "1.00",
    merchantIntent: true,
    variants: [{ id: "merchant", label: "Merchant", hint: "h", intent: "upi://pay?pa=shop@paytm&mc=5411" }]
  });
  assert.doesNotMatch(fallback, /may be blocked/);
});

test("settings defaults: screenshot/UTR toggle ON with risk note, merchant OFF + guide", async () => {
  const { call } = await setup();
  const res = await call("/api/v1/owner/master/settings");
  assert.equal(res.status, 200);
  assert.equal(res.data.settings.auto_confirm_screenshot_utr_enabled, true);
  assert.match(res.data.settings.screenshot_utr_risk_note, /fake or edited screenshot/);
  assert.equal(res.data.settings.screenshot_utr_label, SCREENSHOT_UTR_LABEL);
  assert.equal(res.data.settings.merchant_intent.enabled, false);
  assert.ok(res.data.settings.merchant_intent_setup_guide.length >= 5);
  assert.match(res.data.settings.merchant_intent_notice, /verified merchant/);

  // Enabling without MCC is refused; with full config + attestation works.
  const bad = await call("/api/v1/owner/master/settings", {
    method: "PATCH",
    body: { merchant_intent: { enabled: true, vpa: "shop@paytm", name: "Example Store" } }
  });
  assert.equal(bad.status, 400);
  const good = await call("/api/v1/owner/master/settings", {
    method: "PATCH",
    body: {
      merchant_intent: {
        enabled: true, vpa: "shop@paytm", name: "Example Store",
        mcc: "5411", orgid: "159761", provider: "paytm", verified_attested: true
      }
    }
  });
  assert.equal(good.status, 200, JSON.stringify(good.data));
  assert.equal(good.data.settings.merchant_intent.enabled, true);
  assert.ok(good.data.settings.merchant_intent.verified_at);
});

test("owner UTR verify auto-confirms exactly once; replay idempotent; duplicate blocked", async () => {
  const { call, createOrder, orderRow, ledgerCount } = await setup();
  const order = await createOrder(25000);
  assert.equal(order.collection_mode, "personal_qr");
  const res = await call("/api/v1/owner/verify-payment", {
    method: "POST",
    body: { order_id: order.id, utr: "4123 4567 8901", amount_minor: 25000, payee_vpa: "owner@upi" }
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.auto_confirmed, true);
  assert.equal(res.data.confirmation_label, SCREENSHOT_UTR_LABEL);
  assert.equal(res.data.bank_verified, false);
  const row = orderRow(order.id);
  assert.equal(row.status, "confirmed");
  assert.equal(row.confirmation_source, "screenshot_utr");
  assert.equal(row.bank_verified, 0);
  assert.equal(ledgerCount(order.id), 1);

  const replay = await call("/api/v1/owner/verify-payment", {
    method: "POST",
    body: { order_id: order.id, utr: "412345678901", amount_minor: 25000 }
  });
  assert.equal(replay.data.outcome, "already_confirmed");
  assert.equal(ledgerCount(order.id), 1);

  const other = await createOrder(25000);
  const dup = await call("/api/v1/owner/verify-payment", {
    method: "POST",
    body: { order_id: other.id, utr: "412345678901", amount_minor: 25000 }
  });
  assert.equal(dup.status, 409);
  assert.equal(dup.data.code, "duplicate_utr");
  assert.equal(orderRow(other.id).status, "observed_paid");
  assert.equal(ledgerCount(other.id), 0);
});

test("mismatch / payee mismatch / toggle OFF / bad UTR go to review, never confirm", async () => {
  const { call, createOrder, orderRow, ledgerCount } = await setup();
  const a = await createOrder(10000);
  const mismatch = await call("/api/v1/owner/verify-payment", {
    method: "POST", body: { order_id: a.id, utr: "111111111111", amount_minor: 9900 }
  });
  assert.equal(mismatch.status, 422);
  assert.equal(mismatch.data.outcome, "amount_mismatch");
  assert.equal(orderRow(a.id).status, "observed_paid");

  const b = await createOrder(11000);
  const payee = await call("/api/v1/owner/verify-payment", {
    method: "POST",
    body: { order_id: b.id, utr: "222222222222", amount_minor: 11000, payee_vpa: "wrong@upi" }
  });
  assert.equal(payee.data.outcome, "payee_mismatch");
  assert.equal(orderRow(b.id).status, "observed_paid");

  const c = await createOrder(12000);
  const badUtr = await call("/api/v1/owner/verify-payment", {
    method: "POST", body: { order_id: c.id, utr: "12345", amount_minor: 12000 }
  });
  assert.equal(badUtr.status, 400);
  assert.equal(orderRow(c.id).status, "observed_paid");

  await call("/api/v1/owner/master/settings", {
    method: "PATCH", body: { auto_confirm_screenshot_utr_enabled: false }
  });
  const d = await createOrder(13000);
  const off = await call("/api/v1/owner/verify-payment", {
    method: "POST", body: { order_id: d.id, utr: "333333333333", amount_minor: 13000 }
  });
  assert.equal(off.data.outcome, "review");
  assert.equal(off.data.reason, "auto_confirm_screenshot_utr_off");
  assert.equal(orderRow(d.id).status, "observed_paid");
  for (const o of [a, b, c, d]) assert.equal(ledgerCount(o.id), 0);

  const queue = await call("/api/v1/owner/verifications");
  assert.equal(queue.status, 200);
  assert.ok(queue.data.verifications.length >= 4);
  assert.equal(queue.data.auto_confirm_screenshot_utr_enabled, false);
});

test("owner screenshot OCR fields auto-confirm; screenshot-only stored for review", async () => {
  const { call, createOrder, orderRow } = await setup();
  const order = await createOrder(25000);
  const shot = await call(`/api/v1/owner/master/orders/${order.id}/screenshot`, {
    method: "POST",
    body: {
      filename: "proof.png", content_type: "image/png", data_base64: PNG_1X1,
      ocr_engine: "mlkit_on_device",
      ocr_text: "Payment Successful Paid to Example Owner owner@upi ₹250.00 UTR 412345678902"
    }
  });
  assert.equal(shot.status, 200, JSON.stringify(shot.data));
  assert.equal(shot.data.auto_confirmed, true);
  assert.equal(shot.data.confirmation_label, SCREENSHOT_UTR_LABEL);
  assert.equal(orderRow(order.id).status, "confirmed");

  const order2 = await createOrder(26000);
  const storedOnly = await call(`/api/v1/owner/master/orders/${order2.id}/screenshot`, {
    method: "POST",
    body: { filename: "proof.png", content_type: "image/png", data_base64: PNG_1X1 }
  });
  assert.equal(storedOnly.status, 201);
  assert.equal(storedOnly.data.verification.outcome, "screenshot_stored_review");
  assert.equal(orderRow(order2.id).status, "pending");
  const queue = await call("/api/v1/owner/verifications");
  assert.ok(queue.data.pending_screenshots.some((s) => s.order_id === order2.id));
});

test("checkout link UTR + screenshot verify; merchant mode order/checkout/test intent", async () => {
  const { db, call, createOrder, orderRow, ledgerCount } = await setup();
  // Payment link -> claim -> checkout UTR auto-confirm.
  const link = await call("/api/v1/owner/payment-links", {
    method: "POST", headers: { "idempotency-key": "link-verify-1" },
    body: { amount_minor: 15000, label: "Test link" }
  });
  assert.equal(link.status, 201, JSON.stringify(link.data));
  const token = link.data.payment_link?.token || link.data.token ||
    (link.data.url || "").split("/pay/")[1];
  assert.ok(token, JSON.stringify(link.data));
  // Payment-link page shows the Already-paid entry BEFORE Proceed
  // is tapped (no dead inputs: it claims, then scrolls to verify).
  const linkPage = await call(`/pay/${token}`, { auth: false });
  assert.equal(linkPage.status, 200);
  assert.match(linkPage.text, /id="alreadyPaidBtn"/);
  assert.match(linkPage.text, /Already paid\? Upload screenshot \/ Paste UTR/);
  const claim = await call(`/api/v1/checkout/${token}/claim`, { method: "POST", auth: false });
  assert.equal(claim.status, 201, JSON.stringify(claim.data));
  assert.match(claim.data.verify_html, /Already paid\? Upload screenshot \/ Paste UTR/);
  assert.match(claim.data.verify_html, /12-digit UTR/);
  assert.match(claim.data.verify_html, /id="pxShotInput"/);
  assert.match(claim.data.verify_html, /Verify \u2014 auto-match/);
  // Amount prefilled with the exact payable amount.
  assert.match(claim.data.verify_html,
    new RegExp('id="pxUtrAmount"[^>]*value="' +
      (Number(claim.data.payable_amount_minor) / 100).toFixed(2) + '"'));
  assert.equal(claim.data.collection_mode, "personal_qr");
  const verify = await call(
    `/api/v1/checkout/orders/${claim.data.public_token}/utr-claim`,
    { method: "POST", auth: false,
      body: { utr: "612345678901", amount_minor: 15000, payee_vpa: "owner@upi" } });
  assert.equal(verify.status, 200, JSON.stringify(verify.data));
  assert.equal(verify.data.auto_confirmed, true);
  assert.equal(verify.data.confirmation_label, SCREENSHOT_UTR_LABEL);
  assert.equal(orderRow(claim.data.order_id).status, "confirmed");
  assert.equal(ledgerCount(claim.data.order_id), 1);
  const status = await call(
    `/api/v1/checkout/orders/${claim.data.public_token}/status`, { auth: false });
  assert.equal(status.data.confirmation_label, SCREENSHOT_UTR_LABEL);

  // Merchant Intent Mode: new orders snapshot merchant VPA + params.
  await call("/api/v1/owner/master/settings", {
    method: "PATCH",
    body: { merchant_intent: { enabled: true, vpa: "shop@paytm", name: "Example Store",
      mcc: "5411", orgid: "159761", provider: "paytm", verified_attested: true } }
  });
  const merchantOrder = await createOrder(10000);
  assert.equal(merchantOrder.collection_mode, "merchant_intent");
  assert.equal(merchantOrder.upi_id, "shop@paytm");
  const intentUrl = new URL(merchantOrder.upi_intent);
  assert.equal(intentUrl.searchParams.get("mc"), "5411");
  assert.equal(intentUrl.searchParams.get("mode"), "04");
  assert.equal(new URL(merchantOrder.qr_payload).searchParams.get("mode"), "01");
  assert.equal(intentUrl.searchParams.get("orgid"), "159761");
  assert.equal(merchantOrder.upi_open_intent, merchantOrder.upi_intent);

  const testIntent = await call("/api/v1/owner/merchant-intent/test", {
    method: "POST", body: { amount_minor: 100 }
  });
  assert.equal(testIntent.status, 200, JSON.stringify(testIntent.data));
  assert.match(testIntent.data.intent, /mc=5411/);
  const testResult = await call("/api/v1/owner/merchant-intent/test-result", {
    method: "POST", body: { status: "success" }
  });
  assert.equal(testResult.data.merchant_intent.last_test_status, "owner_reported_success");

  // Gateway checkout page for a merchant order: merchant primary + verify.
  db.sqlite.prepare(
    "INSERT INTO gateway_apps (id,name) VALUES ('app-verify-1','Verify App')").run();
  const checkoutToken = "verifycheckouttoken1234567890abcd";
  const tokenHash = createHash("sha256").update(checkoutToken).digest("hex");
  db.sqlite.prepare(
    `INSERT INTO owner_orders
       (id,merchant_id,reference,upi_id,payee_name,base_amount_minor,offset_paise,
        payable_amount_minor,status,expires_at,app_id,mode,checkout_token_hash,
        collection_mode,merchant_mcc,merchant_orgid)
     VALUES ('gw-order-verify-1','owner-singleton','PNXGWVERIFY1','shop@paytm','Example Store',
        10000,0,10000,'pending',datetime('now','+30 minutes'),'app-verify-1','live',?,
        'merchant_intent','5411','159761')`
  ).run(tokenHash);
  const page = await call(`/c/${checkoutToken}`, { auth: false });
  assert.equal(page.status, 200);
  assert.match(page.text, /Pay with your UPI app \(merchant payment\)/);
  assert.match(page.text, /Already paid\? Upload screenshot \/ Paste UTR/);
  assert.match(page.text, /id="pxUtrInput"/);
  assert.match(page.text, /id="pxShotInput"/);
  assert.match(page.text, /Verify \u2014 auto-match/);
  // Verify section sits DIRECTLY under the QR, above the pay options.
  assert.ok(page.text.indexOf('id="pxVerify"') > page.text.indexOf("qr-wrap"),
    "verify block under QR");
  assert.ok(page.text.indexOf('id="pxVerify"') <
    page.text.indexOf("Pay with your UPI app (merchant payment)"),
    "verify block above primary pay options, not buried below them");
  assert.doesNotMatch(page.text, /Open UPI App \(may be blocked\)/);

  const gwVerify = await call(`/api/v1/gateway/checkout/${checkoutToken}/utr-claim`, {
    method: "POST", auth: false,
    body: { utr: "712345678901", amount_minor: 10000, payee_vpa: "shop@paytm" }
  });
  assert.equal(gwVerify.status, 200, JSON.stringify(gwVerify.data));
  assert.equal(gwVerify.data.auto_confirmed, true);
  assert.equal(ledgerCount("gw-order-verify-1"), 1);
  assert.equal(
    db.sqlite.prepare(
      "SELECT COUNT(*) AS c FROM gateway_webhook_events WHERE order_id='gw-order-verify-1'")
      .get().c, 1);
  // Replay: no second ledger/webhook.
  const gwReplay = await call(`/api/v1/gateway/checkout/${checkoutToken}/utr-claim`, {
    method: "POST", auth: false,
    body: { utr: "712345678901", amount_minor: 10000 }
  });
  assert.equal(gwReplay.data.outcome, "already_confirmed");
  assert.equal(ledgerCount("gw-order-verify-1"), 1);
  assert.equal(
    db.sqlite.prepare(
      "SELECT COUNT(*) AS c FROM gateway_webhook_events WHERE order_id='gw-order-verify-1'")
      .get().c, 1);

  // Checkout screenshot-only upload is stored for owner OCR review.
  const shotOrder = await createOrder(9000);
  const shotToken = "verifyshotcheckouttoken1234567890";
  db.sqlite.prepare(
    `INSERT INTO owner_orders
       (id,merchant_id,reference,upi_id,payee_name,base_amount_minor,offset_paise,
        payable_amount_minor,status,expires_at,app_id,mode,checkout_token_hash,collection_mode)
     VALUES ('gw-order-shot-1','owner-singleton','PNXGWSHOT1','shop@paytm','Example Store',
        9000,0,9000,'pending',datetime('now','+30 minutes'),'app-verify-1','live',?,
        'merchant_intent')`
  ).run(createHash("sha256").update(shotToken).digest("hex"));
  void shotOrder;
  const shot = await call(`/api/v1/gateway/checkout/${shotToken}/screenshot`, {
    method: "POST", auth: false,
    body: { filename: "proof.png", content_type: "image/png", data_base64: PNG_1X1 }
  });
  assert.equal(shot.status, 201, JSON.stringify(shot.data));
  assert.equal(shot.data.outcome, "screenshot_stored_review");
  assert.equal(orderRow("gw-order-shot-1").status, "observed_paid");
});


test("NPCI modes: QR 01, secure QR 02, intent 04, secure intent 05; sign provider-only", () => {
  assert.equal(merchantUpiMode({ channel: "qr" }), "01");
  assert.equal(merchantUpiMode({ channel: "qr", sign: "abc12345" }), "02");
  assert.equal(merchantUpiMode({ channel: "intent" }), "04");
  assert.equal(merchantUpiMode({ channel: "intent", sign: "abc12345" }), "05");
  const base = { upiId: "shop@paytm", payeeName: "Store", amountMinor: 100,
    transactionId: "PNXORDER123456", mcc: "5411" };
  assert.equal(new URL(buildMerchantUpiIntent(base)).searchParams.get("sign"), null);
  const signed = new URL(buildMerchantUpiIntent({ ...base, orgid: "159761", sign: "AbC123+/xyz=" }));
  assert.equal(signed.searchParams.get("mode"), "05");
  assert.equal(signed.searchParams.get("sign"), "AbC123+/xyz=");
  assert.equal(new URL(buildMerchantUpiIntent({ ...base, channel: "qr" }))
    .searchParams.get("mode"), "01");
  assert.throws(() => buildMerchantUpiIntent({ ...base, sign: "bad sign!" }), /sign/);
});

test("merchant QR import parse: autofill merchant, reject personal, warn signed", () => {
  const m = parseMerchantQrPayload(
    "upi://pay?pa=shop@paytm&pn=Example%20Store&mc=5411&mode=01&orgid=159761");
  assert.equal(m.ok, true);
  assert.equal(m.can_autofill, true);
  assert.deepEqual([m.vpa, m.name, m.mcc, m.orgid, m.provider_hint],
    ["shop@paytm", "Example Store", "5411", "159761", "paytm"]);
  const personal = parseMerchantQrPayload("upi://pay?pa=owner@upi&pn=Owner&am=1.00&cu=INR");
  assert.equal(personal.can_autofill, false);
  assert.ok(personal.missing.includes("merchant_mcc"));
  assert.match(personal.warnings.join(" "), /PERSONAL QR/);
  const signed = parseMerchantQrPayload(
    "upi://pay?pa=shop@ybl&pn=Store&mc=5411&mode=02&sign=AbC12345xyz");
  assert.equal(signed.sign_present, true);
  assert.equal(signed.mode_label, "Secure QR");
  assert.match(signed.warnings.join(" "), /may not validate/);
  assert.equal(parseMerchantQrPayload("https://example.test").can_autofill, false);
});

test("intent test matrix summary: success first, blocked last", () => {
  const { matrix, recommended_app_order } = summarizeIntentTests([
    { app_package: "net.one97.paytm", app_label: "Paytm", status: "blocked", created_at: "2027-01-02T10:00:00Z" },
    { app_package: "com.google.android.apps.nbu.paisa.user", app_label: "Google Pay", status: "success", created_at: "2027-01-02T10:01:00Z" },
    { app_package: "com.phonepe.app", app_label: "PhonePe", status: "failed", created_at: "2027-01-02T10:02:00Z" },
    { app_package: "com.google.android.apps.nbu.paisa.user", app_label: "Google Pay", status: "success", created_at: "2027-01-02T10:03:00Z" }
  ]);
  assert.deepEqual(recommended_app_order, [
    "com.google.android.apps.nbu.paisa.user", "com.phonepe.app", "net.one97.paytm"]);
  assert.equal(matrix[0].success, 2);
  assert.equal(matrix.at(-1).last_status, "blocked");
});

test("no business UPI: personal test matrix + QR import endpoints", async () => {
  const { call } = await setup();
  // Personal Rs1 test intent works with NO merchant config.
  const t = await call("/api/v1/owner/merchant-intent/test", {
    method: "POST", body: { amount_minor: 100 } });
  assert.equal(t.status, 200, JSON.stringify(t.data));
  assert.equal(t.data.collection_mode, "personal_qr");
  assert.match(t.data.intent, /^upi:\/\/pay\?pa=owner@upi&am=1\.00&cu=INR$/);
  for (const [pkg, label, status] of [
    ["net.one97.paytm", "Paytm", "blocked"],
    ["com.google.android.apps.nbu.paisa.user", "Google Pay", "success"]]) {
    const r = await call("/api/v1/owner/merchant-intent/test-result", {
      method: "POST",
      body: { status, app_package: pkg, app_label: label, amount_minor: 100 } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.matrix_recorded, true);
  }
  const matrix = await call("/api/v1/owner/intent-tests");
  assert.deepEqual(matrix.data.recommended_app_order, [
    "com.google.android.apps.nbu.paisa.user", "net.one97.paytm"]);
  const merchant = await call("/api/v1/owner/merchant-intent");
  assert.equal(merchant.data.personal_first, true);
  assert.match(merchant.data.provider_link_payment_question, /mode=04/);
  // QR import: merchant autofills, personal is 422 and saves nothing.
  const imp = await call("/api/v1/owner/merchant-intent/import-qr", {
    method: "POST",
    body: { payload: "upi://pay?pa=shop@paytm&pn=Example%20Store&mc=5411&orgid=159761" } });
  assert.equal(imp.status, 200, JSON.stringify(imp.data));
  assert.equal(imp.data.autofill.mcc, "5411");
  const impPersonal = await call("/api/v1/owner/merchant-intent/import-qr", {
    method: "POST", body: { payload: "upi://pay?pa=owner@upi&pn=Owner" } });
  assert.equal(impPersonal.status, 422);
  assert.equal(impPersonal.data.autofill, null);
  const settings = await call("/api/v1/owner/master/settings");
  assert.equal(settings.data.settings.merchant_intent.enabled, false);
  assert.equal(settings.data.settings.merchant_intent.vpa, null);
});
