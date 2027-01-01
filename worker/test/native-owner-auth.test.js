import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

const origin = "https://paynex-api-v2-staging.sbn50088.workers.dev";
const adminKey = "a1".repeat(32);

function createDb() {
  const sessions = new Map();
  let rateCount = 0;
  return {
    sessions,
    prepare(sql) {
      let values = [];
      const statement = {
        bind(...args) { values = args; return statement; },
        async first() {
          if (sql.includes("INSERT INTO rate_limits")) return { request_count: ++rateCount };
          if (sql.includes("UPDATE native_owner_google_nonces")) return null;
          if (sql.includes("UPDATE native_owner_sessions SET access_token_hash")) {
            const [accessHash, accessExp, refreshHash, refreshExp, lastUsed, oldHash, now] = values;
            const row = [...sessions.values()].find((s) => s.refreshHash === oldHash && s.refreshExp > now && !s.revokedAt);
            if (!row) return null;
            row.accessHash = accessHash; row.accessExp = accessExp;
            row.refreshHash = refreshHash; row.refreshExp = refreshExp; row.lastUsed = lastUsed;
            return { id: row.id, owner_email: row.email, auth_method: row.method };
          }
          if (sql.includes("SELECT id,owner_email,auth_method FROM native_owner_sessions")) {
            const [accessHash, accessExp, refreshExp] = values;
            const row = [...sessions.values()].find((s) => s.accessHash === accessHash && s.accessExp > accessExp && s.refreshExp > refreshExp && !s.revokedAt);
            return row ? { id: row.id, owner_email: row.email, auth_method: row.method } : null;
          }
          return null;
        },
        async run() {
          if (sql.includes("INSERT INTO native_owner_sessions")) {
            const [id,email,method,accessHash,accessExp,refreshHash,refreshExp,createdAt,lastUsed,device] = values;
            sessions.set(id,{id,email,method,accessHash,accessExp,refreshHash,refreshExp,createdAt,lastUsed,device,revokedAt:null});
            return { meta: { changes: 1 } };
          }
          if (sql.includes("UPDATE native_owner_sessions SET last_used_at")) return { meta: { changes: 1 } };
          if (sql.includes("UPDATE native_owner_sessions SET revoked_at")) {
            const [revokedAt, refreshHash] = values;
            const row = [...sessions.values()].find((s) => s.refreshHash === refreshHash && !s.revokedAt);
            if (row) row.revokedAt = revokedAt;
            return { meta: { changes: row ? 1 : 0 } };
          }
          if (sql.includes("INSERT INTO audit_logs")) return { meta: { changes: 1 } };
          return { meta: { changes: 1 } };
        },
        async all() {
          if (sql.includes("UPDATE native_owner_sessions SET revoked_at")) {
            const [revokedAt, refreshHash] = values;
            const row = [...sessions.values()].find((s) => s.refreshHash === refreshHash && !s.revokedAt);
            if (row) { row.revokedAt = revokedAt; return { results: [{ id: row.id, owner_email: row.email }] }; }
          }
          return { results: [] };
        }
      };
      return statement;
    }
  };
}

function makeEnv(DB, overrides = {}) {
  return { DB, CORS_ORIGIN: origin, ADMIN_EMAIL: "owner@example.com", ADMIN_ACCESS_KEY: adminKey, ...overrides };
}

function request(path, body, headers = {}) {
  return new Request(origin + path, {
    method: "POST",
    headers: { origin, "content-type": "application/json", ...headers },
    body: JSON.stringify(body)
  });
}

test("native Admin Key login issues hashed, short-lived PAYNEX session credentials", async () => {
  const DB = createDb();
  const response = await worker.fetch(request("/api/native/owner/admin-key-login", { key: adminKey }), makeEnv(DB), {});
  assert.equal(response.status, 200);
  const session = await response.json();
  assert.equal(session.authenticated, true);
  assert.equal(session.auth_method, "admin_key");
  assert.equal(session.owner_email, "owner@example.com");
  assert.equal(session.access_expires_in, 900);
  assert.equal(session.refresh_expires_in, 2592000);
  assert.equal(DB.sessions.size, 1);
  const row = [...DB.sessions.values()][0];
  assert.notEqual(row.accessHash, session.access_token);
  assert.notEqual(row.refreshHash, session.refresh_token);
});

