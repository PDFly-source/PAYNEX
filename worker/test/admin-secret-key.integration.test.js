import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

const origin = "https://paynex-api-v2-staging.sbn50088.workers.dev";
const configuredKey = "PAYNEX-ADMIN-SECRET-KEY-TEST-ONLY-32CHARS";

function createDb(limit = 100) {
  let requests = 0;
  return {
    prepare(sql) {
      const statement = {
        bind() { return statement; },
        async first() {
          if (sql.includes("INSERT INTO rate_limits")) return { request_count: ++requests > limit ? requests : requests };
          return null;
        },
        async run() { return { meta: { changes: 1 } }; },
        async all() { return { results: [] }; }
      };
      return statement;
    }
  };
}

function env(DB, overrides = {}) {
  return { DB, APP_ENV: "staging", CORS_ORIGIN: origin, ADMIN_EMAIL: "admin@example.com", ADMIN_ACCESS_KEY: configuredKey, ...overrides };
}

function loginRequest(key, headers = {}) {
  return new Request(origin + "/api/admin/key-login", {
    method: "POST",
    headers: { origin, "content-type": "application/json", ...headers },
    body: JSON.stringify({ key })
  });
}

test("admin secret-key login issues an HttpOnly secure session accepted by admin APIs", async () => {
  const DB = createDb();
  const response = await worker.fetch(loginRequest(configuredKey), env(DB), {});
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const setCookie = response.headers.get("set-cookie") || "";
  assert.match(setCookie, /^__Host-paynex_admin_key=/);
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /Secure/);
  assert.match(setCookie, /SameSite=Strict/);
  assert.doesNotMatch(setCookie, /Domain=/);
  const cookie = setCookie.split(";")[0];

  const session = await worker.fetch(new Request(origin + "/api/admin/session", {
    headers: { cookie }
  }), env(DB), {});
  assert.equal(session.status, 200);
  const payload = await session.json();
  assert.equal(payload.authenticated, true);
  assert.equal(payload.auth_method, "secret_key");
});

test("admin secret-key login rejects incorrect keys and does not issue a cookie", async () => {
  const response = await worker.fetch(loginRequest("x".repeat(40)), env(createDb()), {});
  assert.equal(response.status, 401);
  assert.equal(response.headers.get("set-cookie"), null);
});

test("admin secret-key login fails closed when no 32-character Worker secret is configured", async () => {
  const response = await worker.fetch(loginRequest(configuredKey), env(createDb(), { ADMIN_ACCESS_KEY: "too-short" }), {});
  assert.equal(response.status, 503);
});

test("admin secret-key login requires a same-origin request", async () => {
  const response = await worker.fetch(loginRequest(configuredKey, { origin: "https://attacker.example" }), env(createDb()), {});
  assert.equal(response.status, 403);
});

test("tampered admin secret-key cookies cannot open the admin session", async () => {
  const DB = createDb();
  const login = await worker.fetch(loginRequest(configuredKey), env(DB), {});
  const cookie = (login.headers.get("set-cookie") || "").split(";")[0];
  const [name, value] = cookie.split("=");
  const tampered = value.slice(0, -1) + (value.endsWith("A") ? "B" : "A");
  const response = await worker.fetch(new Request(origin + "/api/admin/session", {
    headers: { cookie: name + "=" + tampered }
  }), env(DB), {});
  assert.equal(response.status, 401);
});

test("admin secret-key logout expires the secure session cookie", async () => {
  const response = await worker.fetch(new Request(origin + "/api/admin/key-logout", {
    method: "POST",
    headers: { origin, "content-type": "application/json" }
  }), env(createDb()), {});
  assert.equal(response.status, 200);
  assert.match(response.headers.get("set-cookie") || "", /Max-Age=0/);
});
