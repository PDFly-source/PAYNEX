import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import worker from "../src/index.js";
import { handleOwnerStage1Request } from "../src/owner-stage1.js";
import { handleNativeOwnerAuthRequest } from "../src/native-owner-auth.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const readMigration = (name) => readFileSync(join(ROOT, "migrations", name), "utf8");

/**
 * Real SQLite-backed D1 adapter enforcing real UNIQUE indexes, CHECK constraints,
 * INSERT...SELECT, UPDATE...WHERE, and meta.changes.
 */
function createRealSqliteD1({ seedDuplicateObservations = false } = {}) {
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
  sqlite.exec(readMigration("0028_localproof_device_observation.sql"));
  sqlite.exec(readMigration("0037_native_owner_sessions.sql"));
  sqlite.exec(readMigration("0039_owner_profile_singleton.sql"));

  if (seedDuplicateObservations) {
    sqlite.exec(`
      INSERT INTO merchants (id) VALUES ('owner-singleton');
      INSERT INTO localproof_devices (id, merchant_id, public_key_jwk, key_thumbprint, status)
        VALUES ('dev-1', 'owner-singleton', '{}', 'thumb-1', 'active');
      INSERT INTO localproof_observations
        (id, merchant_id, device_id, event_uuid, source, source_package, parser_version, amount_minor, currency, observed_at, utr_hash, canonical_payload_hash, received_at)
      VALUES
        ('obs-1', 'owner-singleton', 'dev-1', 'ev-1', 'android_notification_observation', 'com.upi', '1', 500, 'INR', '2027-01-01T10:00:00Z', 'dup_utr_hash_1', 'c1', '2027-01-01 10:00:00'),
        ('obs-2', 'owner-singleton', 'dev-1', 'ev-2', 'android_notification_observation', 'com.upi', '1', 500, 'INR', '2027-01-01T10:01:00Z', 'dup_utr_hash_1', 'c2', '2027-01-01 10:01:00');
    `);
  }

  sqlite.exec(readMigration("0020_v2_double_entry_ledger.sql"));
  sqlite.exec(readMigration("0040_personal_utr_uniqueness.sql"));
  sqlite.exec(readMigration("0041_ledger_entries_stage1.sql"));
  sqlite.exec(readMigration("0042_stage1_links_and_checkout.sql"));
  sqlite.exec(readMigration("0043_owner_ledger_entries_and_backfill.sql"));

  const normalizeBindings = (args) => args.map((v) => (v === undefined ? null : v));

  return {
    sqlite,
    prepare(sql) {
      let bound = [];
      const stmt = {
        bind(...args) { bound = normalizeBindings(args); return stmt; },
        async first() {
          const compiled = sqlite.prepare(sql);
          const row = compiled.get(...bound);
          return row === undefined ? null : row;
        },
        async all() {
          const compiled = sqlite.prepare(sql);
          return { results: compiled.all(...bound) };
        },
        async run() {
          const compiled = sqlite.prepare(sql);
          const info = compiled.run(...bound);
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
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "access-control-allow-origin": origin } });

async function signAdminIn(env) {
  const res = await handleNativeOwnerAuthRequest(new Request("https://paynex.test/api/native/owner/admin-key", {
    method: "POST",
    body: JSON.stringify({ key: env.ADMIN_ACCESS_KEY })
  }), env);
  assert.equal(res.status, 200);
  return res.json();
}

test("W1 & H2: retired legacy endpoints return 410 Gone and Bearer pn_live_ gets 403 owner_only", async () => {
  const db = createRealSqliteD1();
  const env = { DB: db, ASSETS: { fetch: async () => new Response("ok") } };

  for (const [method, url] of [
    ["GET", "https://paynex.test/api/pay/link123"],
    ["POST", "https://paynex.test/api/pay/link123/initiate"],
    ["POST", "https://paynex.test/api/checkout-sessions"],
    ["POST", "https://paynex.test/api/v1/api-keys"],
    ["POST", "https://paynex.test/api/v1/merchant/upi"],
    ["POST", "https://paynex.test/api/v1/payment-attempts/att1/confirm-direct-upi"],
    ["POST", "https://paynex.test/api/v1/orders"],
    ["POST", "https://paynex.test/api/v1/payment-attempts"],
    ["POST", "https://paynex.test/api/v1/payment-links"]
  ]) {
    const res = await worker.fetch(new Request(url, { method, body: method === "POST" ? "{}" : undefined }), env);
    assert.equal(res.status, 410, `Expected 410 for ${method} ${url}`);
    assert.equal((await res.json()).code, "legacy_endpoint_retired");
  }
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS c FROM owner_orders").get().c, 0);

  // H2: Bearer pn_live_ on personal lane & Stage-1 owner lane must return 403 owner_only (not 401)
  const rPersonal = await worker.fetch(new Request("https://paynex.test/api/v1/personal/orders", {
    headers: { authorization: "Bearer pn_live_1234567890abcdef" }
  }), env);
  assert.equal(rPersonal.status, 403);
  assert.equal((await rPersonal.json()).code, "owner_only");

  const rOwner = await handleOwnerStage1Request(new Request("https://paynex.test/api/v1/owner/profile", {
    headers: { authorization: "Bearer pn_live_1234567890abcdef" }
  }), env, "*", json);
  assert.equal(rOwner.status, 403);
  assert.equal((await rOwner.json()).code, "owner_only");
});

test("H3: migration 0040 quarantines duplicate (merchant_id, utr_hash) observations before unique index creation", () => {
  const db = createRealSqliteD1({ seedDuplicateObservations: true });
  const quarantined = db.sqlite.prepare("SELECT * FROM utr_quarantine").all();
  assert.equal(quarantined.length, 1);
  assert.equal(quarantined[0].source_id, "obs-2");
  assert.equal(quarantined[0].utr_hash, "dup_utr_hash_1");

  // Neither observation row was silently deleted; obs-1 kept utr_hash, obs-2 nulled
  const obs1 = db.sqlite.prepare("SELECT utr_hash FROM localproof_observations WHERE id='obs-1'").get();
  const obs2 = db.sqlite.prepare("SELECT utr_hash FROM localproof_observations WHERE id='obs-2'").get();
  assert.equal(obs1.utr_hash, "dup_utr_hash_1");
  assert.equal(obs2.utr_hash, null);

  // Unique partial index is active and blocks new duplicates
  assert.throws(() => {
    db.sqlite.prepare(
      `INSERT INTO localproof_observations
        (id, merchant_id, device_id, event_uuid, source, source_package, parser_version, amount_minor, currency, observed_at, utr_hash, canonical_payload_hash)
       VALUES ('obs-3','owner-singleton','dev-1','ev-3','android_notification_observation','com.upi','1',500,'INR','2027-01-01T10:02:00Z','dup_utr_hash_1','c3')`
    ).run();
  }, /UNIQUE constraint failed/);
});

test("M1 & A1: fail closed 503 when allowlist unset/comma-list, Google non-owner returns 403 not_owner, M5 rate-limit & Bearer logout", async () => {
  const db = createRealSqliteD1();
  const adminKey = "c".repeat(64);

  // M1: unset allowlist -> 503
  const resUnset = await handleNativeOwnerAuthRequest(new Request("https://paynex.test/api/native/owner/admin-key", {
    method: "POST", body: JSON.stringify({ key: adminKey })
  }), { DB: db, ADMIN_ACCESS_KEY: adminKey });
  assert.equal(resUnset.status, 503);
  assert.equal((await resUnset.json()).code, "owner_allowlist_not_configured");

  // M1: comma-separated list -> 503
  const resComma = await handleNativeOwnerAuthRequest(new Request("https://paynex.test/api/native/owner/admin-key", {
    method: "POST", body: JSON.stringify({ key: adminKey })
  }), { DB: db, ADMIN_ACCESS_KEY: adminKey, OWNER_ALLOWLIST_EMAIL: "a@b.com,c@d.com" });
  assert.equal(resComma.status, 503);

  // A1: Real RS256 Google ID token from non-owner email -> 403 not_owner
  const env = {
    DB: db,
    ADMIN_ACCESS_KEY: adminKey,
    OWNER_ALLOWLIST_EMAIL: "owner@example.test",
    NATIVE_GOOGLE_CLIENT_ID: "test-client-id.apps.googleusercontent.com"
  };
  const nonceRes = await (await handleNativeOwnerAuthRequest(new Request("https://paynex.test/api/native/owner/nonce", { method: "POST" }), env)).json();

  const kp = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true, ["sign", "verify"]
  );
  const pubJwk = await crypto.subtle.exportKey("jwk", kp.publicKey);
  pubJwk.kid = "kid-1"; pubJwk.use = "sig";
  const b64u = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const signingInput = b64u({ alg: "RS256", kid: "kid-1" }) + "." + b64u({
    iss: "https://accounts.google.com",
    aud: "test-client-id.apps.googleusercontent.com",
    sub: "1234567890",
    email: "intruder@gmail.com",
    email_verified: true,
    nonce: nonceRes.nonce,
    iat: now - 10,
    exp: now + 300
  });
  const sig = await crypto.subtle.sign({ name: "RSASSA-PKCS1-v1_5" }, kp.privateKey, new TextEncoder().encode(signingInput));
  const idToken = signingInput + "." + Buffer.from(sig).toString("base64url");

  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ keys: [pubJwk] }), { status: 200 });
  try {
    const gRes = await handleNativeOwnerAuthRequest(new Request("https://paynex.test/api/native/owner/google", {
      method: "POST", body: JSON.stringify({ id_token: idToken, nonce: nonceRes.nonce })
    }), env);
    assert.equal(gRes.status, 403);
    assert.equal((await gRes.json()).code, "not_owner");
  } finally {
    globalThis.fetch = origFetch;
  }

  // M5: Logout with stale refresh_token + valid Bearer access_token still revokes session
  const session = await signAdminIn(env);
  const logoutRes = await handleNativeOwnerAuthRequest(new Request("https://paynex.test/api/native/owner/logout", {
    method: "POST",
    headers: { authorization: "Bearer " + session.access_token },
    body: JSON.stringify({ refresh_token: "stale_nonexistent_refresh_token_12345678901234567890" })
  }), env);
  assert.equal(logoutRes.status, 200);
  assert.equal((await logoutRes.json()).revoked, true);

  // M5: Rate-limit alias /api/native/owner/admin-key at 5/min (6th request -> 429)
  for (let i = 0; i < 5; i++) {
    const r = await worker.fetch(new Request("https://paynex.test/api/native/owner/admin-key", {
      method: "POST", headers: { "cf-connecting-ip": "198.51.100.9" }, body: JSON.stringify({ key: "0".repeat(64) })
    }), env);
    assert.equal(r.status, 401);
  }
  const r6 = await worker.fetch(new Request("https://paynex.test/api/native/owner/admin-key", {
    method: "POST", headers: { "cf-connecting-ip": "198.51.100.9" }, body: JSON.stringify({ key: "0".repeat(64) })
  }), env);
  assert.equal(r6.status, 429);
});

