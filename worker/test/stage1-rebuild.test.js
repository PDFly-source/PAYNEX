import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";
import { handleOwnerStage1Request } from "../src/owner-stage1.js";
import { handleNativeOwnerAuthRequest, sha256Hex } from "../src/native-owner-auth.js";
import { observationFitsOrder, matchObservation } from "../src/personal-lane.js";

/**
 * Minimal in-memory D1 mock supporting the Stage 1 tables & queries.
 */
function createStage1Db() {
  const tables = {
    native_owner_sessions: [],
    native_owner_google_nonces: [],
    native_owner_refresh_history: [],
    audit_logs: [],
    rate_limits: [],
    owner_profile: [],
    owner_idempotency_keys: [],
    owner_orders: [],
    owner_payment_links: [],
    owner_public_orders: [],
    owner_utr_reviews: [],
    localproof_observations: [],
    ledger_entries: []
  };

  function exec(sql, params = []) {
    const q = sql.replace(/\s+/g, " ").trim();

    if (q.startsWith("SELECT 1 FROM native_owner_sessions")) return { first: () => ({ 1: 1 }) };
    if (q.startsWith("SELECT count(*) AS cnt FROM rate_limits") || q.includes("FROM rate_limits")) {
      return { first: () => ({ cnt: 0, count: 0 }), all: () => ({ results: [] }), run: () => ({ meta: { changes: 0 } }) };
    }

    // Nonces
    if (q.startsWith("INSERT INTO native_owner_google_nonces")) {
      tables.native_owner_google_nonces.push({ nonce_hash: params[0], expires_at: params[1], created_at: params[2], consumed_at: null });
      return { run: () => ({ meta: { changes: 1 } }) };
    }
    if (q.startsWith("UPDATE native_owner_google_nonces SET consumed_at=?")) {
      const [now, hash] = params;
      const row = tables.native_owner_google_nonces.find((r) => r.nonce_hash === hash && r.expires_at > now && r.consumed_at === null);
      if (!row) return { first: () => null };
      row.consumed_at = now;
      return { first: () => ({ nonce_hash: hash }) };
    }

    // Sessions
    if (q.startsWith("INSERT INTO native_owner_sessions")) {
      tables.native_owner_sessions.push({
        id: params[0], owner_email: params[1], auth_method: params[2],
        access_token_hash: params[3], access_expires_at: params[4],
        refresh_token_hash: params[5], refresh_expires_at: params[6],
        created_at: params[7], last_used_at: params[8], device_label: params[9],
        revoked_at: null, revoke_reason: null
      });
      return { run: () => ({ meta: { changes: 1 } }) };
    }
    if (q.startsWith("SELECT id,owner_email,auth_method FROM native_owner_sessions WHERE access_token_hash=?")) {
      const [hash, now] = params;
      const row = tables.native_owner_sessions.find(
        (r) => r.access_token_hash === hash && r.access_expires_at > now && r.refresh_expires_at > now && r.revoked_at === null
      );
      return { first: () => row || null };
    }
    if (q.startsWith("UPDATE native_owner_sessions SET last_used_at=?")) {
      return { run: () => ({ meta: { changes: 1 } }) };
    }
    if (q.startsWith("SELECT session_id FROM native_owner_refresh_history")) {
      const row = tables.native_owner_refresh_history.find((r) => r.token_hash === params[0]);
      return { first: () => row || null };
    }
    if (q.startsWith("UPDATE native_owner_sessions SET revoked_at=?, revoke_reason='refresh_token_reuse'")) {
      const [now, id] = params;
      for (const r of tables.native_owner_sessions) {
        if (r.id === id && r.revoked_at === null) { r.revoked_at = now; r.revoke_reason = "refresh_token_reuse"; }
      }
      return { run: () => ({ meta: { changes: 1 } }) };
    }
    if (q.startsWith("UPDATE native_owner_sessions SET access_token_hash=?")) {
      const [nextA, expA, nextR, expR, now, oldHash] = params;
      const row = tables.native_owner_sessions.find(
        (r) => r.refresh_token_hash === oldHash && r.refresh_expires_at > now && r.revoked_at === null
      );
      if (!row) return { first: () => null };
      row.access_token_hash = nextA; row.access_expires_at = expA;
      row.refresh_token_hash = nextR; row.refresh_expires_at = expR;
      row.last_used_at = now;
      return { first: () => ({ id: row.id, owner_email: row.owner_email, auth_method: row.auth_method }) };
    }
    if (q.startsWith("INSERT OR IGNORE INTO native_owner_refresh_history")) {
      if (!tables.native_owner_refresh_history.some((r) => r.token_hash === params[0])) {
        tables.native_owner_refresh_history.push({ token_hash: params[0], session_id: params[1], rotated_at: params[2] });
      }
      return { run: () => ({ meta: { changes: 1 } }) };
    }
    if (q.startsWith("UPDATE native_owner_sessions SET revoked_at=?,revoke_reason='owner_logout'")) {
      const [now, hash] = params;
      const matches = tables.native_owner_sessions.filter(
        (r) => (r.refresh_token_hash === hash || r.access_token_hash === hash) && r.revoked_at === null
      );
      for (const r of matches) { r.revoked_at = now; r.revoke_reason = "owner_logout"; }
      return { all: () => ({ results: matches.map((r) => ({ id: r.id, owner_email: r.owner_email })) }) };
    }
    if (q.startsWith("INSERT INTO audit_logs")) {
      tables.audit_logs.push({ id: params[0] });
      return { run: () => ({ meta: { changes: 1 } }) };
    }

    // Owner profile
    if (q.startsWith("SELECT * FROM owner_profile WHERE id='owner'")) {
      return { first: () => tables.owner_profile[0] || null };
    }
    if (q.startsWith("SELECT merchant_id FROM owner_profile WHERE id='owner'")) {
      return { first: () => tables.owner_profile[0] || null };
    }
    if (q.startsWith("INSERT INTO owner_profile")) {
      const row = {
        id: "owner", merchant_id: params[0], owner_email: params[1], upi_id: params[2],
        payee_name: params[3], collection_enabled: params[4], confirmed_at: params[5],
        daily_cap_minor: params[6], monthly_cap_minor: params[7], max_order_minor: params[8],
        max_open_orders: params[9], bank_verified: 0
      };
      tables.owner_profile = [row];
      return { run: () => ({ meta: { changes: 1 } }) };
    }

    // Idempotency
    if (q.startsWith("SELECT response_json FROM owner_idempotency_keys")) {
      const scope = q.includes("owner_order_create") ? "owner_order_create" : "owner_link_create";
      const row = tables.owner_idempotency_keys.find((r) => r.scope === scope && r.key_hash === params[0]);
      return { first: () => row || null };
    }
    if (q.startsWith("INSERT OR IGNORE INTO owner_idempotency_keys")) {
      const scope = q.includes("owner_order_create") ? "owner_order_create" : "owner_link_create";
      if (!tables.owner_idempotency_keys.some((r) => r.scope === scope && r.key_hash === params[0])) {
        tables.owner_idempotency_keys.push({ scope, key_hash: params[0], resource_id: params[1], response_json: params[2] });
      }
      return { run: () => ({ meta: { changes: 1 } }) };
    }

    // Orders
    if (q.startsWith("UPDATE owner_orders SET status='expired'")) {
      return { run: () => ({ meta: { changes: 0 } }) };
    }
    if (q.startsWith("SELECT COUNT(*) AS cnt FROM owner_orders")) {
      const cnt = tables.owner_orders.filter((o) => o.merchant_id === params[0] && ["pending", "observed_paid"].includes(o.status)).length;
      return { first: () => ({ cnt }) };
    }
    if (q.startsWith("INSERT INTO owner_orders")) {
      const row = {
        id: params[0], merchant_id: params[1], reference: params[2],
        base_amount_minor: params[3], offset_paise: 0, payable_amount_minor: params[4],
        currency: "INR", note: params[5], customer_ref: params[6], status: "pending",
        utr_hash: null, utr_masked: null, bank_verified: 0,
        expires_at: new Date(Date.now() + params[7] * 60000).toISOString(),
        created_at: new Date().toISOString()
      };
      tables.owner_orders.push(row);
      return { run: () => ({ meta: { changes: 1 } }) };
    }
    if (q.startsWith("SELECT * FROM owner_orders WHERE id=? AND merchant_id=?")) {
      const row = tables.owner_orders.find((o) => o.id === params[0] && o.merchant_id === params[1]);
      return { first: () => row || null };
    }
    if (q.startsWith("SELECT * FROM owner_orders WHERE id=?")) {
      return { first: () => tables.owner_orders.find((o) => o.id === params[0]) || null };
    }
    if (q.startsWith("SELECT id FROM owner_orders WHERE merchant_id=? AND utr_hash=?")) {
      const [mId, uHash, excludeId] = params;
      const row = tables.owner_orders.find((o) => o.merchant_id === mId && o.utr_hash === uHash && o.id !== excludeId && o.status === "confirmed");
      return { first: () => row ? { id: row.id } : null };
    }
    if (q.startsWith("SELECT id FROM localproof_observations WHERE merchant_id=? AND utr_hash=?")) {
      const row = tables.localproof_observations.find((o) => o.merchant_id === params[0] && o.utr_hash === params[1]);
      return { first: () => row ? { id: row.id } : null };
    }
    if (q.startsWith("INSERT INTO owner_utr_reviews")) {
      tables.owner_utr_reviews.push({ id: params[0], merchant_id: params[1], order_id: params[2], utr_hash: params[3], detail: params[4] });
      return { run: () => ({ meta: { changes: 1 } }) };
    }
    if (q.startsWith("UPDATE owner_orders SET utr_hash=?")) {
      const order = tables.owner_orders.find((o) => o.id === params[2]);
      if (order) { order.utr_hash = params[0]; order.utr_masked = params[1]; }
      return { run: () => ({ meta: { changes: order ? 1 : 0 } }) };
    }
    if (q.startsWith("UPDATE owner_orders SET status='confirmed'")) {
      const order = tables.owner_orders.find((o) => o.id === params[3]);
      if (order) {
        order.status = "confirmed"; order.utr_hash = params[0]; order.utr_masked = params[1];
        order.confirmed_by = params[2]; order.confirmed_at = new Date().toISOString();
      }
      return { run: () => ({ meta: { changes: 1 } }) };
    }
    if (q.startsWith("INSERT OR IGNORE INTO ledger_entries")) {
      if (!tables.ledger_entries.some((e) => e.order_id === params[2])) {
        tables.ledger_entries.push({
          id: params[0], merchant_id: params[1], order_id: params[2],
          amount_minor: params[3], utr_hash: params[4], attested_by: params[5],
          bank_verified: 0, note: params[6]
        });
      }
      return { run: () => ({ meta: { changes: 1 } }) };
    }

    // Payment links & public checkout
    if (q.startsWith("INSERT INTO owner_payment_links")) {
      tables.owner_payment_links.push({
        id: params[0], merchant_id: params[1], token: params[2], label: params[3],
        amount_minor: params[4], currency: "INR", note: params[5], enabled: 1,
        max_uses: params[6], uses: 0, expires_at: params[7]
      });
      return { run: () => ({ meta: { changes: 1 } }) };
    }
    if (q.startsWith("SELECT * FROM owner_payment_links WHERE token=?")) {
      return { first: () => tables.owner_payment_links.find((l) => l.token === params[0]) || null };
    }
    if (q.startsWith("UPDATE owner_payment_links SET uses=uses+1")) {
      const l = tables.owner_payment_links.find((x) => x.id === params[0] && x.enabled === 1 && x.uses < x.max_uses);
      if (!l) return { run: () => ({ meta: { changes: 0 } }) };
      l.uses += 1;
      return { run: () => ({ meta: { changes: 1 } }) };
    }
    if (q.startsWith("INSERT INTO owner_public_orders")) {
      tables.owner_public_orders.push({ public_token: params[0], order_id: params[1], merchant_id: params[2], payment_link_id: params[3] });
      return { run: () => ({ meta: { changes: 1 } }) };
    }
    if (q.startsWith("SELECT order_id,merchant_id FROM owner_public_orders WHERE public_token=?")) {
      return { first: () => tables.owner_public_orders.find((p) => p.public_token === params[0]) || null };
    }

    return { first: () => null, all: () => ({ results: [] }), run: () => ({ meta: { changes: 0 } }) };
  }

  return {
    tables,
    prepare(sql) {
      let bound = [];
      const stmt = {
        bind(...args) { bound = args; return stmt; },
        async first() { return exec(sql, bound).first(); },
        async all() { return exec(sql, bound).all(); },
        async run() { return exec(sql, bound).run(); }
      };
      return stmt;
    },
    async batch(stmts) {
      for (const s of stmts) await s.run();
    }
  };
}