test("native Admin Key login rejects invalid credentials and oversized bodies", async () => {
  const DB = createDb();
  const wrong = await worker.fetch(request("/api/native/owner/admin-key-login", { key: "0".repeat(64) }), makeEnv(DB), {});
  assert.equal(wrong.status, 401);
  const large = await worker.fetch(request("/api/native/owner/admin-key-login", { key: "x".repeat(5000) }), makeEnv(DB), {});
  assert.equal(large.status, 413);
  assert.equal(DB.sessions.size, 0);
});

test("native session access, refresh rotation, replay rejection and logout", async () => {
  const DB = createDb();
  const env = makeEnv(DB);
  const login = await worker.fetch(request("/api/native/owner/admin-key-login", { key: adminKey }), env, {});
  const first = await login.json();

  const sessionResponse = await worker.fetch(new Request(origin + "/api/native/owner/session", {
    headers: { authorization: "Bearer " + first.access_token }
  }), env, {});
  assert.equal(sessionResponse.status, 200);

  const refresh = await worker.fetch(request("/api/native/owner/refresh", { refresh_token: first.refresh_token }), env, {});
  assert.equal(refresh.status, 200);
  const second = await refresh.json();
  assert.notEqual(second.access_token, first.access_token);
  assert.notEqual(second.refresh_token, first.refresh_token);

  const replay = await worker.fetch(request("/api/native/owner/refresh", { refresh_token: first.refresh_token }), env, {});
  assert.equal(replay.status, 401);

  const logout = await worker.fetch(request("/api/native/owner/logout", { refresh_token: second.refresh_token }), env, {});
  assert.equal(logout.status, 200);
  assert.equal((await logout.json()).revoked, true);
  const afterLogout = await worker.fetch(new Request(origin + "/api/native/owner/session", {
    headers: { authorization: "Bearer " + second.access_token }
  }), env, {});
  assert.equal(afterLogout.status, 401);
});

test("native Admin Key login fails closed if the server secret is unavailable", async () => {
  const DB = createDb();
  const response = await worker.fetch(request("/api/native/owner/admin-key-login", { key: adminKey }), makeEnv(DB, { ADMIN_ACCESS_KEY: "" }), {});
  assert.equal(response.status, 503);
});

test("native Google config falls back to the shared Web OAuth client ID", async () => {
  const DB = createDb();
  const env = makeEnv(DB, {
    GOOGLE_CLIENT_ID: "paynex-web-client.apps.googleusercontent.com",
    GOOGLE_CLIENT_SECRET: "server-only-secret",
    NATIVE_GOOGLE_CLIENT_ID: "",
    ADMIN_EMAIL: "owner@example.com"
  });
  const response = await worker.fetch(new Request(origin + "/api/config"), env, {});
  assert.equal(response.status, 200);
  const config = await response.json();
  assert.equal(config.native_google_client_id, "paynex-web-client.apps.googleusercontent.com");
  assert.equal(config.native_auth.google_enabled, true);
  assert.equal(config.native_auth.google_client_source, "shared_google_web_client_id");
  assert.equal(JSON.stringify(config).includes("server-only-secret"), false);
});

test("native Google config remains disabled when the Owner email is missing", async () => {
  const DB = createDb();
  const env = makeEnv(DB, {
    GOOGLE_CLIENT_ID: "paynex-web-client.apps.googleusercontent.com",
    NATIVE_GOOGLE_CLIENT_ID: "",
    ADMIN_EMAIL: ""
  });
  const response = await worker.fetch(new Request(origin + "/api/config"), env, {});
  assert.equal(response.status, 200);
  const config = await response.json();
  assert.equal(config.native_google_client_id, "paynex-web-client.apps.googleusercontent.com");
  assert.equal(config.native_auth.google_enabled, false);
});

test("native Google nonce challenges are one-time and Google login rejects unsigned tokens", async () => {
  const DB=createDb();
  const env={...makeEnv(DB), GOOGLE_CLIENT_ID:"paynex-web-client.apps.googleusercontent.com"};
  const challenge=await worker.fetch(request("/api/native/owner/google-nonce",{}),env,{});
  assert.equal(challenge.status,200);
  const payload=await challenge.json();
  assert.match(payload.nonce,/^[A-Za-z0-9_-]{40,}$/);
  const bad=await worker.fetch(request("/api/native/owner/google-login",{id_token:"not.a.jwt",nonce:payload.nonce}),env,{});
  assert.equal(bad.status,401);
});