test("H1, M2, M3, M4 & Ledger/Dashboard math on real SQLite", async () => {
  const db = createRealSqliteD1();
  const env = { DB: db, ADMIN_ACCESS_KEY: "d".repeat(64), OWNER_ALLOWLIST_EMAIL: "owner@example.test" };
  const s = await signAdminIn(env);
  const auth = { authorization: "Bearer " + s.access_token };

  // M1: Unconfigured profile has empty upi_id/payee_name (no hardcoded fallback)
  const prof0 = await (await handleOwnerStage1Request(new Request("https://paynex.test/api/v1/owner/profile", { headers: auth }), env, "*", json)).json();
  assert.equal(prof0.configured, false);
  assert.equal(prof0.upi_id, "");

  // Confirm profile
  await handleOwnerStage1Request(new Request("https://paynex.test/api/v1/owner/profile", {
    method: "PATCH", headers: auth,
    body: JSON.stringify({ upi_id: "owner@upi", payee_name: "Example Owner", collection_enabled: true })
  }), env, "*", json);

  // M2: Concurrent double-create with same Idempotency-Key -> 1 order
  const [c1, c2] = await Promise.all([
    handleOwnerStage1Request(new Request("https://paynex.test/api/v1/owner/orders", {
      method: "POST", headers: { ...auth, "idempotency-key": "k-rs5" }, body: JSON.stringify({ amount_minor: 500, note: "Rs5" })
    }), env, "*", json),
    handleOwnerStage1Request(new Request("https://paynex.test/api/v1/owner/orders", {
      method: "POST", headers: { ...auth, "idempotency-key": "k-rs5" }, body: JSON.stringify({ amount_minor: 500, note: "Rs5" })
    }), env, "*", json)
  ]);
  assert.ok([200, 201, 409].includes(c1.status));
  assert.ok([200, 201, 409].includes(c2.status));
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS c FROM owner_orders").get().c, 1);

  // M2: Same key with different amount -> 409 idempotency_conflict
  const conflict = await handleOwnerStage1Request(new Request("https://paynex.test/api/v1/owner/orders", {
    method: "POST", headers: { ...auth, "idempotency-key": "k-rs5" }, body: JSON.stringify({ amount_minor: 900 })
  }), env, "*", json);
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json()).code, "idempotency_conflict");

  // Create Rs1 (100) and Rs9 (900)
  const oRs1 = await (await handleOwnerStage1Request(new Request("https://paynex.test/api/v1/owner/orders", {
    method: "POST", headers: { ...auth, "idempotency-key": "k-rs1" }, body: JSON.stringify({ amount_minor: 100 })
  }), env, "*", json)).json();
  const oRs5 = db.sqlite.prepare("SELECT * FROM owner_orders WHERE payable_amount_minor=500").get();
  const oRs9 = await (await handleOwnerStage1Request(new Request("https://paynex.test/api/v1/owner/orders", {
    method: "POST", headers: { ...auth, "idempotency-key": "k-rs9" }, body: JSON.stringify({ amount_minor: 900 })
  }), env, "*", json)).json();

  // M3: Order snapshot preserved
  assert.equal(oRs5.upi_id, "owner@upi");
  assert.equal(oRs5.payee_name, "Example Owner");

  // H1: Confirm-vs-reject concurrency on oRs9 -> one wins (200), one gets 409
  const [resConfirm, resReject] = await Promise.all([
    handleOwnerStage1Request(new Request(`https://paynex.test/api/v1/owner/orders/${oRs9.order.id}/confirm`, {
      method: "POST", headers: auth, body: JSON.stringify({ attestation: true, utr: "UTR999000111" })
    }), env, "*", json),
    handleOwnerStage1Request(new Request(`https://paynex.test/api/v1/owner/orders/${oRs9.order.id}/reject`, {
      method: "POST", headers: auth, body: JSON.stringify({ reason: "Race test" })
    }), env, "*", json)
  ]);
  const statuses = [resConfirm.status, resReject.status].sort();
  assert.deepEqual(statuses, [200, 409]);

  // Confirm Rs1 and Rs5 + double-confirm replay on Rs1 -> 1 ledger entry per confirmed order
  await handleOwnerStage1Request(new Request(`https://paynex.test/api/v1/owner/orders/${oRs1.order.id}/confirm`, {
    method: "POST", headers: auth, body: JSON.stringify({ attestation: true, utr: "UTR111000111" })
  }), env, "*", json);
  const replayRs1 = await handleOwnerStage1Request(new Request(`https://paynex.test/api/v1/owner/orders/${oRs1.order.id}/confirm`, {
    method: "POST", headers: auth, body: JSON.stringify({ attestation: true, utr: "UTR111000111" })
  }), env, "*", json);
  assert.equal(replayRs1.status, 200);
  assert.equal((await replayRs1.json()).already_confirmed, true);

  await handleOwnerStage1Request(new Request(`https://paynex.test/api/v1/owner/orders/${oRs5.id}/confirm`, {
    method: "POST", headers: auth, body: JSON.stringify({ attestation: true, utr: "UTR555000111" })
  }), env, "*", json);

  // Dashboard & Ledger math
  const finalRs9 = db.sqlite.prepare("SELECT status FROM owner_orders WHERE id=?").get(oRs9.order.id).status;
  const expectedMinor = 100 + 500 + (finalRs9 === "confirmed" ? 900 : 0);
  const expectedCount = 2 + (finalRs9 === "confirmed" ? 1 : 0);

  const stats = await (await handleOwnerStage1Request(new Request("https://paynex.test/api/v1/owner/dashboard/stats", { headers: auth }), env, "*", json)).json();
  assert.equal(stats.confirmed_today_minor, expectedMinor);
  assert.equal(stats.confirmed_today_count, expectedCount);
  assert.equal(stats.bank_verified, false);

  const ledgerSum = await (await handleOwnerStage1Request(new Request("https://paynex.test/api/v1/owner/ledger/summary", { headers: auth }), env, "*", json)).json();
  assert.equal(ledgerSum.net_minor, expectedMinor);
  assert.equal(ledgerSum.entry_count, expectedCount);

  // M4: Create link, claim order, test amount mismatch on utr-claim, then test collection_disabled on UPI change (M3)
  const linkRes = await (await handleOwnerStage1Request(new Request("https://paynex.test/api/v1/owner/payment-links", {
    method: "POST", headers: { ...auth, "idempotency-key": "k-lnk-1" }, body: JSON.stringify({ amount_minor: 500, label: "Tea" })
  }), env, "*", json)).json();
  const token = linkRes.payment_link.token;
  const claim = await (await handleOwnerStage1Request(new Request(`https://paynex.test/api/v1/checkout/${token}/claim`, { method: "POST" }), env, "*", json)).json();

  const mismatch = await handleOwnerStage1Request(new Request(`https://paynex.test/api/v1/checkout/orders/${claim.public_token}/utr-claim`, {
    method: "POST", body: JSON.stringify({ utr: "UTR444000111", amount_minor: 400 })
  }), env, "*", json);
  assert.equal(mismatch.status, 422);
  assert.equal((await mismatch.json()).amount_mismatch, true);

  // M3: Changing UPI resets collection_enabled=0, and M4 /pay + /checkout GET refuse with 410
  const changed = await (await handleOwnerStage1Request(new Request("https://paynex.test/api/v1/owner/profile", {
    method: "PATCH", headers: auth, body: JSON.stringify({ upi_id: "newupi@ptyes", payee_name: "Example Owner" })
  }), env, "*", json)).json();
  assert.equal(changed.collection_enabled, false);

  const payDisabled = await handleOwnerStage1Request(new Request(`https://paynex.test/pay/${token}`), env, "*", json);
  assert.equal(payDisabled.status, 410);
  const checkoutDisabled = await handleOwnerStage1Request(new Request(`https://paynex.test/api/v1/checkout/${token}`), env, "*", json);
  assert.equal(checkoutDisabled.status, 410);
  assert.equal((await checkoutDisabled.json()).reason, "collection_disabled");
});