const json = (data, status = 200, origin = "*") =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "access-control-allow-origin": origin } });

test("W1: legacy /api/pay/:id, /api/pay/:id/initiate, and /api/checkout-sessions return 410 Gone with zero orders created", async () => {
  const db = createStage1Db();
  const env = { DB: db, ASSETS: { fetch: async () => new Response("ok") } };
  for (const [method, path] of [
    ["GET", "https://paynex-api-v2-staging.sbn50088.workers.dev/api/pay/abc123"],
    ["POST", "https://paynex-api-v2-staging.sbn50088.workers.dev/api/pay/abc123/initiate"],
    ["POST", "https://paynex-api-v2-staging.sbn50088.workers.dev/api/checkout-sessions"]
  ]) {
    const res = await worker.fetch(new Request(path, { method, body: method === "POST" ? "{}" : undefined }), env);
    assert.equal(res.status, 410);
    const body = await res.json();
    assert.equal(body.code, "legacy_endpoint_retired");
    assert.equal(body.bank_verified, false);
  }
  assert.equal(db.tables.owner_orders.length, 0);
});

test("W2: non-owner API key receives 403 owner_only on /api/v1/personal/* and /api/v1/owner/*", async () => {
  const db = createStage1Db();
  const env = { DB: db };
  const r1 = await worker.fetch(new Request("https://paynex-api-v2-staging.sbn50088.workers.dev/api/v1/personal/orders", {
    headers: { "x-api-key": "pn_live_fake_key" }
  }), env);
  assert.equal(r1.status, 403);
  assert.equal((await r1.json()).code, "owner_only");

  const r2 = await handleOwnerStage1Request(new Request("https://paynex-api-v2-staging.sbn50088.workers.dev/api/v1/owner/profile", {
    headers: { "x-api-key": "pn_live_fake_key" }
  }), env, "*", json);
  assert.equal(r2.status, 403);
  assert.equal((await r2.json()).code, "owner_only");
});

