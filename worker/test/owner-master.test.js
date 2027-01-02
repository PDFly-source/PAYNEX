import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHmac } from "node:crypto";
import worker from "../src/index.js";
import { handleNativeOwnerAuthRequest } from "../src/native-owner-auth.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const readMigration = (name) => readFileSync(join(ROOT, "migrations", name), "utf8");
const BASE = "https://paynex.test";
const TRUSTED_PKG = "com.google.android.apps.nbu.paisa.user";

function createD1({ applyMaster = true } = {}) {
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
    ...(applyMaster ? ["0045_master_settings.sql", "0046_master_orders_evidence.sql"] : [])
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

async function setup(opts) {
  const db = createD1(opts);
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
    try { data = JSON.parse(textBody); } catch { /* binary/csv/pdf */ }
    return { status: res.status, data, text: textBody, headers: res.headers };
  }
  async function createOrder(amountMinor, extra = {}) {
    const res = await call("/api/v1/owner/orders", {
      method: "POST", headers: { "idempotency-key": "master-test-" + (++idem) },
      body: { amount_minor: amountMinor, ...extra }
    });
    assert.equal(res.status, 201, JSON.stringify(res.data));
    return res.data.order;
  }
  const orderRow = (id) => db.sqlite.prepare("SELECT * FROM owner_orders WHERE id=?").get(id);
  return { db, env, call, createOrder, orderRow, ownerAuth };
}

test("migration 0046 rebuild preserves orders, FK rows and allows offset", async () => {
  const db = createD1({ applyMaster: false });
  db.sqlite.prepare(
    `INSERT INTO owner_orders (id,merchant_id,reference,upi_id,payee_name,base_amount_minor,offset_paise,payable_amount_minor,status,expires_at,mode)
     VALUES ('order-keep-1','owner-singleton','PNXKEEP1','owner@upi','Example Owner',10000,0,10000,'pending',datetime('now','+30 minutes'),'live')`
  ).run();
  db.sqlite.prepare(
    "INSERT INTO owner_public_orders (public_token,order_id,merchant_id) VALUES ('tok-keep-123456','order-keep-1','owner-singleton')"
  ).run();
  db.sqlite.exec(readMigration("0045_master_settings.sql"));
  db.sqlite.exec(readMigration("0046_master_orders_evidence.sql"));
  const row = db.sqlite.prepare("SELECT * FROM owner_orders WHERE id='order-keep-1'").get();
  assert.equal(row.reference, "PNXKEEP1");
  assert.equal(row.archived_at, null);
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS c FROM owner_public_orders").get().c, 1);
  // Offset rows now satisfy the CHECK; bank_verified=1 still impossible.
  db.sqlite.prepare(
    `INSERT INTO owner_orders (id,merchant_id,reference,base_amount_minor,offset_paise,payable_amount_minor,status,expires_at)
     VALUES ('order-off-1','owner-singleton','PNXOFF1',10000,3,10003,'pending',datetime('now','+30 minutes'))`
  ).run();
  assert.throws(() => db.sqlite.prepare(
    `INSERT INTO owner_orders (id,merchant_id,reference,base_amount_minor,offset_paise,payable_amount_minor,status,expires_at,bank_verified)
     VALUES ('order-bad-1','owner-singleton','PNXBAD1',10000,0,10000,'pending',datetime('now','+30 minutes'),1)`
  ).run(), /CHECK/);
});

test("settings defaults: auto-confirm ON with risk note, paise offset OFF; pause blocks collection", async () => {
  const { call, createOrder } = await setup();
  const settings = await call("/api/v1/owner/master/settings");
  assert.equal(settings.status, 200);
  assert.equal(settings.data.settings.auto_confirm_notification_enabled, true);
  assert.equal(settings.data.settings.paise_offset_enabled, false);
  assert.match(settings.data.settings.auto_confirm_risk_note, /fake or misread/);
  assert.ok(settings.data.settings.trusted_notification_packages.includes(TRUSTED_PKG));

  const unauth = await call("/api/v1/owner/master/settings", { auth: false });
  assert.equal(unauth.status, 401);
  const apiKey = await call("/api/v1/owner/master/settings", {
    auth: false, headers: { authorization: "Bearer " + "sk" + "_live_abc123" } });
  assert.equal(apiKey.status, 403);
  assert.equal(apiKey.data.code, "owner_only");

  await createOrder(10000);
  const paused = await call("/api/v1/owner/master/pause", { method: "POST", body: { paused: true, reason: "break" } });
  assert.equal(paused.data.paused, true);
  const blocked = await call("/api/v1/owner/orders", {
    method: "POST", headers: { "idempotency-key": "paused-1" }, body: { amount_minor: 10000 } });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.data.code, "collection_paused");
  const home = await call("/api/v1/owner/master/home/summary");
  assert.equal(home.data.paused, true);
  assert.equal(home.data.bank_verified, false);
  assert.ok(home.data.cap_meter.daily.cap_minor > 0);
  assert.equal(home.data.observer.status, "no_device");
  await call("/api/v1/owner/master/pause", { method: "POST", body: { paused: false } });
  await createOrder(11000);
});

test("paise offset is server-calculated, unique per open amount, client offset ignored", async () => {
  const { call, createOrder } = await setup();
  await call("/api/v1/owner/master/settings", { method: "PATCH", body: { paise_offset_enabled: true, paise_offset_max: 9 } });
  const a = await createOrder(20000, { offset_paise: 9 });
  const b = await createOrder(20000);
  assert.equal(a.offset_paise, 1);
  assert.equal(a.payable_amount_minor, 20001);
  assert.equal(b.offset_paise, 2);
  assert.equal(b.payable_amount_minor, 20002);
  assert.match(a.upi_intent, /am=200\.01/);
});

test("trusted notification exact amount + unique UTR auto-confirms with ledger, label, bank tick", async () => {
  const { db, call, createOrder, orderRow } = await setup();
  const order = await createOrder(15000);
  const res = await call("/api/v1/owner/master/localproof/evidence", {
    method: "POST",
    body: { source: "localproof_notification", source_package: TRUSTED_PKG,
      amount_minor: 15000, direction: "credit", utr: "123456789012",
      observed_at: new Date().toISOString() }
  });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  assert.equal(res.data.outcome, "auto_confirmed");
  assert.equal(res.data.confirmation_label, "Auto-confirmed Notification matched");
  assert.equal(res.data.bank_verified, false);
  const row = orderRow(order.id);
  assert.equal(row.status, "confirmed");
  assert.equal(row.bank_verified, 0);
  assert.equal(row.confirmation_label, "Auto-confirmed Notification matched");
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS c FROM owner_ledger_entries WHERE order_id=?").get(order.id).c, 1);
  const matches = await call("/api/v1/owner/master/bank-match");
  assert.equal(matches.data.bank_matches[0].ticked, true);
  assert.equal(matches.data.bank_matches[0].source, "notification");
});