test("Stage 1.2 restored & new tests: refresh-reuse, duplicate-UTR 409, expired link 410, CHECK probe, batch rollback, self-heal, M2 TTL, H2 all methods", async () => {
  const db = createRealSqliteD1();
  const env = { DB: db, ADMIN_ACCESS_KEY: "e".repeat(64), OWNER_ALLOWLIST_EMAIL: "owner@example.test" };

  // H2: GET & DELETE on retired legacy routes also return 410 Gone
  for (const [method, url] of [
    ["GET", "https://paynex.test/api/v1/api-keys"],
    ["GET", "https://paynex.test/api/v1/orders"],
    ["GET", "https://paynex.test/api/v1/payment-attempts"],
    ["GET", "https://paynex.test/api/v1/limited/api-keys"],
    ["DELETE", "https://paynex.test/api/v1/payment-links/lnk-1"]
  ]) {
    const r = await worker.fetch(new Request(url, { method }), env);
    assert.equal(r.status, 410, `Expected 410 for ${method} ${url}`);
  }

  // Refresh race grace: UI + listener + worker refreshing at once must
  // NOT revoke the session (that killed auto-confirm sync). Immediate
  // re-presentation of the just-rotated token -> 401 rotated_recently,
  // session alive; the winner's new token still works.
  const s1 = await signAdminIn(env);
  const rot = await (await handleNativeOwnerAuthRequest(new Request("https://paynex.test/api/native/owner/refresh", {
    method: "POST", body: JSON.stringify({ refresh_token: s1.refresh_token })
  }), env)).json();
  const race = await handleNativeOwnerAuthRequest(new Request("https://paynex.test/api/native/owner/refresh", {
    method: "POST", body: JSON.stringify({ refresh_token: s1.refresh_token })
  }), env);
  assert.equal(race.status, 401);
  assert.equal((await race.json()).code, "refresh_token_rotated_recently");
  const winner = await handleNativeOwnerAuthRequest(new Request("https://paynex.test/api/native/owner/refresh", {
    method: "POST", body: JSON.stringify({ refresh_token: rot.refresh_token })
  }), env);
  assert.equal(winner.status, 200, "concurrent-refresh race must not revoke the session");
  const winnerBody = await winner.json();
  // Reuse AFTER the grace window is still theft: backdate the rotation
  // record, then re-presenting that old token revokes the session.
  db.sqlite.prepare(
    "UPDATE native_owner_refresh_history SET rotated_at = rotated_at - 3600").run();
  const reuse = await handleNativeOwnerAuthRequest(new Request("https://paynex.test/api/native/owner/refresh", {
    method: "POST", body: JSON.stringify({ refresh_token: rot.refresh_token })
  }), env);
  assert.equal(reuse.status, 401);
  assert.equal((await reuse.json()).code, "refresh_token_reused");
  const afterReuse = await handleNativeOwnerAuthRequest(new Request("https://paynex.test/api/native/owner/refresh", {
    method: "POST", body: JSON.stringify({ refresh_token: winnerBody.refresh_token })
  }), env);
  assert.equal(afterReuse.status, 401);

  // Setup owner profile
  const s2 = await signAdminIn(env);
  const auth = { authorization: "Bearer " + s2.access_token };
  await handleOwnerStage1Request(new Request("https://paynex.test/api/v1/owner/profile", {
    method: "PATCH", headers: auth,
    body: JSON.stringify({ upi_id: "owner@upi", payee_name: "Example Owner", collection_enabled: true })
  }), env, "*", json);

  // Duplicate UTR confirm -> 409 duplicate_utr + owner_utr_reviews entry
  const o1 = await (await handleOwnerStage1Request(new Request("https://paynex.test/api/v1/owner/orders", {
    method: "POST", headers: { ...auth, "idempotency-key": "dup-1" }, body: JSON.stringify({ amount_minor: 100 })
  }), env, "*", json)).json();
  const o2 = await (await handleOwnerStage1Request(new Request("https://paynex.test/api/v1/owner/orders", {
    method: "POST", headers: { ...auth, "idempotency-key": "dup-2" }, body: JSON.stringify({ amount_minor: 500 })
  }), env, "*", json)).json();
  assert.equal((await handleOwnerStage1Request(new Request(`https://paynex.test/api/v1/owner/orders/${o1.order.id}/confirm`, {
    method: "POST", headers: auth, body: JSON.stringify({ attestation: true, utr: "DUPUTR123456" })
  }), env, "*", json)).status, 200);
  const dupRes = await handleOwnerStage1Request(new Request(`https://paynex.test/api/v1/owner/orders/${o2.order.id}/confirm`, {
    method: "POST", headers: auth, body: JSON.stringify({ attestation: true, utr: "DUPUTR123456" })
  }), env, "*", json);
  assert.equal(dupRes.status, 409);
  assert.equal((await dupRes.json()).code, "duplicate_utr");
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS c FROM owner_utr_reviews WHERE reason='duplicate_utr'").get().c, 1);

  // Expired link -> 410 link_expired
  db.sqlite.prepare(
    "INSERT INTO owner_payment_links (id,merchant_id,token,upi_id,payee_name,label,amount_minor,enabled,max_uses,uses,expires_at) VALUES ('l-exp','owner-singleton','expired_token_123456','owner@upi','Example Owner','Old',500,1,5,0,datetime('now','-10 minutes'))"
  ).run();
  const expGet = await handleOwnerStage1Request(new Request("https://paynex.test/api/v1/checkout/expired_token_123456"), env, "*", json);
  assert.equal(expGet.status, 410);
  assert.equal((await expGet.json()).reason, "link_expired");

  // CHECK constraint probes: bank_verified=1 and offset_paise=1 must fail
  assert.throws(() => {
    db.sqlite.prepare("INSERT INTO owner_ledger_entries (id,merchant_id,order_id,entry_type,direction,amount_minor,attested_by,bank_verified) VALUES ('le-bad','owner-singleton','ord-bad','owner_collection','credit',100,'x',1)").run();
  }, /CHECK constraint failed/);
  assert.throws(() => {
    db.sqlite.prepare("INSERT INTO owner_orders (id,merchant_id,reference,base_amount_minor,offset_paise,payable_amount_minor,expires_at) VALUES ('o-bad','owner-singleton','REF-BAD',100,1,100,datetime('now','+10 minutes'))").run();
  }, /CHECK constraint failed/);

  // already_confirmed replay self-heals a crash-orphaned confirmed order missing ledger_entries
  db.sqlite.prepare("DELETE FROM owner_ledger_entries WHERE order_id=?").run(o1.order.id);
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS c FROM owner_ledger_entries WHERE order_id=?").get(o1.order.id).c, 0);
  const healRes = await handleOwnerStage1Request(new Request(`https://paynex.test/api/v1/owner/orders/${o1.order.id}/confirm`, {
    method: "POST", headers: auth, body: JSON.stringify({ attestation: true })
  }), env, "*", json);
  assert.equal(healRes.status, 200);
  assert.equal((await healRes.json()).already_confirmed, true);
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS c FROM owner_ledger_entries WHERE order_id=?").get(o1.order.id).c, 1);

  // batch() rollback failure test: if 2nd statement in batch throws, 1st statement (order update) rolls back
  const o3 = await (await handleOwnerStage1Request(new Request("https://paynex.test/api/v1/owner/orders", {
    method: "POST", headers: { ...auth, "idempotency-key": "rb-1" }, body: JSON.stringify({ amount_minor: 900 })
  }), env, "*", json)).json();
  const failingDb = {
    prepare: db.prepare.bind(db),
    async batch(stmts) {
      db.sqlite.exec("BEGIN");
      try {
        await stmts[0].run();
        throw new Error("Simulated D1 batch failure on 2nd statement");
      } catch (e) {
        db.sqlite.exec("ROLLBACK");
        throw e;
      }
    }
  };
  const rbRes = await handleOwnerStage1Request(new Request(`https://paynex.test/api/v1/owner/orders/${o3.order.id}/confirm`, {
    method: "POST", headers: auth, body: JSON.stringify({ attestation: true, utr: "UTRROLLBACK99" })
  }), { ...env, DB: failingDb }, "*", json);
  assert.equal(rbRes.status, 500);
  assert.equal(db.sqlite.prepare("SELECT status FROM owner_orders WHERE id=?").get(o3.order.id).status, "pending");
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS c FROM owner_ledger_entries WHERE order_id=?").get(o3.order.id).c, 0);

  // M2 stale pending reservation TTL cleanup (>60s old pending row is evicted and retried)
  const cryptoMod = await import("node:crypto");
  const staleHash = cryptoMod.createHash("sha256").update("stale-idem-key").digest("hex");
  db.sqlite.prepare(
    "INSERT INTO owner_idempotency_keys (scope,key_hash,request_hash,resource_id,response_json,created_at) VALUES ('owner_order_create',?,'old','pending:old-fence','',datetime('now','-120 seconds'))"
  ).run(staleHash);
  const retryRes = await handleOwnerStage1Request(new Request("https://paynex.test/api/v1/owner/orders", {
    method: "POST", headers: { ...auth, "idempotency-key": "stale-idem-key" }, body: JSON.stringify({ amount_minor: 100 })
  }), env, "*", json);
  assert.equal(retryRes.status, 201);
});

