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

  sqlite.exec(readMigration("0040_personal_utr_uniqueness.sql"));
  sqlite.exec(readMigration("0041_ledger_entries_stage1.sql"));
  sqlite.exec(readMigration("0042_stage1_links_and_checkout.sql"));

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
        for (const s of stmts) await s.run();
        sqlite.exec("COMMIT");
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
    OWNER_ALLOWLIST_EMAIL: "prasantakrdas690@gmail.com",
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
  const env = { DB: db, ADMIN_ACCESS_KEY: "d".repeat(64), OWNER_ALLOWLIST_EMAIL: "prasantakrdas690@gmail.com" };
  const s = await signAdminIn(env);
  const auth = { authorization: "Bearer " + s.access_token };

  // M1: Unconfigured profile has empty upi_id/payee_name (no hardcoded fallback)
  const prof0 = await (await handleOwnerStage1Request(new Request("https://paynex.test/api/v1/owner/profile", { headers: auth }), env, "*", json)).json();
  assert.equal(prof0.configured, false);
  assert.equal(prof0.upi_id, "");

  // Confirm profile
  await handleOwnerStage1Request(new Request("https://paynex.test/api/v1/owner/profile", {
    method: "PATCH", headers: auth,
    body: JSON.stringify({ upi_id: "kr69@ptyes", payee_name: "prasanta kr das", collection_enabled: true })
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
  assert.equal(oRs5.upi_id, "kr69@ptyes");
  assert.equal(oRs5.payee_name, "prasanta kr das");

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
    method: "PATCH", headers: auth, body: JSON.stringify({ upi_id: "newupi@ptyes", payee_name: "prasanta kr das" })
  }), env, "*", json)).json();
  assert.equal(changed.collection_enabled, false);

  const payDisabled = await handleOwnerStage1Request(new Request(`https://paynex.test/pay/${token}`), env, "*", json);
  assert.equal(payDisabled.status, 410);
  const checkoutDisabled = await handleOwnerStage1Request(new Request(`https://paynex.test/api/v1/checkout/${token}`), env, "*", json);
  assert.equal(checkoutDisabled.status, 410);
  assert.equal((await checkoutDisabled.json()).reason, "collection_disabled");
});