test("untrusted package, SMS and screenshot evidence only observe, never confirm", async () => {
  const { call, createOrder, orderRow } = await setup();
  const a = await createOrder(12000);
  const untrusted = await call("/api/v1/owner/master/localproof/evidence", {
    method: "POST", body: { source: "localproof_notification", source_package: "com.evil.fakeupi",
      amount_minor: 12000, utr: "222222222222" } });
  assert.equal(untrusted.data.outcome, "observed");
  assert.equal(orderRow(a.id).status, "observed_paid");

  const b = await createOrder(13000);
  const sms = await call("/api/v1/owner/master/localproof/evidence", {
    method: "POST", body: { source: "sms", amount_minor: 13000, utr: "333333333333" } });
  assert.equal(sms.data.outcome, "observed");
  assert.equal(orderRow(b.id).status, "observed_paid");

  const c = await createOrder(14000);
  const shot = await call("/api/v1/owner/master/localproof/evidence", {
    method: "POST", body: { source: "screenshot", amount_minor: 14000, utr: "444444444444" } });
  assert.equal(shot.data.outcome, "observed");
  assert.equal(orderRow(c.id).status, "observed_paid");
});

test("mismatch, ambiguous and duplicate UTR go to review only", async () => {
  const { call, createOrder, orderRow } = await setup();
  const a = await createOrder(16000);
  const mismatch = await call("/api/v1/owner/master/localproof/evidence", {
    method: "POST", body: { source: "localproof_notification", source_package: TRUSTED_PKG,
      amount_minor: 15900, utr: "555555555555", order_id: a.id } });
  assert.equal(mismatch.data.outcome, "mismatch_review");
  assert.equal(orderRow(a.id).status, "observed_paid");

  const b1 = await createOrder(17000);
  const b2 = await createOrder(17000);
  const ambiguous = await call("/api/v1/owner/master/localproof/evidence", {
    method: "POST", body: { source: "localproof_notification", source_package: TRUSTED_PKG,
      amount_minor: 17000, utr: "666666666666" } });
  assert.equal(ambiguous.data.outcome, "ambiguous_review");
  assert.equal(orderRow(b1.id).status, "pending");
  assert.equal(orderRow(b2.id).status, "pending");
  const inbox = await call("/api/v1/owner/master/unmatched");
  assert.ok(inbox.data.unmatched.some((u) => u.reason === "ambiguous_exact_amount"));

  const c = await createOrder(18000);
  const first = await call("/api/v1/owner/master/localproof/evidence", {
    method: "POST", body: { source: "localproof_notification", source_package: TRUSTED_PKG,
      amount_minor: 18000, utr: "777777777777" } });
  assert.equal(first.data.outcome, "auto_confirmed");
  const d = await createOrder(19000);
  const dup = await call("/api/v1/owner/master/localproof/evidence", {
    method: "POST", body: { source: "localproof_notification", source_package: TRUSTED_PKG,
      amount_minor: 19000, utr: "777777777777", order_id: d.id } });
  assert.equal(dup.status, 409);
  assert.equal(dup.data.duplicate_utr, true);
  assert.notEqual(orderRow(d.id).status, "confirmed");
  const reviews = await call("/api/v1/owner/master/utr-reviews");
  assert.ok(reviews.data.utr_reviews.some((r) => r.duplicate_utr));
});

test("no-UTR trusted notification needs unique paise/time window", async () => {
  const { call, createOrder, orderRow } = await setup();
  await call("/api/v1/owner/master/settings", { method: "PATCH", body: { paise_offset_enabled: true } });
  const order = await createOrder(21000);
  assert.equal(order.payable_amount_minor, 21001);
  const res = await call("/api/v1/owner/master/localproof/evidence", {
    method: "POST", body: { source: "localproof_notification", source_package: TRUSTED_PKG,
      amount_minor: 21001, observed_at: new Date().toISOString() } });
  assert.equal(res.data.outcome, "auto_confirmed");
  assert.equal(res.data.auto_confirm_reason, "exact_amount_unique_paise_time_window");
  assert.equal(orderRow(order.id).status, "confirmed");

  // Toggle off: even trusted + UTR only observes.
  await call("/api/v1/owner/master/settings", {
    method: "PATCH", body: { auto_confirm_notification_enabled: false, paise_offset_enabled: false } });
  const other = await createOrder(22000);
  const off = await call("/api/v1/owner/master/localproof/evidence", {
    method: "POST", body: { source: "localproof_notification", source_package: TRUSTED_PKG,
      amount_minor: 22000, utr: "888888888888" } });
  assert.equal(off.data.outcome, "observed");
  assert.equal(orderRow(other.id).status, "observed_paid");
});

test("device failure 2027-01-02: no-UTR Slice \u20B91 confirms newest pending, Paytm duplicate deduped", async () => {
  const { db, call, createOrder, orderRow } = await setup();
  // Several pending \u20B91 orders (repeated test orders), plus one created
  // AFTER the credit was observed which must never take it.
  const older = await createOrder(100);
  const middle = await createOrder(100);
  const newest = await createOrder(100);
  const future = await createOrder(100);
  // Open UPI App intent is pa/pn/am/cu only; QR intent keeps tr/tn.
  assert.ok(newest.upi_open_intent, JSON.stringify(newest));
  assert.doesNotMatch(newest.upi_open_intent, /[?&](tr|tn)=/);
  assert.match(newest.upi_open_intent, /am=1\.00/);
  assert.match(newest.upi_intent, /[?&]tr=/);
  assert.match(newest.upi_intent, /[?&]tn=/);
  const now = Date.now();
  const setCreated = (id, ms) => db.sqlite.prepare(
    "UPDATE owner_orders SET created_at=?, expires_at=? WHERE id=?"
  ).run(new Date(ms).toISOString(), new Date(ms + 60 * 60 * 1000).toISOString(), id);
  setCreated(older.id, now - 10 * 60 * 1000);
  setCreated(middle.id, now - 5 * 60 * 1000);
  setCreated(newest.id, now - 60 * 1000);
  setCreated(future.id, now + 5 * 60 * 1000);

  // Slice: "UPI payment received! You've got \u20B91 from Prasanta Kumar
  // Das in your slice bank a/c xx8753. Avl Bal \u20B922.70" -> \u20B91, no UTR.
  const slice = await call("/api/v1/owner/master/localproof/evidence", {
    method: "POST",
    body: { source: "notification_listener", source_package: "indwin.c3.shareapp",
      app_label: "Slice", amount_minor: 100, direction: "credit",
      observed_at: new Date(now).toISOString(), auto_confirm: true }
  });
  assert.equal(slice.status, 201, JSON.stringify(slice.data));
  assert.equal(slice.data.outcome, "auto_confirmed");
  assert.equal(slice.data.order_id, newest.id);
  assert.equal(slice.data.auto_confirm_reason, "exact_amount_newest_pending_no_utr");
  assert.equal(slice.data.confirmation_label, "Auto-confirmed Notification matched");
  assert.equal(orderRow(newest.id).status, "confirmed");
  assert.equal(orderRow(newest.id).bank_verified, 0);
  assert.equal(orderRow(older.id).status, "pending");
  assert.equal(orderRow(middle.id).status, "pending");
  assert.equal(orderRow(future.id).status, "pending");

  // Paytm reports the SAME credit 30s later: "Received \u20B91 from
  // Prasanta Kumar... Deposited in Slice..." -> deduped, no 2nd confirm.
  const paytm = await call("/api/v1/owner/master/localproof/evidence", {
    method: "POST",
    body: { source: "notification_listener", source_package: "net.one97.paytm",
      app_label: "Paytm", amount_minor: 100, direction: "credit",
      observed_at: new Date(now + 30 * 1000).toISOString(), auto_confirm: true }
  });
  assert.equal(paytm.data.outcome, "duplicate_notification", JSON.stringify(paytm.data));
  assert.equal(paytm.data.duplicate_notification, true);
  assert.equal(paytm.data.order_id, newest.id);
  assert.equal(orderRow(older.id).status, "pending");
  assert.equal(orderRow(middle.id).status, "pending");
  assert.equal(orderRow(future.id).status, "pending");
  assert.equal(
    db.sqlite.prepare("SELECT COUNT(*) AS c FROM owner_orders WHERE status='confirmed'").get().c, 1);

  // A second real \u20B91 credit reported by Slice again (same package as
  // the first consumed report) still confirms the next newest pending.
  const slice2 = await call("/api/v1/owner/master/localproof/evidence", {
    method: "POST",
    body: { source: "notification_listener", source_package: "indwin.c3.shareapp",
      app_label: "Slice", amount_minor: 100, direction: "credit",
      observed_at: new Date(now + 60 * 1000).toISOString(), auto_confirm: true }
  });
  assert.equal(slice2.data.outcome, "auto_confirmed", JSON.stringify(slice2.data));
  assert.equal(slice2.data.order_id, middle.id);
  assert.equal(orderRow(older.id).status, "pending");
});