test("Stage 1.3: 0020+0043 co-exist, remaining merchant routes retired (410), link creation refused when disabled, and 0043 backfill", async () => {
  const db = createRealSqliteD1();
  const env = { DB: db, ADMIN_ACCESS_KEY: "f".repeat(64), OWNER_ALLOWLIST_EMAIL: "owner@example.test" };

  // Remaining merchant routes retired with 410 Gone
  for (const [method, url] of [
    ["GET", "https://paynex.test/api/v1/transactions"],
    ["GET", "https://paynex.test/api/v1/refunds"],
    ["POST", "https://paynex.test/api/v1/refunds"],
    ["GET", "https://paynex.test/api/v1/webhooks"],
    ["GET", "https://paynex.test/api/v1/ledger/journals"],
    ["GET", "https://paynex.test/api/v1/limited/profile"],
    ["GET", "https://paynex.test/api/v1/sandbox/me"]
  ]) {
    const r = await worker.fetch(new Request(url, { method, body: method === "POST" ? "{}" : undefined }), env);
    assert.equal(r.status, 410, `Expected 410 for ${method} ${url}`);
  }

  // Link creation refused when profile unconfigured / collection disabled
  const s = await signAdminIn(env);
  const auth = { authorization: "Bearer " + s.access_token };
  const linkBlocked = await handleOwnerStage1Request(new Request("https://paynex.test/api/v1/owner/payment-links", {
    method: "POST", headers: { ...auth, "idempotency-key": "blk-lnk-1" }, body: JSON.stringify({ amount_minor: 500 })
  }), env, "*", json);
  assert.equal(linkBlocked.status, 409);
  assert.equal((await linkBlocked.json()).code, "collection_not_confirmed");

  // 0043 backfill populates empty upi_id/payee_name on owner_payment_links from owner_profile
  db.sqlite.prepare("INSERT INTO owner_profile (id,merchant_id,owner_email,upi_id,payee_name,collection_enabled) VALUES ('owner','owner-singleton','owner@example.test','owner@upi','Example Owner',1)").run();
  db.sqlite.prepare("INSERT INTO owner_payment_links (id,merchant_id,token,upi_id,payee_name,amount_minor) VALUES ('lnk-bf','owner-singleton','tok_backfill_12345','','',500)").run();
  db.sqlite.exec(readMigration("0043_owner_ledger_entries_and_backfill.sql"));
  const backfilled = db.sqlite.prepare("SELECT upi_id,payee_name FROM owner_payment_links WHERE id='lnk-bf'").get();
  assert.equal(backfilled.upi_id, "owner@upi");
  assert.equal(backfilled.payee_name, "Example Owner");

  // Confirm 0020 ledger_entries and 0043 owner_ledger_entries both exist with distinct schemas
  const cols0020 = db.sqlite.prepare("SELECT name FROM pragma_table_info('ledger_entries')").all().map((r) => r.name);
  const cols0043 = db.sqlite.prepare("SELECT name FROM pragma_table_info('owner_ledger_entries')").all().map((r) => r.name);
  assert.ok(cols0020.includes("journal_id"));
  assert.ok(cols0043.includes("order_id"));
  assert.ok(cols0043.includes("bank_verified"));
});

