// Merchant API authorisation matrix.
//
// Exercises the real Worker handler with a fake D1 so key-to-merchant
// resolution, limited-access separation and admin isolation are asserted
// without a live database, a real key or a real merchant record.

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import worker from "../src/index.js";

const FULL_KEY = "pn_live_fixture_full_scope_key_0001";
const LIMITED_KEY = "pn_test_fixture_limited_scope_key_0001";
const UNKNOWN_KEY = "pn_live_fixture_unknown_key_0002";
const MERCHANT = "m_fixture_oxigendev";
const OTHER_MERCHANT = "m_fixture_other";

const hash = (value) => createHash("sha256").update(value).digest("hex");
const FULL_HASH = hash(FULL_KEY);
const LIMITED_HASH = hash(LIMITED_KEY);

function fakeEnv({ limitedKeyRegistered = false, adminEmail } = {}) {
  const calls = [];
  const writes = [];
  return {
    calls,
    writes,
    ...(adminEmail ? { ADMIN_EMAIL: adminEmail } : {}),
    DB: {
      prepare(sql) {
        const entry = { sql, args: [] };
        calls.push(entry);
        const stmt = {
          bind(...args) { entry.args = args; return stmt; },
          async first() {
            if (/rate_limits/.test(sql)) return { request_count: 1 };
            if (/FROM api_keys k JOIN merchants m/.test(sql)) {
              return entry.args[0] === FULL_HASH ? { merchant_id: MERCHANT } : null;
            }
            if (/FROM sandbox_api_keys k JOIN merchants m/.test(sql)) {
              return limitedKeyRegistered && entry.args[0] === LIMITED_HASH
                ? { key_id: "k_fixture", merchant_id: MERCHANT }
                : null;
            }
            if (/FROM merchants WHERE id=\? AND status='active'/.test(sql)) {
              return entry.args[0] === MERCHANT
                ? { upi_id: "fixture@upi", upi_account_type: "personal", upi_ownership_verified: 0, business_name: "OxigenDev Fixture", currency: "INR" }
                : null;
            }
            if (/FROM merchants WHERE lower\(email\)/.test(sql)) return null;
            return null;
          },
          async run() { writes.push(entry); return { meta: { changes: 1 } }; },
          async all() { return { results: [] }; }
        };
        return stmt;
      }
    }
  };
}

function call(path, { method = "GET", key, env = fakeEnv() } = {}) {
  const headers = new Headers({ accept: "application/json" });
  if (key) headers.set("x-api-key", key);
  const request = new Request(`https://paynex.test${path}`, { method, headers });
  return worker.fetch(request, env).then(async (response) => ({ response, body: await response.text(), env }));
}

test("merchant route rejects a request with no key", async () => {
  const { response } = await call("/api/v1/merchant/upi");
  assert.equal(response.status, 401);
});

test("merchant route rejects an unknown key", async () => {
  const { response, body } = await call("/api/v1/merchant/upi", { key: UNKNOWN_KEY });
  assert.equal(response.status, 401);
  assert.equal(body.includes("Unauthorised"), true);
});

test("a full merchant key authenticates and only binds its own merchant", async () => {
  const { response, body, env } = await call("/api/v1/merchant/upi", { key: FULL_KEY });
  assert.equal(response.status, 200);
  assert.equal(JSON.parse(body).business_name, "OxigenDev Fixture");
  const profileQuery = env.calls.find((c) => /FROM merchants WHERE id=\? AND status='active'/.test(c.sql));
  assert.deepEqual(profileQuery.args, [MERCHANT]);
  assert.equal(env.calls.some((c) => c.args.includes(OTHER_MERCHANT)), false);
});

test("a pn_test limited key cannot reach a full merchant route", async () => {
  const { response, env } = await call("/api/v1/merchant/upi", { key: LIMITED_KEY, env: fakeEnv({ limitedKeyRegistered: true }) });
  assert.equal(response.status, 401);
  assert.equal(env.writes.length, 0);
});

test("a limited key without an owner session cannot open limited routes", async () => {
  const { response } = await call("/api/v1/limited/profile", { key: LIMITED_KEY, env: fakeEnv({ limitedKeyRegistered: true }) });
  assert.equal(response.status, 401);
});

test("a merchant key never reaches an admin surface", async () => {
  for (const path of ["/api/admin/merchants", "/api/admin/overview", "/api/admin/reconciliation", "/api/admin/audit"]) {
    const { response } = await call(path, { key: FULL_KEY });
    // With no ADMIN_EMAIL configured the admin layer fails closed with 503; with an
    // allowlist configured and no admin session it answers 401. Either way a
    // merchant key must never receive a success status.
    assert.equal([401, 503].includes(response.status), true, `${path} returned ${response.status} for a merchant key`);
  }
});

test("a merchant key gets 401 from admin surfaces once the allowlist is configured", async () => {
  const env = fakeEnv({ adminEmail: "owner@paynex.test" });
  for (const path of ["/api/admin/merchants", "/api/admin/overview"]) {
    const { response } = await call(path, { key: FULL_KEY, env });
    assert.equal(response.status, 401, `${path} must answer 401 for a merchant key`);
  }
});

test("a full key can read the payment link list without writing", async () => {
  const { response, env } = await call("/api/v1/payment-links", { key: FULL_KEY });
  assert.equal(response.status, 200);
  const mutating = env.writes.filter((w) => !/UPDATE api_keys SET last_used_at/.test(w.sql));
  assert.deepEqual(mutating, []);
});

test("H2: POST /api/v1/payment-links is retired with 410 and zero writes", async () => {
  const { response, env } = await call("/api/v1/payment-links", { method: "POST", key: LIMITED_KEY, env: fakeEnv({ limitedKeyRegistered: true }) });
  assert.equal(response.status, 410);
  assert.equal(env.writes.length, 0);
});

test("a sandbox key hash is not accepted through the live key table", async () => {
  const { response } = await call("/api/v1/merchant/upi", { key: LIMITED_KEY, env: fakeEnv({ limitedKeyRegistered: false }) });
  assert.equal(response.status, 401);
});