test("device flow 2027-01-02 10:39 IST: Android alias route confirms viewed order, returns reference+reason", async () => {
  const { call, createOrder, orderRow } = await setup();
  const viewed = await createOrder(100); // expires ~30 min later, like 11:08 IST
  // Exact Android client route + payload shape (LocalProofSender).
  const res = await call("/api/v1/owner/local-proof/evidence", {
    method: "POST",
    body: { amount_minor: 100, utr: "", app_package: "net.one97.paytm",
      app_label: "Paytm", observed_at: new Date().toISOString(),
      source: "notification_listener", auto_confirm: true, test: false,
      bank_verified: false }
  });
  assert.equal(res.data.outcome, "auto_confirmed", JSON.stringify(res.data));
  assert.equal(res.data.order_id, viewed.id);
  assert.equal(res.data.order_reference, viewed.reference);
  assert.ok(res.data.reason, "ingest must always return a reason");
  assert.equal(orderRow(viewed.id).status, "confirmed");
  // Collect poll endpoint now reports confirmed for that same order.
  const poll = await call(`/api/v1/owner/orders/${viewed.id}`);
  assert.equal(poll.data.order.status, "confirmed", JSON.stringify(poll.data));
  assert.equal(poll.data.order.reference, viewed.reference);
  // Unmatched also carries a clear reason, never a bare outcome.
  const unmatched = await call("/api/v1/owner/local-proof/evidence", {
    method: "POST",
    body: { amount_minor: 777, utr: "", app_package: "indwin.c3.shareapp",
      app_label: "Slice", observed_at: new Date().toISOString(),
      source: "notification_listener", auto_confirm: true, test: false }
  });
  assert.equal(unmatched.data.outcome, "unmatched");
  assert.equal(unmatched.data.reason, "no_matching_order");
});

test("device 2027-01-02 10:43 IST screenshot: expired 09:33 order never takes 10:39 credit, newest 10:38 confirms", async () => {
  const { db, call, createOrder, orderRow } = await setup();
  const oldOrder = await createOrder(100);
  const current = await createOrder(100);
  // Production storage formats: stage-1 orders store created_at/expires_at
  // as SQLite datetime('now') UTC-naive "YYYY-MM-DD HH:MM:SS" (no T, no Z),
  // while the phone sends observed_at as an ISO-Z Instant. IST = UTC+05:30.
  // Old: created 09:33 IST, expired 10:03 IST. Current: created 10:38 IST,
  // expires 11:08 IST. Credit observed 10:39 IST, no UTR.
  const setTimes = (id, created, expires) => db.sqlite.prepare(
    "UPDATE owner_orders SET status='pending', created_at=?, expires_at=? WHERE id=?"
  ).run(created, expires, id);
  setTimes(oldOrder.id, "2027-01-02 04:03:00", "2027-01-02 04:33:00");
  setTimes(current.id, "2027-01-02 05:08:00", "2027-01-02 05:38:00");
  const res = await call("/api/v1/owner/local-proof/evidence", {
    method: "POST",
    body: { amount_minor: 100, utr: "", app_package: "indwin.c3.shareapp",
      app_label: "Slice", observed_at: "2027-01-02T05:09:00.000Z",
      source: "notification_listener", auto_confirm: true, test: false,
      bank_verified: false }
  });
  assert.equal(res.data.outcome, "auto_confirmed", JSON.stringify(res.data));
  assert.equal(res.data.order_id, current.id,
    "10:39 credit must confirm the 10:38 order, not the expired 09:33 order");
  assert.equal(orderRow(current.id).status, "confirmed");
  assert.equal(orderRow(current.id).bank_verified, 0);
  // Expired old order is untouched: never confirmed, never observed.
  assert.equal(orderRow(oldOrder.id).status, "pending");
  assert.equal(orderRow(oldOrder.id).confirmation_label, null);
  assert.equal(orderRow(oldOrder.id).observed_at, null);
});

test("stale hint + mixed time formats: expired hinted order cannot steal credit from newest live order", async () => {
  const { db, call, createOrder, orderRow } = await setup();
  const oldOrder = await createOrder(100);
  const current = await createOrder(100);
  // Mixed formats in one table: gateway/grace rows are ISO-Z, stage-1 rows
  // are UTC-naive. Text ORDER BY created_at would rank "…T…" above "… …"
  // regardless of the actual instant, so ordering must be by parsed time.
  db.sqlite.prepare(
    "UPDATE owner_orders SET status='pending', created_at=?, expires_at=? WHERE id=?"
  ).run("2027-01-02T04:03:00.000Z", "2027-01-02T04:33:00.000Z", oldOrder.id);
  db.sqlite.prepare(
    "UPDATE owner_orders SET status='pending', created_at=?, expires_at=? WHERE id=?"
  ).run("2027-01-02 05:08:00", "2027-01-02 05:38:00", current.id);
  // Evidence still hints the stale (expired at observed_at) old order, as a
  // viewed-order hint can after the owner created a fresh order.
  const res = await call("/api/v1/owner/local-proof/evidence", {
    method: "POST",
    body: { amount_minor: 100, utr: "", order_id: oldOrder.id,
      app_package: "net.one97.paytm", app_label: "Paytm",
      observed_at: "2027-01-02T05:09:00.000Z",
      source: "notification_listener", auto_confirm: true, test: false,
      bank_verified: false }
  });
  assert.equal(res.data.outcome, "auto_confirmed", JSON.stringify(res.data));
  assert.equal(res.data.order_id, current.id);
  assert.equal(orderRow(current.id).status, "confirmed");
  assert.equal(orderRow(oldOrder.id).status, "pending");
  assert.equal(orderRow(oldOrder.id).confirmation_label, null);
});