test("Stage 1.4: retired merchant surface returns 410 (GET/POST/DELETE bare+subpath), Bearer pn_ -> 403 owner_only, old-0042+guard+0043, and M2 validation", async () => {
  const db = createRealSqliteD1();
  const env = { DB: db, ADMIN_ACCESS_KEY: "a".repeat(64), OWNER_ALLOWLIST_EMAIL: "owner@example.test" };

  const retiredPrefixes = [
    "/api/v1/webhook-deliveries",
    "/api/v1/merchant/checkout-preferences",
    "/api/v1/merchant/provider-connections",
    "/api/v1/merchant/limited-dashboard",
    "/api/v1/offers",
    "/api/v1/subscriptions",
    "/api/v1/purchases",
    "/api/v1/bookings",
    "/api/v1/customer-entitlements",
    "/api/v1/billing",
    "/api/v1/audit-logs",
    "/api/v1/summary",
    "/api/v1/analytics",
    "/api/v1/foundation",
    "/api/v1/provider-connections",
    "/api/v1/routing-rules",
    "/api/v1/reconciliation",
    "/api/v1/saas"
  ];
  for (const prefix of retiredPrefixes) {
    for (const path of [prefix, `${prefix}/sub-123`]) {
      for (const method of ["GET", "POST", "DELETE"]) {
        const res = await worker.fetch(new Request(`https://paynex.test${path}`, {
          method,
          headers: method === "POST" ? { "content-type": "application/json" } : {},
          body: method === "POST" ? "{}" : undefined
        }), env);
        assert.equal(res.status, 410, `Expected 410 for ${method} ${path}, got ${res.status}`);
        const body = await res.json();
        assert.equal(body.code, "legacy_endpoint_retired");
      }
    }
  }

  // Bearer pn_ on owner / personal / sweep / localproof management routes -> 403 owner_only (not 401)
  for (const [method, path] of [
    ["GET", "/api/v1/owner/profile"],
    ["GET", "/api/v1/personal/orders"],
    ["POST", "/api/v1/personal/sweep"],
    ["GET", "/api/v1/localproof/devices"]
  ]) {
    const res = await worker.fetch(new Request(`https://paynex.test${path}`, {
      method,
      headers: { authorization: "Bearer pn_live_merchant_key_test" },
      body: method === "POST" ? "{}" : undefined
    }), env);
    assert.equal(res.status, 403, `Expected 403 owner_only for ${method} ${path}, got ${res.status}`);
    const body = await res.json();
    assert.equal(body.code, "owner_only");
  }

  // Old-shaped 0042 (missing upi_id/payee_name on owner_payment_links and request_hash on owner_idempotency_keys) + PRAGMA-guarded ALTER + 0043
  const { DatabaseSync } = await import("node:sqlite");
  const oldDb = new DatabaseSync(":memory:");
  oldDb.exec(readMigration("0020_v2_double_entry_ledger.sql"));
  oldDb.exec(`
    CREATE TABLE owner_profile (
      id TEXT PRIMARY KEY DEFAULT 'owner',
      merchant_id TEXT NOT NULL,
      owner_email TEXT NOT NULL,
      upi_id TEXT NOT NULL,
      payee_name TEXT NOT NULL,
      collection_enabled INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE owner_payment_links (
      id TEXT PRIMARY KEY,
      merchant_id TEXT NOT NULL,
      token TEXT NOT NULL UNIQUE,
      label TEXT,
      amount_minor INTEGER NOT NULL,
      currency TEXT NOT NULL DEFAULT 'INR',
      note TEXT,
      enabled INTEGER NOT NULL DEFAULT 1,
      max_uses INTEGER NOT NULL DEFAULT 1,
      uses INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT,
      disabled_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE owner_idempotency_keys (
      scope TEXT NOT NULL,
      key_hash TEXT NOT NULL,
      resource_id TEXT NOT NULL,
      response_json TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (scope, key_hash)
    );
  `);
  oldDb.prepare("INSERT INTO owner_profile (id,merchant_id,owner_email,upi_id,payee_name,collection_enabled) VALUES ('owner','owner-singleton','owner@example.test','owner@upi','Example Owner',1)").run();
  oldDb.prepare("INSERT INTO owner_payment_links (id,merchant_id,token,amount_minor) VALUES ('old-lnk','owner-singleton','tok_old_123456',500)").run();
  // Apply PRAGMA-guarded ALTERs just like deploy workflows
  const hasCol = (tbl, col) => oldDb.prepare(`SELECT COUNT(*) AS c FROM pragma_table_info('${tbl}') WHERE name=?`).get(col).c > 0;
  if (!hasCol("owner_payment_links", "upi_id")) oldDb.exec("ALTER TABLE owner_payment_links ADD COLUMN upi_id TEXT NOT NULL DEFAULT ''");
  if (!hasCol("owner_payment_links", "payee_name")) oldDb.exec("ALTER TABLE owner_payment_links ADD COLUMN payee_name TEXT NOT NULL DEFAULT ''");
  if (!hasCol("owner_idempotency_keys", "request_hash")) oldDb.exec("ALTER TABLE owner_idempotency_keys ADD COLUMN request_hash TEXT NOT NULL DEFAULT ''");
  oldDb.exec(readMigration("0043_owner_ledger_entries_and_backfill.sql"));
  const oldBackfill = oldDb.prepare("SELECT upi_id,payee_name FROM owner_payment_links WHERE id='old-lnk'").get();
  assert.equal(oldBackfill.upi_id, "owner@upi");
  assert.equal(oldBackfill.payee_name, "Example Owner");
  assert.ok(oldDb.prepare("SELECT name FROM pragma_table_info('ledger_entries')").all().some((r) => r.name === "journal_id"));
  assert.ok(oldDb.prepare("SELECT name FROM pragma_table_info('owner_ledger_entries')").all().some((r) => r.name === "order_id"));

  // M2: invalid link numerics rejected BEFORE reserving idempotency; active Stage 1 routes (/pay, checkout claim, ledger) work
  const s = await signAdminIn(env);
  const auth = { authorization: "Bearer " + s.access_token };
  await handleOwnerStage1Request(new Request("https://paynex.test/api/v1/owner/profile", {
    method: "PATCH", headers: auth,
    body: JSON.stringify({ upi_id: "owner@upi", payee_name: "Example Owner", collection_enabled: true })
  }), env, "*", json);

  const badLink = await handleOwnerStage1Request(new Request("https://paynex.test/api/v1/owner/payment-links", {
    method: "POST", headers: { ...auth, "idempotency-key": "m2-preval-1" },
    body: JSON.stringify({ amount_minor: 500, max_uses: 0 })
  }), env, "*", json);
  assert.equal(badLink.status, 400);
  const goodLink = await handleOwnerStage1Request(new Request("https://paynex.test/api/v1/owner/payment-links", {
    method: "POST", headers: { ...auth, "idempotency-key": "m2-preval-1" },
    body: JSON.stringify({ amount_minor: 500, max_uses: 2, expiry_minutes: 30 })
  }), env, "*", json);
  assert.equal(goodLink.status, 201);
  const { payment_link } = await goodLink.json();

  // /pay/:token and checkout claim still work
  const payPage = await worker.fetch(new Request(`https://paynex.test/pay/${payment_link.token}`), env);
  assert.equal(payPage.status, 200);
  const claim = await worker.fetch(new Request(`https://paynex.test/api/v1/checkout/${payment_link.token}/claim`, { method: "POST" }), env);
  assert.equal(claim.status, 201);
  const ledger = await worker.fetch(new Request("https://paynex.test/api/v1/owner/ledger", { headers: auth }), env);
  assert.equal(ledger.status, 200);
});



