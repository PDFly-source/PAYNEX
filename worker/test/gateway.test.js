import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHmac } from "node:crypto";
import { handleNativeOwnerAuthRequest } from "../src/native-owner-auth.js";

/**
 * PAYNEX gateway contract tests (Stage 15).
 *
 * Backend under test: worker/src/gateway.js exporting
 *   handleGatewayRequest(request, env, origin, json)
 * Contract:
 *   Owner (native owner session):
 *     POST/GET /api/v1/owner/gateway/apps
 *     POST/GET /api/v1/owner/gateway/apps/:id/keys   {kind, mode} -> {api_key} shown once
 *     POST     /api/v1/owner/gateway/keys/:keyId/revoke
 *     POST     /api/v1/owner/gateway/keys/:keyId/rotate -> {api_key} shown once
 *     PUT      /api/v1/owner/gateway/apps/:id/webhook {mode, url} -> {webhook_secret} shown once
 *   Gateway API keys (Authorization: Bearer <key> and/or x-api-key):
 *     POST /api/v1/gateway/orders  (secret only; Idempotency-Key required)
 *          {amount_minor, receipt, return_url} -> 201 {checkout_url: .../c/<token>}
 *          publishable key -> 403
 *     GET  /api/v1/gateway/orders/:id   own app+mode only, else 404
 *     POST /api/v1/gateway/orders/:id/confirm  publishable -> 403
 *     POST /api/v1/gateway/verify-signature {order_id, status, timestamp, signature}
 *          signature = hex HMAC-SHA256(webhook_secret, `${order_id}.${status}.${timestamp}`)
 *   Checkout:
 *     GET /c/:token  HTML with QR <svg>, "Copy UPI" and payer guidance;
 *     test-mode checkout is marked TEST and contains no upi:// intent.
 *
 * Harness mirrors test/stage1-rebuild.test.js: real in-memory SQLite behind a
 * D1-shaped adapter (prepare/bind/first/all/run with meta.changes, batch in a
 * transaction), real migrations, owner session seeded through the real native
 * owner admin-key sign-in.
 */

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const readMigration = (name) => readFileSync(join(ROOT, "migrations", name), "utf8");

let gatewayModule = null;
let gatewayImportError = null;
try {
  gatewayModule = await import("../src/gateway.js");
} catch (err) {
  gatewayImportError = err;
}
const handleGatewayRequest =
  gatewayModule?.handleGatewayRequest ||
  gatewayModule?.default?.handleGatewayRequest ||
  (typeof gatewayModule?.default === "function" ? gatewayModule.default : null);

function requireGateway() {
  assert.ok(
    handleGatewayRequest,
    "worker/src/gateway.js must export handleGatewayRequest(request, env, origin, json)" +
      (gatewayImportError ? ` (import failed: ${gatewayImportError.message})` : "")
  );
  return handleGatewayRequest;
}