test("trusted packages migration: old default without Slice and empty list upgrade to defaults", async () => {
  const { db, call } = await setup();
  db.sqlite.prepare(
    `INSERT INTO owner_settings (id, merchant_id, trusted_notification_packages_json)
     VALUES ('owner', 'owner-singleton', ?)`)
    .run(JSON.stringify([
      "com.google.android.apps.nbu.paisa.user", "com.phonepe.app",
      "net.one97.paytm", "in.org.npci.upiapp"
    ]));
  let settings = await call("/api/v1/owner/master/settings");
  assert.ok(settings.data.settings.trusted_notification_packages.includes("indwin.c3.shareapp"));
  assert.ok(settings.data.settings.trusted_notification_packages.includes("net.one97.paytm"));

  db.sqlite.prepare(
    "UPDATE owner_settings SET trusted_notification_packages_json='[]' WHERE id='owner'").run();
  settings = await call("/api/v1/owner/master/settings");
  assert.ok(settings.data.settings.trusted_notification_packages.includes("indwin.c3.shareapp"));

  // Core packages are ALWAYS trusted (union): a stored customised list
  // omitting Slice must never silently downgrade a Slice credit to
  // observed-only (2027-01-02 13:48 IST failure). Extras are kept; the
  // off switch is auto_confirm_notification_enabled.
  db.sqlite.prepare(
    "UPDATE owner_settings SET trusted_notification_packages_json=? WHERE id='owner'")
    .run(JSON.stringify(["net.one97.paytm", "com.example.bank"]));
  settings = await call("/api/v1/owner/master/settings");
  assert.ok(settings.data.settings.trusted_notification_packages.includes("indwin.c3.shareapp"));
  assert.ok(settings.data.settings.trusted_notification_packages.includes("com.google.android.apps.nbu.paisa.user"));
  assert.ok(settings.data.settings.trusted_notification_packages.includes("com.example.bank"));
});

test("unmatched auto-links a later order; trusted+UTR auto-confirms it", async () => {
  const { call, createOrder, orderRow } = await setup();
  const credit = await call("/api/v1/owner/master/localproof/evidence", {
    method: "POST", body: { source: "localproof_notification", source_package: TRUSTED_PKG,
      amount_minor: 23000, utr: "999999999999" } });
  assert.equal(credit.data.outcome, "unmatched");
  const order = await createOrder(23000);
  assert.equal(order.status, "confirmed");
  assert.equal(order.confirmation_label, "Auto-confirmed Notification matched");
  assert.equal(orderRow(order.id).bank_verified, 0);
  const inbox = await call("/api/v1/owner/master/unmatched?status=linked");
  assert.equal(inbox.data.unmatched.length, 1);
});

test("statement CSV auto-matches and ticks but never auto-confirms", async () => {
  const { call, createOrder, orderRow } = await setup();
  const order = await createOrder(24000);
  // Owner records UTR claim first (pending), then CSV matches by UTR.
  const csv = "date,amount,utr,narration\n" +
    `${new Date().toISOString().slice(0, 10)},240.00,101010101010,UPI credit\n` +
    `${new Date().toISOString().slice(0, 10)},55.00,121212121212,Other credit\n`;
  const res = await call("/api/v1/owner/master/bank-match/import-csv", { method: "POST", body: { csv } });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.matched, 1);
  assert.equal(res.data.unmatched, 1);
  assert.equal(orderRow(order.id).status, "observed_paid");
  const matches = await call("/api/v1/owner/master/bank-match?status=matched");
  assert.equal(matches.data.bank_matches[0].ticked, true);
  assert.equal(matches.data.bank_matches[0].source, "statement_csv");
});

test("signed LocalProof device event auto-confirms via trusted package", async () => {
  const { call, createOrder, orderRow } = await setup();
  const kp = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", kp.publicKey);
  const enrolled = await call("/api/v1/localproof/devices", {
    method: "POST", body: { label: "Owner phone", public_key_jwk: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y } } });
  assert.equal(enrolled.status, 201, JSON.stringify(enrolled.data));
  const order = await createOrder(25000);
  const body = {
    event_uuid: crypto.randomUUID(), source_package: TRUSTED_PKG, parser_version: "1",
    amount_minor: 25000, currency: "INR", observed_at: new Date().toISOString(),
    utr: "131313131313", direction: "credit"
  };
  const raw = JSON.stringify(body);
  const ts = Date.now();
  const nonce = "nonce-" + crypto.randomUUID();
  const sig = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" }, kp.privateKey,
    new TextEncoder().encode(ts + "." + nonce + "." + raw));
  const sigB64 = Buffer.from(sig).toString("base64url");
  const res = await call("/api/v1/localproof/events", {
    method: "POST", auth: false, body: raw,
    headers: { "x-localproof-device": enrolled.data.device_id,
      "x-localproof-timestamp": String(ts), "x-localproof-nonce": nonce,
      "x-localproof-signature": sigB64 } });
  assert.equal(res.status, 202, JSON.stringify(res.data));
  assert.equal(res.data.master_outcome, "auto_confirmed");
  assert.equal(res.data.bank_verified, false);
  assert.equal(orderRow(order.id).status, "confirmed");
  const devices = await call("/api/v1/owner/master/localproof/devices");
  assert.equal(devices.data.devices.length, 1);
  assert.equal(devices.data.auto_confirm_enabled, true);
});

test("orders search/archive/grace/dispute/mismatch-accept/screenshot/tags/customers", async () => {
  const { call, createOrder, orderRow } = await setup();
  const order = await createOrder(26000, { customer_ref: "cust-1", note: "chai stall" });
  const search = await call("/api/v1/owner/orders?search=chai");
  assert.equal(search.data.orders.length, 1);
  assert.equal(search.data.orders[0].checkout_token_hash, undefined);

  const note = await call(`/api/v1/owner/master/orders/${order.id}/dispute-notes`, {
    method: "POST", body: { note: "Payer says paid twice" } });
  assert.equal(note.status, 201);
  const notes = await call(`/api/v1/owner/master/orders/${order.id}/dispute-notes`);
  assert.equal(notes.data.dispute_notes.length, 1);

  // Screenshot: valid 1x1 PNG, state untouched; bad magic rejected.
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=",
    "base64");
  const shot = await call(`/api/v1/owner/master/orders/${order.id}/screenshot`, {
    method: "POST", body: { filename: "proof.png", content_type: "image/png",
      data_base64: png.toString("base64") } });
  assert.equal(shot.status, 201, JSON.stringify(shot.data));
  assert.equal(orderRow(order.id).status, "pending");
  const content = await call(`/api/v1/owner/master/screenshots/${shot.data.screenshot.id}/content`);
  assert.equal(content.headers.get("content-type"), "image/png");
  const bad = await call(`/api/v1/owner/master/orders/${order.id}/screenshot`, {
    method: "POST", body: { content_type: "image/png",
      data_base64: Buffer.from("not an image at all").toString("base64") } });
  assert.equal(bad.status, 415);

  const grace = await call(`/api/v1/owner/master/orders/${order.id}/grace-extend`, {
    method: "POST", body: { minutes: 60 } });
  assert.equal(grace.data.status, "pending");

  const accept = await call(`/api/v1/owner/master/orders/${order.id}/mismatch/accept`, {
    method: "POST", body: { accept: true, note: "amount short by 1 rupee" } });
  assert.equal(accept.data.status, "observed_paid");
  assert.equal(orderRow(order.id).status, "observed_paid");

  await call(`/api/v1/owner/master/orders/${order.id}/tags`, { method: "POST", body: { tag: "stall" } });
  const byTag = await call("/api/v1/owner/orders?tag=stall");
  assert.equal(byTag.data.orders.length, 1);
  assert.equal(byTag.data.orders[0].tags[0].name, "stall");

  // Archive refuses open orders, allows terminal.
  const archOpen = await call(`/api/v1/owner/master/orders/${order.id}/archive`, { method: "POST", body: {} });
  assert.equal(archOpen.status, 409);
  await call(`/api/v1/owner/orders/${order.id}/reject`, { method: "POST", body: { reason: "no" } });
  const arch = await call(`/api/v1/owner/master/orders/${order.id}/archive`, { method: "POST", body: {} });
  assert.equal(arch.data.archived, true);
  const listed = await call("/api/v1/owner/orders");
  assert.equal(listed.data.orders.length, 0);
  const archivedList = await call("/api/v1/owner/orders?archived=true");
  assert.equal(archivedList.data.orders.length, 1);

  // Customers VIP/block; blocked cannot create orders.
  await call("/api/v1/owner/master/customers/cust-1/vip", { method: "POST", body: {} });
  let customers = await call("/api/v1/owner/master/customers");
  assert.equal(customers.data.customers.find((c) => c.customer_ref === "cust-1").is_vip, true);
  await call("/api/v1/owner/master/customers/cust-1/block", { method: "POST", body: { blocked_reason: "fraud" } });
  const blockedOrder = await call("/api/v1/owner/orders", {
    method: "POST", headers: { "idempotency-key": "blocked-1" },
    body: { amount_minor: 10000, customer_ref: "cust-1" } });
  assert.equal(blockedOrder.status, 403);
  assert.equal(blockedOrder.data.code, "customer_blocked");
  customers = await call("/api/v1/owner/master/customers?blocked=true");
  assert.equal(customers.data.customers.length, 1);
});