test("Stage 1.5: foundation real paths + limited-access 410, localproof events exemption, M2 orphan loser disabled, corrupt stored response 409", async () => {
  const db = createRealSqliteD1();
  const env = { DB: db, ADMIN_ACCESS_KEY: "a".repeat(64), OWNER_ALLOWLIST_EMAIL: "owner@example.test" };

  for (const path of [
    "/api/v1/provider-connections", "/api/v1/routing-rules",
    "/api/v1/reconciliation", "/api/v1/reconciliation/csv",
    "/api/v1/saas", "/api/v1/saas/billing"
  ]) {
    for (const method of ["GET", "POST", "DELETE"]) {
      const res = await worker.fetch(new Request(`https://paynex.test${path}`, {
        method, headers: method === "POST" ? { "content-type": "application/json" } : {},
        body: method === "POST" ? "{}" : undefined
      }), env);
      assert.equal(res.status, 410, `Expected 410 for ${method} ${path}, got ${res.status}`);
      assert.equal((await res.json()).code, "legacy_endpoint_retired");
    }
  }

  for (const path of ["/api/applications", "/api/merchant/kyc-documents", "/api/merchant/mode-onboarding", "/api/merchant/applications"]) {
    const r = await worker.fetch(new Request(`https://paynex.test${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }), env);
    assert.equal(r.status, 410, `Expected 410 for POST ${path}`);
  }
  for (const action of ["approve", "reactivate"]) {
    const r = await worker.fetch(new Request(
      `https://paynex.test/api/admin/merchants/123e4567-e89b-12d3-a456-426614174000/${action}`,
      { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }
    ), env);
    assert.equal(r.status, 410, `Expected 410 for admin ${action}`);
  }
  const limited = await worker.fetch(new Request(
    "https://paynex.test/api/admin/merchants/123e4567-e89b-12d3-a456-426614174000/limited-access",
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "grant", reason: "test reason" }) }
  ), env);
  assert.equal(limited.status, 410);
  assert.equal((await limited.json()).code, "legacy_endpoint_retired");

  // Device-signed LocalProof events must reach signature verification, not the
  // owner_only merchant-key gate, even if a stray pn_ header is present.
  const lp = await worker.fetch(new Request("https://paynex.test/api/v1/localproof/events", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer pn_testkey" },
    body: "{}"
  }), env);
  assert.notEqual(lp.status, 403, "localproof/events must not be owner_only-gated");

  const s = await signAdminIn(env);
  const auth = { authorization: "Bearer " + s.access_token };
  await handleOwnerStage1Request(new Request("https://paynex.test/api/v1/owner/profile", {
    method: "PATCH", headers: auth,
    body: JSON.stringify({ upi_id: "owner@upi", payee_name: "Example Owner", collection_enabled: true })
  }), env, "*", json);

  // Legacy resource_id='pending' stale reservation is evicted and retry succeeds.
  const sha = async (v) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v)))]
    .map((b) => b.toString(16).padStart(2, "0")).join("");
  db.sqlite.prepare(
    "INSERT INTO owner_idempotency_keys (scope,key_hash,request_hash,resource_id,response_json,created_at) VALUES ('owner_order_create',?,'old','pending','',datetime('now','-120 seconds'))"
  ).run(await sha("legacy-pending-key"));
  const legacyRetry = await handleOwnerStage1Request(new Request("https://paynex.test/api/v1/owner/orders", {
    method: "POST", headers: { ...auth, "idempotency-key": "legacy-pending-key" },
    body: JSON.stringify({ amount_minor: 100 })
  }), env, "*", json);
  assert.equal(legacyRetry.status, 201);

  // Corrupt stored response -> guarded 409, never a throw.
  const corruptHash = await sha(JSON.stringify({ amountMinor: 500, note: null, customerRef: null, expiryMinutes: 30 }));
  db.sqlite.prepare(
    "INSERT INTO owner_idempotency_keys (scope,key_hash,request_hash,resource_id,response_json) VALUES ('owner_order_create',?,?,'winner-order','{not-json')"
  ).run(await sha("corrupt-key"), corruptHash);
  const corrupt = await handleOwnerStage1Request(new Request("https://paynex.test/api/v1/owner/orders", {
    method: "POST", headers: { ...auth, "idempotency-key": "corrupt-key" },
    body: JSON.stringify({ amount_minor: 500 })
  }), env, "*", json);
  assert.equal(corrupt.status, 409);
  assert.equal((await corrupt.json()).code, "idempotency_conflict");

  // Orphan race: completion UPDATE loses because a winner completed first;
  // loser order must be cancelled and winner replayed.
  const raceEnv = { ...env, DB: {
    sqlite: db.sqlite,
    prepare(sql) {
      const stmt = db.prepare(sql);
      if (sql.startsWith("UPDATE owner_idempotency_keys SET resource_id=?")) {
        const origRun = stmt.run.bind(stmt);
        stmt.run = async () => {
          db.sqlite.prepare(
            "UPDATE owner_idempotency_keys SET resource_id='winner-order', response_json=? WHERE scope='owner_order_create' AND resource_id LIKE 'pending:%'"
          ).run(JSON.stringify({ order: { id: "winner-order" }, bank_verified: false }));
          return origRun();
        };
      }
      return stmt;
    },
    batch: db.batch.bind(db)
  } };
  const before = db.sqlite.prepare("SELECT COUNT(*) AS c FROM owner_orders WHERE status='pending'").get().c;
  const race = await handleOwnerStage1Request(new Request("https://paynex.test/api/v1/owner/orders", {
    method: "POST", headers: { ...auth, "idempotency-key": "orphan-race-key" },
    body: JSON.stringify({ amount_minor: 500 })
  }), raceEnv, "*", json);
  assert.equal(race.status, 200);
  const raceBody = await race.json();
  assert.equal(raceBody.idempotent_replay, true);
  assert.equal(raceBody.order.id, "winner-order");
  const after = db.sqlite.prepare("SELECT COUNT(*) AS c FROM owner_orders WHERE status='pending'").get().c;
  assert.equal(after, before, "loser order must be cancelled, not left pending/collectable");
  assert.ok(db.sqlite.prepare("SELECT COUNT(*) AS c FROM owner_orders WHERE status='cancelled'").get().c >= 1);
});