test("A1: refresh token rotation + reuse detection revokes session, and logout revokes refresh", async () => {
  const db = createStage1Db();
  const adminKey = "a".repeat(64);
  const env = { DB: db, ADMIN_ACCESS_KEY: adminKey, OWNER_ALLOWLIST_EMAIL: "prasantakrdas690@gmail.com" };

  const loginRes = await handleNativeOwnerAuthRequest(new Request("https://paynex.test/api/native/owner/admin-key", {
    method: "POST",
    body: JSON.stringify({ key: adminKey })
  }), env);
  assert.equal(loginRes.status, 200);
  const s1 = await loginRes.json();
  assert.equal(s1.owner_email, "prasantakrdas690@gmail.com");

  // Rotate refresh token once -> succeeds
  const rotRes = await handleNativeOwnerAuthRequest(new Request("https://paynex.test/api/native/owner/refresh", {
    method: "POST",
    body: JSON.stringify({ refresh_token: s1.refresh_token })
  }), env);
  assert.equal(rotRes.status, 200);
  const s2 = await rotRes.json();
  assert.notEqual(s2.refresh_token, s1.refresh_token);

  // Replay old refresh token s1.refresh_token -> 401 refresh_token_reused & revokes entire session
  const reuseRes = await handleNativeOwnerAuthRequest(new Request("https://paynex.test/api/native/owner/refresh", {
    method: "POST",
    body: JSON.stringify({ refresh_token: s1.refresh_token })
  }), env);
  assert.equal(reuseRes.status, 401);
  assert.equal((await reuseRes.json()).code, "refresh_token_reused");

  // Subsequent refresh with s2.refresh_token must also fail because session was revoked
  const afterReuse = await handleNativeOwnerAuthRequest(new Request("https://paynex.test/api/native/owner/refresh", {
    method: "POST",
    body: JSON.stringify({ refresh_token: s2.refresh_token })
  }), env);
  assert.equal(afterReuse.status, 401);

  // New session + logout revokes refresh
  const login2 = await (await handleNativeOwnerAuthRequest(new Request("https://paynex.test/api/native/owner/admin-key", {
    method: "POST", body: JSON.stringify({ key: adminKey })
  }), env)).json();
  const logoutRes = await handleNativeOwnerAuthRequest(new Request("https://paynex.test/api/native/owner/logout", {
    method: "POST", body: JSON.stringify({ refresh_token: login2.refresh_token })
  }), env);
  assert.equal(logoutRes.status, 200);
  assert.equal((await logoutRes.json()).revoked, true);
  const afterLogout = await handleNativeOwnerAuthRequest(new Request("https://paynex.test/api/native/owner/refresh", {
    method: "POST", body: JSON.stringify({ refresh_token: login2.refresh_token })
  }), env);
  assert.equal(afterLogout.status, 401);
});