test("money analytics, expenses, refunds, export CSV/PDF", async () => {
  const { call, createOrder } = await setup();
  const order = await createOrder(30000);
  await call("/api/v1/owner/master/localproof/evidence", {
    method: "POST", body: { source: "localproof_notification", source_package: TRUSTED_PKG,
      amount_minor: 30000, utr: "141414141414" } });
  const expense = await call("/api/v1/owner/master/expenses", {
    method: "POST", body: { title: "Data pack", category: "ops", amount_minor: 5000 } });
  assert.equal(expense.status, 201);
  const patched = await call(`/api/v1/owner/master/expenses/${expense.data.expense.id}`, {
    method: "PATCH", body: { amount_minor: 6000 } });
  assert.equal(patched.data.expense.amount_minor, 6000);
  const refund = await call("/api/v1/owner/master/refunds", {
    method: "POST", body: { order_id: order.id, amount_minor: 2000, reason: "partial" } });
  assert.equal(refund.status, 201);
  assert.match(refund.data.note, /never moves money/);
  const tooBig = await call("/api/v1/owner/master/refunds", {
    method: "POST", body: { order_id: order.id, amount_minor: 99999 } });
  assert.equal(tooBig.status, 422);

  const analytics = await call("/api/v1/owner/master/money/analytics");
  assert.equal(analytics.data.confirmed_minor, 30000);
  assert.equal(analytics.data.avg_ticket_minor, 30000);
  assert.equal(analytics.data.expenses_minor, 6000);
  assert.equal(analytics.data.net_minor, 30000 - 6000 - 2000);
  assert.ok(analytics.data.peak_hour_ist);
  assert.ok(analytics.data.app_breakdown.length >= 1);

  const csv = await call("/api/v1/owner/master/export.csv?type=orders");
  assert.match(csv.headers.get("content-type"), /text\/csv/);
  assert.match(csv.text, /reference,status/);
  assert.match(csv.text, /Auto-confirmed Notification matched/);
  const pdf = await call("/api/v1/owner/master/export.pdf?type=orders");
  assert.match(pdf.headers.get("content-type"), /application\/pdf/);
  assert.ok(pdf.text.startsWith("%PDF-1.4"));
});

test("links upgrade, multi-UPI switch reset, branding/receipt, caps sync", async () => {
  const { db, call, createOrder } = await setup();
  const link = await call("/api/v1/owner/payment-links", {
    method: "POST", headers: { "idempotency-key": "link-1" },
    body: { amount_minor: 10000, max_uses: 2, expiry_minutes: 60, label: "Stall" } });
  assert.equal(link.status, 201, JSON.stringify(link.data));
  const linkId = link.data.payment_link.id;
  const patched = await call(`/api/v1/owner/master/payment-links/${linkId}`, {
    method: "PATCH", body: { max_uses: 5, expiry_minutes: 120 } });
  assert.equal(patched.data.payment_link.max_uses, 5);
  const deleted = await call(`/api/v1/owner/master/payment-links/${linkId}`, { method: "DELETE" });
  assert.equal(deleted.data.deleted, true);

  const account = await call("/api/v1/owner/master/upi-accounts", {
    method: "POST", body: { label: "Second", upi_id: "second@upi", payee_name: "Second Owner" } });
  assert.equal(account.status, 201);
  const noConfirm = await call(`/api/v1/owner/master/upi-accounts/${account.data.upi_account.id}/activate`, {
    method: "POST", body: {} });
  assert.equal(noConfirm.status, 400);
  const switched = await call(`/api/v1/owner/master/upi-accounts/${account.data.upi_account.id}/activate`, {
    method: "POST", body: { confirm_collection_reset: true } });
  assert.equal(switched.data.collection_enabled, false);
  assert.equal(switched.data.collection_reset, true);
  const blockedCreate = await call("/api/v1/owner/orders", {
    method: "POST", headers: { "idempotency-key": "after-switch" }, body: { amount_minor: 10000 } });
  assert.equal(blockedCreate.status, 409);
  const reconfirmed = await call("/api/v1/owner/master/upi-accounts/confirm-collection", {
    method: "POST", body: { attestation: true } });
  assert.equal(reconfirmed.data.collection_enabled, true);
  const order = await createOrder(10000);
  assert.equal(order.upi_id, "second@upi");

  await call("/api/v1/owner/master/settings", { method: "PATCH", body: {
    daily_cap_minor: 500000, monthly_cap_minor: 5000000,
    branding: { headline: "Fresh chai, pay here", accent_color: "#A6E22E" },
    receipt_template: "Receipt {reference} Rs {amount} {label}" } });
  const profile = db.sqlite.prepare("SELECT daily_cap_minor FROM owner_profile WHERE id='owner'").get();
  assert.equal(profile.daily_cap_minor, 500000);
  const receipt = await call(`/api/v1/owner/master/receipt/${order.id}`);
  assert.match(receipt.data.receipt_text, /Receipt PNX/);
});