function createRealSqliteD1() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS merchants (id TEXT PRIMARY KEY, status TEXT DEFAULT 'active');
    CREATE TABLE IF NOT EXISTS transactions (id TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY, merchant_id TEXT, actor TEXT, action TEXT,
      resource_type TEXT, resource_id TEXT, metadata_json TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS rate_limits (
      key TEXT PRIMARY KEY, window_started_at INTEGER NOT NULL, request_count INTEGER NOT NULL
    );
  `);
  // Same migration set/order as stage1-rebuild.test.js.
  for (const name of [
    "0028_localproof_device_observation.sql",
    "0037_native_owner_sessions.sql",
    "0039_owner_profile_singleton.sql",
    "0020_v2_double_entry_ledger.sql",
    "0040_personal_utr_uniqueness.sql",
    "0041_ledger_entries_stage1.sql",
    "0042_stage1_links_and_checkout.sql",
    "0043_owner_ledger_entries_and_backfill.sql"
  ]) {
    sqlite.exec(readMigration(name));
  }
  // Gateway migration(s): apply every 0044*.sql present at run time.
  const gatewayMigrations = readdirSync(join(ROOT, "migrations"))
    .filter((name) => /^0044.*\.sql$/.test(name))
    .sort();
  for (const name of gatewayMigrations) sqlite.exec(readMigration(name));

  const normalizeBindings = (args) => args.map((v) => (v === undefined ? null : v));
  return {
    sqlite,
    gatewayMigrations,
    prepare(sql) {
      let bound = [];
      const stmt = {
        bind(...args) { bound = normalizeBindings(args); return stmt; },
        async first() {
          const row = sqlite.prepare(sql).get(...bound);
          return row === undefined ? null : row;
        },
        async all() {
          return { results: sqlite.prepare(sql).all(...bound) };
        },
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
      } catch (err) {
        sqlite.exec("ROLLBACK");
        throw err;
      }
    }
  };
}

const json = (data, status = 200, origin = "*") =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "access-control-allow-origin": origin }
  });

const BASE = "https://paynex.test";

async function setup() {
  const handler = requireGateway();
  const db = createRealSqliteD1();
  const env = {
    DB: db,
    ADMIN_ACCESS_KEY: "c".repeat(64),
    OWNER_ALLOWLIST_EMAIL: "owner@example.test",
    WEBHOOK_ENCRYPTION_KEY: "test-webhook-encryption-key-material-0123456789",
    BETTER_AUTH_SECRET: "test-better-auth-secret-material-0123456789",
    WEBHOOK_ALLOWED_HOSTS: "example.test",
    ASSETS: { fetch: async () => new Response("ok") }
  };

  // Owner session through the real native owner admin-key sign-in.
  const signIn = await handleNativeOwnerAuthRequest(
    new Request(`${BASE}/api/native/owner/admin-key`, {
      method: "POST",
      body: JSON.stringify({ key: env.ADMIN_ACCESS_KEY })
    }),
    env
  );
  assert.equal(signIn.status, 200, "owner admin-key sign-in must succeed in harness");
  const session = await signIn.json();
  const ownerAuth = { authorization: "Bearer " + session.access_token };

  // Configured owner UPI profile so live checkout can render a real UPI QR.
  db.sqlite.prepare("INSERT OR IGNORE INTO merchants (id, status) VALUES ('owner-singleton','active')").run();
  db.sqlite
    .prepare(
      "INSERT OR REPLACE INTO owner_profile (id, merchant_id, owner_email, upi_id, payee_name, collection_enabled) VALUES ('owner','owner-singleton','owner@example.test','owner@upi','Example Owner',1)"
    )
    .run();

  async function call(path, { method = "GET", headers = {}, body } = {}) {
    const res = await handler(
      new Request(BASE + path, {
        method,
        headers: { "content-type": "application/json", ...headers },
        body: body === undefined ? undefined : JSON.stringify(body)
      }),
      env,
      "*",
      json
    );
    assert.ok(res instanceof Response, `${method} ${path} must return a Response (got ${res})`);
    const textBody = await res.text();
    let parsed = null;
    try { parsed = JSON.parse(textBody); } catch { /* HTML checkout */ }
    return { res, status: res.status, body: parsed, text: textBody };
  }

  const ownerCall = (path, opts = {}) =>
    call(path, { ...opts, headers: { ...ownerAuth, ...(opts.headers || {}) } });
  // Send the API key both ways; the contract does not pin one header name.
  const keyCall = (apiKey, path, opts = {}) =>
    call(path, {
      ...opts,
      headers: { authorization: "Bearer " + apiKey, "x-api-key": apiKey, ...(opts.headers || {}) }
    });

  async function createApp(name = "Gateway Test Shop") {
    const r = await ownerCall("/api/v1/owner/gateway/apps", {
      method: "POST",
      body: { name, allowed_origins: ["https://example.test"], return_urls: ["https://example.test/return"] }
    });
    assert.ok([200, 201].includes(r.status), `create app -> ${r.status}: ${r.text}`);
    const id = r.body?.app?.id || r.body?.id || r.body?.app_id;
    assert.ok(id, `create app response must carry an app id: ${r.text}`);
    return { id, body: r.body };
  }

  async function createKey(appId, kind, mode) {
    const r = await ownerCall(`/api/v1/owner/gateway/apps/${appId}/keys`, {
      method: "POST",
      body: { kind, mode }
    });
    assert.ok([200, 201].includes(r.status), `create ${kind}/${mode} key -> ${r.status}: ${r.text}`);
    const apiKey = r.body?.api_key || r.body?.key?.api_key || r.body?.secret;
    assert.ok(typeof apiKey === "string" && apiKey.length >= 16, `api_key shown once at creation: ${r.text}`);
    const keyId = r.body?.key?.id || r.body?.key_id || r.body?.id;
    return { apiKey, keyId, body: r.body };
  }

  async function createOrder(apiKey, { amount = 500, receipt, idempotencyKey } = {}) {
    return keyCall(apiKey, "/api/v1/gateway/orders", {
      method: "POST",
      headers: { "idempotency-key": idempotencyKey || `idem-${receipt}` },
      body: { amount_minor: amount, receipt, return_url: "https://example.test/return" }
    });
  }

  return { db, env, ownerAuth, call, ownerCall, keyCall, createApp, createKey, createOrder };
}

const orderIdOf = (body) => body?.order?.id || body?.id || body?.order_id;
const checkoutPathOf = (body) => {
  const url = body?.checkout_url || body?.order?.checkout_url || body?.checkoutUrl;
  assert.ok(typeof url === "string" && url.includes("/c/"), `checkout_url with /c/<token> expected: ${JSON.stringify(body)}`);
  return new URL(url, BASE).pathname;
};

function gatewayTables(db) {
  return db.sqlite
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE '%gateway%'")
    .all()
    .map((r) => r.name);
}

function assertPlaintextNotStored(db, plaintext, label) {
  const tables = gatewayTables(db);
  assert.ok(tables.length > 0, "gateway tables must exist (migration 0044 applied?)");
  for (const table of tables) {
    const rows = db.sqlite.prepare(`SELECT * FROM "${table}"`).all();
    for (const row of rows) {
      assert.ok(
        !JSON.stringify(row).includes(plaintext),
        `${label} plaintext must not be stored in ${table}: ${JSON.stringify(row)}`
      );
    }
  }
}

test("gateway module exports handleGatewayRequest and 0044 migration is present", () => {
  requireGateway();
  const db = createRealSqliteD1();
  assert.ok(
    db.gatewayMigrations.length > 0,
    "expected a worker/migrations/0044*.sql gateway migration to apply"
  );
  assert.ok(gatewayTables(db).length > 0, "0044 must create gateway tables");
});

test("owner apps: create + list require owner session; API keys get 403 owner_only lane", async () => {
  const s = await setup();

  const anon = await s.call("/api/v1/owner/gateway/apps");
  assert.ok([401, 403].includes(anon.status), `anonymous owner-apps list -> ${anon.status}`);

  const app = await s.createApp();
  const list = await s.ownerCall("/api/v1/owner/gateway/apps");
  assert.equal(list.status, 200, list.text);
  assert.ok(JSON.stringify(list.body).includes(app.id), "created app appears in owner list");

  const key = await s.createKey(app.id, "secret", "live");
  const keyOnOwnerLane = await s.keyCall(key.apiKey, "/api/v1/owner/gateway/apps");
  assert.equal(keyOnOwnerLane.status, 403, `gateway key on owner lane -> ${keyOnOwnerLane.status}: ${keyOnOwnerLane.text}`);
});

test("key scope: publishable cannot create or confirm orders, secret creates 201 checkout_url", async () => {
  const s = await setup();
  const app = await s.createApp();
  const secret = await s.createKey(app.id, "secret", "live");
  const publishable = await s.createKey(app.id, "publishable", "live");

  const pubCreate = await s.createOrder(publishable.apiKey, { receipt: "rcpt-pub-1" });
  assert.equal(pubCreate.status, 403, `publishable create order -> ${pubCreate.status}: ${pubCreate.text}`);

  const noKey = await s.call("/api/v1/gateway/orders", {
    method: "POST",
    headers: { "idempotency-key": "idem-nokey" },
    body: { amount_minor: 500, receipt: "rcpt-nokey", return_url: "https://example.test/return" }
  });
  assert.ok([401, 403].includes(noKey.status), `missing key -> ${noKey.status}`);

  const badKey = await s.createOrder("sk_live_totally_made_up_key_value_123456", { receipt: "rcpt-bad" });
  assert.ok([401, 403].includes(badKey.status), `unknown key -> ${badKey.status}: ${badKey.text}`);

  const created = await s.createOrder(secret.apiKey, { receipt: "rcpt-live-1" });
  assert.equal(created.status, 201, `secret create order -> ${created.status}: ${created.text}`);
  assert.ok(orderIdOf(created.body), `order id in response: ${created.text}`);
  assert.match(checkoutPathOf(created.body), /^\/c\/[^/]+$/);

  const pubConfirm = await s.keyCall(publishable.apiKey, `/api/v1/gateway/orders/${orderIdOf(created.body)}/confirm`, {
    method: "POST",
    body: {}
  });
  // There is no gateway-key confirm route at all (only the owner confirms);
  // a publishable key must certainly not confirm: 403, or 404 route-not-found,
  // and the order must still be pending afterwards.
  assert.ok([403, 404].includes(pubConfirm.status), `publishable confirm -> ${pubConfirm.status}: ${pubConfirm.text}`);
  const afterPubConfirm = await s.keyCall(secret.apiKey, `/api/v1/gateway/orders/${orderIdOf(created.body)}`);
  assert.equal(afterPubConfirm.body?.order?.status, "pending", "publishable confirm attempt must not confirm the order");

  const zeroAmount = await s.createOrder(secret.apiKey, { amount: 0, receipt: "rcpt-zero" });
  assert.equal(zeroAmount.status, 400, `amount_minor=0 -> ${zeroAmount.status}: ${zeroAmount.text}`);
});

test("order idempotency: replay returns same order, different payload conflicts 409", async () => {
  const s = await setup();
  const app = await s.createApp();
  const secret = await s.createKey(app.id, "secret", "live");

  const first = await s.createOrder(secret.apiKey, { receipt: "rcpt-idem-1", idempotencyKey: "idem-key-1" });
  assert.equal(first.status, 201, first.text);

  const replay = await s.createOrder(secret.apiKey, { receipt: "rcpt-idem-1", idempotencyKey: "idem-key-1" });
  assert.ok([200, 201].includes(replay.status), `replay -> ${replay.status}: ${replay.text}`);
  assert.equal(orderIdOf(replay.body), orderIdOf(first.body), "replay must return the same order");
  assert.equal(checkoutPathOf(replay.body), checkoutPathOf(first.body), "replay must return the same checkout");

  const conflict = await s.createOrder(secret.apiKey, {
    amount: 900,
    receipt: "rcpt-idem-1",
    idempotencyKey: "idem-key-1"
  });
  assert.equal(conflict.status, 409, `same Idempotency-Key, different amount -> ${conflict.status}: ${conflict.text}`);
});

test("cross-app and cross-mode order reads return 404, own app+mode returns the order", async () => {
  const s = await setup();
  const appA = await s.createApp("Shop A");
  const appB = await s.createApp("Shop B");
  const secretA = await s.createKey(appA.id, "secret", "live");
  const secretB = await s.createKey(appB.id, "secret", "live");
  const secretATest = await s.createKey(appA.id, "secret", "test");

  const created = await s.createOrder(secretA.apiKey, { receipt: "rcpt-scope-1" });
  assert.equal(created.status, 201, created.text);
  const orderId = orderIdOf(created.body);

  const own = await s.keyCall(secretA.apiKey, `/api/v1/gateway/orders/${orderId}`);
  assert.equal(own.status, 200, `own order read -> ${own.status}: ${own.text}`);
  assert.equal(orderIdOf(own.body), orderId);

  const crossApp = await s.keyCall(secretB.apiKey, `/api/v1/gateway/orders/${orderId}`);
  assert.equal(crossApp.status, 404, `cross-app order read -> ${crossApp.status}: ${crossApp.text}`);

  const crossMode = await s.keyCall(secretATest.apiKey, `/api/v1/gateway/orders/${orderId}`);
  assert.equal(crossMode.status, 404, `cross-mode (test key, live order) read -> ${crossMode.status}: ${crossMode.text}`);
});

test("revoked key fails; rotated key works and the old key fails", async () => {
  const s = await setup();
  const app = await s.createApp();
  const secret = await s.createKey(app.id, "secret", "live");
  assert.ok(secret.keyId, `key creation must return a key id for revoke/rotate: ${JSON.stringify(secret.body)}`);

  // Rotate first: new api_key shown once, old key dead, new key works.
  const rotated = await s.ownerCall(`/api/v1/owner/gateway/keys/${secret.keyId}/rotate`, {
    method: "POST",
    body: {}
  });
  assert.ok([200, 201].includes(rotated.status), `rotate -> ${rotated.status}: ${rotated.text}`);
  const newKey = rotated.body?.api_key || rotated.body?.key?.api_key;
  assert.ok(typeof newKey === "string" && newKey !== secret.apiKey, `rotate returns a fresh api_key: ${rotated.text}`);
  const newKeyId = rotated.body?.key?.id || rotated.body?.key_id || rotated.body?.id || secret.keyId;

  const oldKeyOrder = await s.createOrder(secret.apiKey, { receipt: "rcpt-old-key" });
  assert.ok([401, 403].includes(oldKeyOrder.status), `pre-rotation key -> ${oldKeyOrder.status}: ${oldKeyOrder.text}`);

  const newKeyOrder = await s.createOrder(newKey, { receipt: "rcpt-new-key" });
  assert.equal(newKeyOrder.status, 201, `rotated key creates order -> ${newKeyOrder.status}: ${newKeyOrder.text}`);

  // Revoke the live key; it must stop working immediately.
  const revoke = await s.ownerCall(`/api/v1/owner/gateway/keys/${newKeyId}/revoke`, {
    method: "POST",
    body: {}
  });
  assert.ok([200, 204].includes(revoke.status), `revoke -> ${revoke.status}: ${revoke.text}`);

  const revokedOrder = await s.createOrder(newKey, { receipt: "rcpt-revoked" });
  assert.ok([401, 403].includes(revokedOrder.status), `revoked key -> ${revokedOrder.status}: ${revokedOrder.text}`);
});

test("secrets are shown once and never stored plaintext (api_key, webhook_secret)", async () => {
  const s = await setup();
  const app = await s.createApp();
  const secret = await s.createKey(app.id, "secret", "live");

  const keysList = await s.ownerCall(`/api/v1/owner/gateway/apps/${app.id}/keys`);
  assert.equal(keysList.status, 200, keysList.text);
  assert.ok(!keysList.text.includes(secret.apiKey), "GET keys must not re-show the api_key plaintext");

  // key_hash column exists, differs from the key, and no gateway row holds plaintext.
  const keyTables = gatewayTables(s.db).filter((t) => /key/.test(t));
  assert.ok(keyTables.length > 0, `expected a gateway keys table, got: ${gatewayTables(s.db).join(",")}`);
  let sawKeyHash = false;
  for (const table of keyTables) {
    const cols = s.db.sqlite.prepare(`PRAGMA table_info("${table}")`).all().map((c) => c.name);
    if (!cols.includes("key_hash")) continue;
    for (const row of s.db.sqlite.prepare(`SELECT * FROM "${table}"`).all()) {
      if (row.key_hash) {
        sawKeyHash = true;
        assert.notEqual(row.key_hash, secret.apiKey, "key_hash must not equal the api_key");
      }
    }
  }
  assert.ok(sawKeyHash, "gateway keys table must store a key_hash");
  assertPlaintextNotStored(s.db, secret.apiKey, "api_key");

  const webhook = await s.ownerCall(`/api/v1/owner/gateway/apps/${app.id}/webhook`, {
    method: "PUT",
    body: { mode: "live", url: "https://example.test/webhook" }
  });
  assert.ok([200, 201].includes(webhook.status), `PUT webhook -> ${webhook.status}: ${webhook.text}`);
  const whsec = webhook.body?.webhook_secret || webhook.body?.secret;
  assert.ok(typeof whsec === "string" && whsec.length >= 16, `webhook_secret shown once: ${webhook.text}`);

  const appsList = await s.ownerCall("/api/v1/owner/gateway/apps");
  assert.ok(!appsList.text.includes(whsec), "GET apps must not re-show the webhook_secret");
  assertPlaintextNotStored(s.db, whsec, "webhook_secret");
});

test("webhook signature: HMAC-SHA256(order_id.status.timestamp) verifies, tampering fails", async () => {
  const s = await setup();
  const app = await s.createApp();
  const secret = await s.createKey(app.id, "secret", "live");

  const webhook = await s.ownerCall(`/api/v1/owner/gateway/apps/${app.id}/webhook`, {
    method: "PUT",
    body: { mode: "live", url: "https://example.test/webhook" }
  });
  assert.ok([200, 201].includes(webhook.status), webhook.text);
  const whsec = webhook.body?.webhook_secret || webhook.body?.secret;
  assert.ok(whsec, webhook.text);

  const created = await s.createOrder(secret.apiKey, { receipt: "rcpt-sig-1" });
  assert.equal(created.status, 201, created.text);
  const orderId = orderIdOf(created.body);
  const status = created.body?.order?.status || created.body?.status || "pending";
  const timestamp = Math.floor(Date.now() / 1000);

  // Expected signature computed independently in the test from the whsec.
  const signature = createHmac("sha256", whsec)
    .update(`${orderId}.${status}.${timestamp}`)
    .digest("hex");

  const ok = await s.keyCall(secret.apiKey, "/api/v1/gateway/verify-signature", {
    method: "POST",
    body: { order_id: orderId, status, timestamp, signature }
  });
  assert.equal(ok.status, 200, `verify-signature -> ${ok.status}: ${ok.text}`);
  assert.ok(
    ok.body?.valid === true || ok.body?.verified === true,
    `valid signature must verify: ${ok.text}`
  );

  const tampered = await s.keyCall(secret.apiKey, "/api/v1/gateway/verify-signature", {
    method: "POST",
    body: { order_id: orderId, status: "confirmed", timestamp, signature }
  });
  assert.ok(
    tampered.body?.valid === false ||
      tampered.body?.verified === false ||
      [400, 401, 403].includes(tampered.status),
    `tampered status must not verify -> ${tampered.status}: ${tampered.text}`
  );
});

test("live checkout HTML has QR svg, Copy UPI and payer guidance", async () => {
  const s = await setup();
  const app = await s.createApp();
  const secret = await s.createKey(app.id, "secret", "live");
  const created = await s.createOrder(secret.apiKey, { receipt: "rcpt-checkout-live" });
  assert.equal(created.status, 201, created.text);

  const page = await s.call(checkoutPathOf(created.body));
  assert.equal(page.status, 200, `checkout page -> ${page.status}`);
  assert.match(page.text, /<svg[\s>]/i, "checkout must embed a QR <svg>");
  assert.match(page.text, /copy upi/i, "checkout must offer Copy UPI");
  assert.match(
    page.text,
    /(scan|upi app|pay with|after paying|do not close)/i,
    "checkout must include payer guidance"
  );
  assert.match(page.text, /upi:\/\//i, "live checkout must carry a real upi:// intent/QR payload");
  // QR-first ordering: Scan QR (save/share) -> copy -> Open UPI App
  // secondary, labelled may-be-blocked with the NPCI notice.
  assert.match(page.text, /1\. Scan QR to pay \(recommended\)/);
  assert.match(page.text, /Save QR image/);
  assert.match(page.text, /Share QR/);
  assert.match(page.text, /Pay to mobile number/);
  assert.match(page.text, /3\. Open UPI App \(may be blocked\)/);
  assert.match(page.text, /NPCI/);
  assert.match(page.text, /not guaranteed/);
  assert.ok(page.text.indexOf("Scan QR to pay") < page.text.indexOf("Copy UPI ID"));
  assert.ok(page.text.indexOf("Copy UPI ID") < page.text.indexOf("Open UPI App (may be blocked)"));
  // pa verbatim "@" in the open intent, never %40.
  assert.doesNotMatch(page.text, /pa=[^"&]*%40/);
});

test("test-mode isolation: test order is mode=test, checkout says TEST with no upi:// intent", async () => {
  const s = await setup();
  const app = await s.createApp();
  const testSecret = await s.createKey(app.id, "secret", "test");
  const liveSecret = await s.createKey(app.id, "secret", "live");

  const created = await s.createOrder(testSecret.apiKey, { receipt: "rcpt-test-1" });
  assert.equal(created.status, 201, `test-mode create -> ${created.status}: ${created.text}`);
  const mode = created.body?.order?.mode || created.body?.mode;
  if (mode !== undefined) assert.equal(mode, "test", `test order mode: ${created.text}`);

  const readBack = await s.keyCall(testSecret.apiKey, `/api/v1/gateway/orders/${orderIdOf(created.body)}`);
  assert.equal(readBack.status, 200, readBack.text);
  const readMode = readBack.body?.order?.mode || readBack.body?.mode;
  if (readMode !== undefined) assert.equal(readMode, "test");

  // A live key must not see the test order.
  const liveRead = await s.keyCall(liveSecret.apiKey, `/api/v1/gateway/orders/${orderIdOf(created.body)}`);
  assert.equal(liveRead.status, 404, `live key reading test order -> ${liveRead.status}: ${liveRead.text}`);

  const page = await s.call(checkoutPathOf(created.body));
  assert.equal(page.status, 200, `test checkout -> ${page.status}`);
  assert.match(page.text, /TEST/, "test checkout must be clearly marked TEST");
  assert.doesNotMatch(page.text, /upi:\/\//i, "test checkout must contain no real upi:// intent");
});