test("Stage 1 lifecycle: idempotent double-create = 1 order, confirm posts 1 ledger entry, duplicate UTR = 409", async () => {
  const db = createStage1Db();
  const adminKey = "b".repeat(64);
  const env = { DB: db, ADMIN_ACCESS_KEY: adminKey, OWNER_ALLOWLIST_EMAIL: "prasantakrdas690@gmail.com" };
  const login = await (await handleNativeOwnerAuthRequest(new Request("https://paynex.test/api/native/owner/admin-key", {
    method: "POST", body: JSON.stringify({ key: adminKey })
  }), env)).json();
  const authHeader = { authorization: "Bearer " + login.access_token };

  // Confirm owner UPI profile first
  const patchProf = await handleOwnerStage1Request(new Request("https://paynex.test/api/v1/owner/profile", {
    method: "PATCH",
    headers: authHeader,
    body: JSON.stringify({ upi_id: "kr69@ptyes", payee_name: "prasanta kr das", collection_enabled: true })
  }), env, "*", json);
  assert.equal(patchProf.status, 200);

  // Double-create with same Idempotency-Key -> one order, exact 500 paise, zero offset
  const req1 = new Request("https://paynex.test/api/v1/owner/orders", {
    method: "POST",
    headers: { ...authHeader, "idempotency-key": "idem-rs5-001" },
    body: JSON.stringify({ amount_minor: 500, note: "Test Rs5" })
  });
  const res1 = await handleOwnerStage1Request(req1, env, "*", json);
  assert.equal(res1.status, 201);
  const o1 = await res1.json();
  assert.equal(o1.order.payable_amount_minor, 500);
  assert.equal(o1.order.offset_paise, 0);
  assert.ok(o1.order.upi_intent.includes("pa=kr69%40ptyes"));
  assert.equal(new URL(o1.order.upi_intent).searchParams.get("pn"), "prasanta kr das");
  assert.ok(o1.order.upi_intent.includes("am=5.00"));

  const res2 = await handleOwnerStage1Request(new Request("https://paynex.test/api/v1/owner/orders", {
    method: "POST",
    headers: { ...authHeader, "idempotency-key": "idem-rs5-001" },
    body: JSON.stringify({ amount_minor: 500, note: "Test Rs5" })
  }), env, "*", json);
  assert.equal(res2.status, 200);
  assert.equal((await res2.json()).order.id, o1.order.id);
  assert.equal(db.tables.owner_orders.length, 1);

  // Confirm without attestation -> 400
  const badConfirm = await handleOwnerStage1Request(new Request(`https://paynex.test/api/v1/owner/orders/${o1.order.id}/confirm`, {
    method: "POST", headers: authHeader, body: JSON.stringify({ attestation: false, utr: "412345678901" })
  }), env, "*", json);
  assert.equal(badConfirm.status, 400);

  // Confirm with attestation -> confirmed + exactly 1 ledger entry
  const goodConfirm = await handleOwnerStage1Request(new Request(`https://paynex.test/api/v1/owner/orders/${o1.order.id}/confirm`, {
    method: "POST", headers: authHeader, body: JSON.stringify({ attestation: true, utr: "412345678901" })
  }), env, "*", json);
  assert.equal(goodConfirm.status, 200);
  assert.equal(db.tables.ledger_entries.length, 1);
  assert.equal(db.tables.ledger_entries[0].bank_verified, 0);

  // Second order with same UTR -> 409 duplicate_utr + review entry
  const o2Res = await handleOwnerStage1Request(new Request("https://paynex.test/api/v1/owner/orders", {
    method: "POST",
    headers: { ...authHeader, "idempotency-key": "idem-rs5-002" },
    body: JSON.stringify({ amount_minor: 500 })
  }), env, "*", json);
  const o2 = await o2Res.json();
  const dupConfirm = await handleOwnerStage1Request(new Request(`https://paynex.test/api/v1/owner/orders/${o2.order.id}/confirm`, {
    method: "POST", headers: authHeader, body: JSON.stringify({ attestation: true, utr: "412345678901" })
  }), env, "*", json);
  assert.equal(dupConfirm.status, 409);
  assert.equal((await dupConfirm.json()).code, "duplicate_utr");
  assert.equal(db.tables.owner_utr_reviews.length, 1);
});