test("telegram token encrypted/never returned and sends on observed+confirmed", async () => {
  const { db, call, createOrder } = await setup();
  const sent = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    sent.push({ url: String(url), body: JSON.parse(options.body) });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
  try {
    const cfg = await call("/api/v1/owner/master/telegram", {
      method: "PUT", body: { bot_token: "123456789:AAEtesttoken_testtoken_testtoken12", chat_id: "42424242", enabled: true } });
    assert.equal(cfg.data.configured, true);
    assert.equal(JSON.stringify(cfg.data).includes("AAEtesttoken"), false);
    const stored = db.sqlite.prepare("SELECT bot_token_encrypted FROM owner_telegram_config WHERE id='owner'").get();
    assert.ok(stored.bot_token_encrypted);
    assert.equal(stored.bot_token_encrypted.includes("AAEtesttoken"), false);
    const view = await call("/api/v1/owner/master/telegram");
    assert.equal(view.data.telegram.token_configured, true);
    assert.equal(JSON.stringify(view.data).includes("AAEtesttoken"), false);

    const order = await createOrder(31000);
    await call("/api/v1/owner/master/localproof/evidence", {
      method: "POST", body: { source: "sms", amount_minor: 31000, utr: "151515151515" } });
    assert.ok(sent.some((m) => /observed/.test(m.body.text)));
    await call(`/api/v1/owner/orders/${order.id}/confirm`, {
      method: "POST", body: { attestation: true } });
    assert.ok(sent.some((m) => /confirmed/.test(m.body.text) && /Bank verified: No/.test(m.body.text)));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("hmac tester, webhook logs+retry, api logs, idempotency redaction, playground, diagnostics, parser, sweep, ping", async () => {
  const { call, createOrder } = await setup();
  const ping = await call("/api/v1/owner/master/health/ping");
  assert.equal(ping.data.ok, true);
  assert.ok(Number.isFinite(ping.data.latency_ms));

  const message = "order-1.confirmed.1700000000";
  const expected = createHmac("sha256", "whsec_test").update(message).digest("hex");
  const hmac = await call("/api/v1/owner/master/hmac/test", {
    method: "POST", body: { secret: "whsec_test", message, signature: expected } });
  assert.equal(hmac.data.valid, true);
  assert.equal(hmac.data.signature, expected);

  // Gateway app + webhook, auto-confirm fires webhook, logs + retry work.
  const app = await call("/api/v1/owner/gateway/apps", { method: "POST", body: { name: "Stall app" } });
  const appId = app.data.app.id;
  const hook = await call(`/api/v1/owner/gateway/apps/${appId}/webhook`, {
    method: "PUT", body: { mode: "live", url: "https://example.test/hook" } });
  assert.equal(hook.status, 201, JSON.stringify(hook.data));
  const key = await call(`/api/v1/owner/gateway/apps/${appId}/keys`, {
    method: "POST", body: { kind: "secret", mode: "live" } });
  const deliveries = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    deliveries.push({ url: String(url), headers: options.headers, body: options.body });
    return new Response("ok", { status: 200 });
  };
  try {
    const gwOrder = await call("/api/v1/gateway/orders", {
      method: "POST", auth: false,
      headers: { authorization: "Bearer " + key.data.api_key, "idempotency-key": "gw-master-1" },
      body: { amount_minor: 32000, receipt: "rcpt-master-1" } });
    assert.equal(gwOrder.status, 201, JSON.stringify(gwOrder.data));
    const evidence = await call("/api/v1/owner/master/localproof/evidence", {
      method: "POST", body: { source: "localproof_notification", source_package: TRUSTED_PKG,
        amount_minor: 32000, utr: "161616161616" } });
    assert.equal(evidence.data.outcome, "auto_confirmed");
    assert.equal(deliveries.length, 1);
    assert.match(deliveries[0].headers["x-paynex-signature"], /^t=\d+,v1=[a-f0-9]{64}$/);
    const logs = await call("/api/v1/owner/master/webhook-logs");
    assert.equal(logs.data.webhook_logs.length, 1);
    assert.equal(logs.data.webhook_logs[0].status, "delivered");
    const retry = await call(
      `/api/v1/owner/master/webhook-logs/${logs.data.webhook_logs[0].delivery_id}/retry`,
      { method: "POST", body: {} });
    assert.equal(retry.data.already_delivered, true);
  } finally {
    globalThis.fetch = originalFetch;
  }

  const apiLogs = await call("/api/v1/owner/master/api-logs");
  assert.ok(apiLogs.data.api_logs.length > 0);
  const idem = await call("/api/v1/owner/master/idempotency");
  assert.ok(idem.data.idempotency_keys.length > 0);
  assert.equal(JSON.stringify(idem.data).includes("sk_live_"), false);

  const playground = await call("/api/v1/owner/master/playground", {
    method: "POST", body: { method: "GET", path: "/api/v1/owner/profile" } });
  assert.equal(playground.data.status, 200);
  assert.equal(playground.data.response.upi_id, "owner@upi");
  const denied = await call("/api/v1/owner/master/playground", {
    method: "POST", body: { method: "GET", path: "/api/v1/gateway/orders" } });
  assert.equal(denied.status, 403);

  await call("/api/v1/owner/master/diagnostics", {
    method: "POST", body: { level: "error", event: "app_crash", message: "boom",
      context: { access_token: "should-not-store", screen: "home" } } });
  const diagnostics = await call("/api/v1/owner/master/diagnostics");
  assert.equal(diagnostics.data.diagnostics[0].context.access_token, "[redacted]");

  const rule = await call("/api/v1/owner/master/parser-rules", {
    method: "POST", body: { name: "Bank app", source_package: "com.bank.app", trusted: true,
      amount_regex: "Rs\\.?\\s*([0-9,]+(?:\\.[0-9]{1,2})?)", utr_regex: "UTR[:\\s]*([A-Za-z0-9]{8,30})" } });
  assert.equal(rule.status, 201);
  const parsed = await call("/api/v1/owner/master/parser-rules/test", {
    method: "POST", body: { source_package: "com.bank.app",
      text: "Rs. 123.45 credited. UTR: 171717171717" } });
  assert.equal(parsed.data.amount_minor, 12345);
  assert.equal(parsed.data.stored, false);
  // Trusted parser-rule package can auto-confirm too.
  const bankOrder = await createOrder(33000);
  const bankEvidence = await call("/api/v1/owner/master/localproof/evidence", {
    method: "POST", body: { source: "localproof_notification", source_package: "com.bank.app",
      amount_minor: 33000, utr: "181818181818" } });
  assert.equal(bankEvidence.data.outcome, "auto_confirmed");
  void bankOrder;

  await createOrder(34000);
  const sweep = await call("/api/v1/owner/master/sweep/run", { method: "POST", body: {} });
  assert.ok(sweep.data.pending_orders >= 1);
  const reminders = await call("/api/v1/owner/master/sweep/reminders");
  assert.ok(reminders.data.reminders.length >= 1);
  const ack = await call(
    `/api/v1/owner/master/sweep/reminders/${reminders.data.reminders[0].id}/acknowledge`,
    { method: "POST", body: { note: "seen" } });
  assert.equal(ack.data.acknowledged, true);
});

test("Android alias routes: collection/pause, verify-utr, local-proof evidence, profile extras, sandbox, ledger entries", async () => {
  const { call, createOrder, orderRow } = await setup();
  const paused = await call("/api/v1/owner/collection/pause", { method: "POST", body: { paused: true } });
  assert.equal(paused.data.paused, true);
  await call("/api/v1/owner/collection/pause", { method: "POST", body: { paused: false } });

  // Profile extras: paise_mode unique_offset + auto_confirm + branding + caps.
  const profile = await call("/api/v1/owner/profile", { method: "PATCH", body: {
    upi_id: "owner@upi", payee_name: "Example Owner",
    paise_mode: "unique_offset", auto_confirm: true,
    checkout_brand_name: "Stall", checkout_brand_color: "#A6E22E",
    checkout_message: "Pay here", daily_cap_minor: 900000, monthly_cap_minor: 9000000 } });
  assert.equal(profile.status, 200, JSON.stringify(profile.data));
  const settings = await call("/api/v1/owner/master/settings");
  assert.equal(settings.data.settings.paise_offset_enabled, true);
  assert.equal(settings.data.settings.branding.headline, "Pay here");
  assert.equal(settings.data.settings.daily_cap_minor, 900000);
  await call("/api/v1/owner/profile", { method: "PATCH", body: {
    upi_id: "owner@upi", payee_name: "Example Owner", paise_mode: "exact" } });

  const order = await createOrder(35000);
  const evidence = await call("/api/v1/owner/local-proof/evidence", {
    method: "POST", body: { amount_minor: 35000, utr: "191919191919",
      app_package: TRUSTED_PKG, app_label: "Google Pay",
      observed_at: new Date().toISOString(), source: "notification_listener",
      auto_confirm: true, test: false, bank_verified: false } });
  assert.equal(evidence.data.outcome, "auto_confirmed", JSON.stringify(evidence.data));
  assert.equal(evidence.data.auto_confirmed, true);
  assert.equal(evidence.data.status, "confirmed");
  assert.equal(orderRow(order.id).status, "confirmed");

  const verify = await call("/api/v1/owner/verify-utr", { method: "POST", body: { utr: "191919191919" } });
  assert.equal(verify.data.found, true);
  assert.equal(verify.data.status, "confirmed");
  assert.equal(verify.data.bank_verified, false);
  const missing = await call("/api/v1/owner/verify-utr", { method: "POST", body: { utr: "202020202020" } });
  assert.equal(missing.data.found, false);

  const status = await call("/api/v1/owner/local-proof/status");
  assert.equal(status.data.auto_confirm_enabled, true);
  const devices = await call("/api/v1/owner/devices");
  assert.ok(Array.isArray(devices.data.devices));
  const idem = await call("/api/v1/owner/developer/idempotency");
  assert.ok(Array.isArray(idem.data.idempotency_keys));
  const hookLogs = await call("/api/v1/owner/gateway/webhook-logs");
  assert.equal(hookLogs.status, 200);
  assert.ok(Array.isArray(hookLogs.data.webhook_logs));

  const sandbox = await call("/api/v1/owner/sandbox", { method: "POST", body: { enabled: true } });
  assert.equal(sandbox.data.sandbox_mode, true);
  const entry = await call("/api/v1/owner/ledger/entries", {
    method: "POST", body: { kind: "expense", amount_minor: 1500, direction: "debit",
      note: "Tea", tags: ["food"] } });
  assert.equal(entry.status, 201);
  const tick = await call(`/api/v1/owner/ledger/entries/${entry.data.entry.id}`, {
    method: "PATCH", body: { bank_matched: true } });
  assert.equal(tick.data.bank_matched, true);

  const telegram = await call("/api/v1/owner/telegram/notify", {
    method: "POST", body: { chat_id: "1", event: "auto_confirmed", message: "hi" } });
  assert.equal(telegram.status, 409);
  assert.equal(telegram.data.reason, "not_configured");

  // Order action aliases.
  const other = await createOrder(36000);
  const extended = await call(`/api/v1/owner/orders/${other.id}/extend`, {
    method: "POST", body: { minutes: 15 } });
  assert.equal(extended.data.status, "pending");
  const dispute = await call(`/api/v1/owner/orders/${other.id}/dispute`, {
    method: "POST", body: { note: "alias dispute" } });
  assert.equal(dispute.status, 201);
  const flags = await call("/api/v1/owner/customers/cust-alias/flags", {
    method: "POST", body: { vip: true, blocked: false } });
  assert.equal(flags.data.customer.is_vip, true);
});

test("checker fixes: test-mode owner order, link extend_minutes, ledger-entry bank tick, dashboard counts", async () => {
  const { db, call, createOrder, orderRow } = await setup();
  // Android sandbox creates mode=test orders: never live, never ledger/caps,
  // and pause does not block them.
  await call("/api/v1/owner/master/pause", { method: "POST", body: { paused: true } });
  const testOrder = await createOrder(12000, { mode: "test" });
  assert.equal(testOrder.mode, "test");
  assert.equal(orderRow(testOrder.id).mode, "test");
  const badMode = await call("/api/v1/owner/orders", {
    method: "POST", headers: { "idempotency-key": "bad-mode-1" },
    body: { amount_minor: 12000, mode: "staging" } });
  assert.equal(badMode.status, 400);
  await call("/api/v1/owner/master/pause", { method: "POST", body: { paused: false } });
  const confirmTest = await call(`/api/v1/owner/orders/${testOrder.id}/confirm`, {
    method: "POST", body: { attestation: true } });
  assert.equal(confirmTest.data.mode, "test");
  assert.equal(db.sqlite.prepare(
    "SELECT COUNT(*) AS c FROM owner_ledger_entries WHERE order_id=?").get(testOrder.id).c, 0);

  // Payment-link upgrade alias extend_minutes actually moves expiry.
  const link = await call("/api/v1/owner/payment-links", {
    method: "POST", headers: { "idempotency-key": "link-ext-1" },
    body: { amount_minor: 15000, label: "Tea", expiry_minutes: 60 } });
  assert.equal(link.status, 201, JSON.stringify(link.data));
  const linkId = link.data.payment_link.id;
  const before = db.sqlite.prepare("SELECT expires_at FROM owner_payment_links WHERE id=?").get(linkId).expires_at;
  const upgraded = await call(`/api/v1/owner/payment-links/${linkId}`, {
    method: "PATCH", body: { extend_minutes: 1440, max_uses: 5 } });
  assert.equal(upgraded.status, 200, JSON.stringify(upgraded.data));
  const after = db.sqlite.prepare("SELECT expires_at,max_uses FROM owner_payment_links WHERE id=?").get(linkId);
  assert.ok(Date.parse(after.expires_at) > Date.parse(before) + 23 * 3600 * 1000);
  assert.equal(after.max_uses, 5);

  // Bank-match tick on a real collection ledger entry records a bank match.
  const live = await createOrder(18000);
  await call(`/api/v1/owner/orders/${live.id}/confirm`, {
    method: "POST", body: { attestation: true } });
  const ledger = db.sqlite.prepare(
    "SELECT id FROM owner_ledger_entries WHERE order_id=?").get(live.id);
  const tick = await call(`/api/v1/owner/ledger/entries/${ledger.id}`, {
    method: "PATCH", body: { bank_matched: true } });
  assert.equal(tick.data.found, true);
  assert.equal(db.sqlite.prepare(
    "SELECT COUNT(*) AS c FROM owner_bank_matches WHERE order_id=? AND status='matched'").get(live.id).c, 1);

  // Dashboard exposes the counts Android reads; test orders stay excluded.
  const stats = await call("/api/v1/owner/dashboard/stats");
  assert.equal(stats.data.confirmed_today_count, 1);
  assert.equal(stats.data.auto_confirmed_today_count, 0);
  assert.equal(typeof stats.data.expired_count, "number");
  assert.equal(typeof stats.data.rejected_count, "number");
  assert.ok("confirmation_source" in stats.data.recent_orders[0]);
});

test("13:48 IST regression: Slice+Paytm Rs1, multiple pending, newest (expiry +59m) confirms once, exact resend deduped", async () => {
  const { db, call, createOrder, orderRow } = await setup();
  const older = await createOrder(100);
  const newest = await createOrder(100);
  const now = Date.now();
  const setTimes = (id, createdMs, expiresMs) => db.sqlite.prepare(
    "UPDATE owner_orders SET created_at=?, expires_at=? WHERE id=?")
    .run(new Date(createdMs).toISOString(), new Date(expiresMs).toISOString(), id);
  setTimes(older.id, now - 30 * 60 * 1000, now + 30 * 60 * 1000);
  // Paid 13:48, order expiry 14:47: created ~13:47, live at observed.
  setTimes(newest.id, now - 60 * 1000, now + 59 * 60 * 1000);
  // Exact Android payloads for: Slice "You've got ₹1 from MRINMOY KUMAR
  // DAS in your slice bank a/c xx8753. Avl. Bal..." and Paytm "Received
  // ₹1 from Mrinmoy Kuma... Deposited in your Slice Small Finance Bank
  // Ltd - 8753" (both parse to 100 paise, no UTR; parser tests cover text).
  const sliceBody = { amount_minor: 100, utr: "", app_package: "indwin.c3.shareapp",
    app_label: "Slice", observed_at: new Date(now).toISOString(),
    source: "notification_listener", auto_confirm: true, test: false, bank_verified: false };
  const slice = await call("/api/v1/owner/local-proof/evidence", { method: "POST", body: sliceBody });
  assert.equal(slice.data.outcome, "auto_confirmed", JSON.stringify(slice.data));
  assert.equal(slice.data.order_id, newest.id);
  const paytm = await call("/api/v1/owner/local-proof/evidence", { method: "POST",
    body: { ...sliceBody, app_package: "net.one97.paytm", app_label: "Paytm",
      observed_at: new Date(now + 45 * 1000).toISOString() } });
  assert.equal(paytm.data.outcome, "duplicate_notification", JSON.stringify(paytm.data));
  // Listener rescan after process death re-sends the exact Slice
  // notification: idempotent, must not confirm the older Rs1 order.
  const resend = await call("/api/v1/owner/local-proof/evidence", { method: "POST", body: sliceBody });
  assert.equal(resend.data.outcome, "duplicate_notification", JSON.stringify(resend.data));
  assert.equal(resend.data.reason, "exact_notification_resend");
  assert.equal(orderRow(newest.id).status, "confirmed");
  assert.equal(orderRow(older.id).status, "pending");
  assert.equal(db.sqlite.prepare(
    "SELECT COUNT(*) AS c FROM owner_orders WHERE status='confirmed'").get().c, 1);
});

test("reconcile self-heal: open Slice+Paytm unmatched pair auto-links newest live order, one confirm", async () => {
  const { db, call, orderRow } = await setup();
  const now = Date.now();
  // Credits arrive while no order is visible to the server -> unmatched.
  for (const [pkg, label, off] of [["indwin.c3.shareapp", "Slice", 0],
      ["net.one97.paytm", "Paytm", 60 * 1000]]) {
    const res = await call("/api/v1/owner/local-proof/evidence", { method: "POST",
      body: { amount_minor: 100, utr: "", app_package: pkg, app_label: label,
        observed_at: new Date(now - 10 * 60 * 1000 + off).toISOString(),
        source: "notification_listener", auto_confirm: true, test: false } });
    assert.equal(res.data.outcome, "unmatched", JSON.stringify(res.data));
    assert.equal(res.data.reason, "no_matching_order");
  }
  // The live order (created before the credit, expiry after it) exists
  // by the time the owner opens the app / the worker runs reconcile.
  db.sqlite.prepare(
    `INSERT INTO owner_orders (id,merchant_id,reference,upi_id,payee_name,base_amount_minor,
       offset_paise,payable_amount_minor,status,created_at,expires_at,mode)
     VALUES ('order-reconcile-1','owner-singleton','PNXREC1','owner@upi','Example Owner',
       100,0,100,'pending',?,?, 'live')`)
    .run(new Date(now - 11 * 60 * 1000).toISOString(),
         new Date(now + 49 * 60 * 1000).toISOString());
  const rec = await call("/api/v1/owner/local-proof/reconcile", { method: "POST", body: {} });
  assert.equal(rec.status, 200, JSON.stringify(rec.data));
  assert.equal(rec.data.confirmed.length, 1, JSON.stringify(rec.data));
  assert.equal(rec.data.confirmed[0].order_id, "order-reconcile-1");
  assert.equal(orderRow("order-reconcile-1").status, "confirmed");
  assert.equal(orderRow("order-reconcile-1").bank_verified, 0);
  assert.equal(db.sqlite.prepare(
    "SELECT COUNT(*) AS c FROM owner_unmatched_credits WHERE status='open'").get().c, 0,
    "both cross-app reports link to the same order");
  // Idempotent second run.
  const again = await call("/api/v1/owner/local-proof/reconcile", { method: "POST", body: {} });
  assert.equal(again.data.confirmed.length, 0);
});

test("reconcile upgrades observed_paid trusted evidence and reports still-open reasons", async () => {
  const { call, createOrder, orderRow } = await setup();
  await call("/api/v1/owner/master/settings", {
    method: "PATCH", body: { auto_confirm_notification_enabled: false } });
  const order = await createOrder(500);
  const ev = await call("/api/v1/owner/local-proof/evidence", { method: "POST",
    body: { amount_minor: 500, utr: "", app_package: "indwin.c3.shareapp",
      app_label: "Slice", observed_at: new Date().toISOString(),
      source: "notification_listener", auto_confirm: true, test: false } });
  assert.equal(ev.data.outcome, "observed", JSON.stringify(ev.data));
  assert.equal(ev.data.reason, "auto_confirm_off");
  assert.equal(orderRow(order.id).status, "observed_paid");
  // Owner turns auto-confirm back on; next app-open reconcile confirms.
  await call("/api/v1/owner/master/settings", {
    method: "PATCH", body: { auto_confirm_notification_enabled: true } });
  const orphan = await call("/api/v1/owner/local-proof/evidence", { method: "POST",
    body: { amount_minor: 777, utr: "", app_package: "net.one97.paytm",
      app_label: "Paytm", observed_at: new Date().toISOString(),
      source: "notification_listener", auto_confirm: true, test: false } });
  assert.equal(orphan.data.outcome, "unmatched");
  const rec = await call("/api/v1/owner/local-proof/reconcile", { method: "POST", body: {} });
  assert.equal(orderRow(order.id).status, "confirmed", JSON.stringify(rec.data));
  assert.ok(rec.data.confirmed.some((c) => c.order_id === order.id));
  assert.ok(rec.data.still_open.some((c) =>
    c.amount_minor === 777 && c.reason === "no_live_exact_amount_order"),
    JSON.stringify(rec.data.still_open));
  // GET unmatched also self-heals and stays readable.
  const list = await call("/api/v1/owner/unmatched");
  assert.equal(list.status, 200);
  assert.ok(Array.isArray(list.data.unmatched));
});