test("Stage 1: expired payment link refused (410) and wrong-amount observation (Rs4 vs Rs5) does not match", async () => {
  const db = createStage1Db();
  const env = { DB: db };
  db.tables.owner_payment_links.push({
    id: "lnk-exp-1", merchant_id: "owner-singleton", token: "expired_link_token_1234",
    label: "Expired", amount_minor: 500, currency: "INR", enabled: 1, max_uses: 5, uses: 0,
    expires_at: new Date(Date.now() - 60000).toISOString()
  });

  const getExp = await handleOwnerStage1Request(new Request("https://paynex.test/api/v1/checkout/expired_link_token_1234"), env, "*", json);
  assert.equal(getExp.status, 410);
  assert.equal((await getExp.json()).reason, "link_expired");

  const claimExp = await handleOwnerStage1Request(new Request("https://paynex.test/api/v1/checkout/expired_link_token_1234/claim", { method: "POST" }), env, "*", json);
  assert.equal(claimExp.status, 410);
  assert.equal(db.tables.owner_orders.length, 0);

  // Wrong-amount observation: Rs4 (400 paise) vs Rs5 order (500 paise)
  const now = new Date().toISOString();
  const order = { id: "ord-rs5", payable_amount_minor: 500, created_at: now, expires_at: new Date(Date.now() + 600000).toISOString() };
  const obsRs4 = { direction: "credit", currency: "INR", amount_minor: 400, observed_at: now };
  assert.equal(observationFitsOrder(obsRs4, order), false);
  assert.equal(matchObservation(obsRs4, [order]).status, "none");
});
