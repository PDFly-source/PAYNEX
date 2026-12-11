import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

const origin = "https://paynex-api-v2-staging.sbn50088.workers.dev";
const configuredKey = "a1".repeat(32);
const now = () => Math.floor(Date.now() / 1000);

function createDb({ sessionsTable = true } = {}) {
  const sessions = new Map();
  let requests = 0;
  return {
    sessions,
    prepare(sql) {
      const statement = {
        args: [],
        bind(...args) { statement.args = args; return statement; },
        async first() {
          if (sql.includes("INSERT INTO rate_limits")) return { request_count: ++requests };
          if (sql.includes("sqlite_master")) return sessionsTable ? { name: "admin_sessions" } : null;
          if (sql.includes("FROM admin_sessions") && sql.includes("nonce_hash=?")) return sessions.get(statement.args[0]) || null;
          return null;
        },
        async all() {
          if (sql.includes("FROM admin_sessions")) {
            return { results: [...sessions.values()].sort((a, b) => b.issued_at - a.issued_at) };
          }
          return { results: [] };
        },
        async run() {
          if (sql.includes("INSERT INTO admin_sessions")) {
            const [id, nonceHash, expiresAt] = statement.args;
            sessions.set(nonceHash, { id, nonce_hash: nonceHash, issued_at: now(), expires_at: expiresAt, revoked_at: null, revoked_reason: null, last_seen_at: now() });
            return { meta: { changes: 1 } };
          }
          if (sql.includes("SET last_seen_at")) {
            const row = sessions.get(statement.args[0]);
            if (row) row.last_seen_at = now();
            return { meta: { changes: row ? 1 : 0 } };
          }
          if (sql.includes("SET revoked_at=unixepoch()")) {
            if (sql.includes("revoked_reason='revoked_all'")) {
              const except = statement.args[0] || null;
              let changed = 0;
              for (const [hash, row] of sessions) {
                if (row.revoked_at || (except && hash === except)) continue;
                row.revoked_at = now(); row.revoked_reason = "revoked_all"; changed += 1;
              }
              return { meta: { changes: changed } };
            }
            if (sql.includes("WHERE nonce_hash=?")) {
              const row = sessions.get(statement.args[1]);
              if (!row || row.revoked_at) return { meta: { changes: 0 } };
              row.revoked_at = now(); row.revoked_reason = statement.args[0];
              return { meta: { changes: 1 } };
            }
            if (sql.includes("WHERE id=?")) {
              for (const row of sessions.values()) {
                if (row.id === statement.args[1] && !row.revoked_at) {
                  row.revoked_at = now(); row.revoked_reason = statement.args[0];
                  return { meta: { changes: 1 } };
                }
              }
              return { meta: { changes: 0 } };
            }
          }
          return { meta: { changes: 1 } };
        }
      };
      return statement;
    }
  };
}

const env = (DB) => ({ DB, APP_ENV: "staging", CORS_ORIGIN: origin, ADMIN_EMAIL: "admin@example.com", ADMIN_ACCESS_KEY: configuredKey });

async function login(DB) {
  const response = await worker.fetch(new Request(origin + "/api/admin/key-login", {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ key: configuredKey })
  }), env(DB), {});
  assert.equal(response.status, 200);
  return (response.headers.get("set-cookie") || "").split(";")[0];
}

const withCookie = (path, cookie, method = "GET") => new Request(origin + path, {
  method,
  headers: { origin, cookie, "content-type": "application/json" }
});

test("a tracked secret-key login is recorded and accepted", async () => {
  const DB = createDb();
  const cookie = await login(DB);
  assert.equal(DB.sessions.size, 1);

  const response = await worker.fetch(withCookie("/api/admin/sessions", cookie), env(DB), {});
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.sessions.length, 1);
  assert.equal(body.sessions[0].active, true);
  const serialized = JSON.stringify(body);
  assert.equal(serialized.includes("nonce"), false, "session listing must not expose nonce material");
  assert.equal(serialized.includes("hash"), false, "session listing must not expose stored hashes");
});

test("revoking one session rejects that cookie and keeps the other", async () => {
  const DB = createDb();
  const cookieA = await login(DB);
  const cookieB = await login(DB);
  const sessionId = [...DB.sessions.values()][0].id;

  const revoke = await worker.fetch(withCookie("/api/admin/sessions/" + sessionId + "/revoke", cookieA, "POST"), env(DB), {});
  assert.equal(revoke.status, 200);
  assert.equal((await revoke.json()).revoked, true);

  const revokedOwner = [...DB.sessions.values()].find((row) => row.id === sessionId);
  const revokedCookie = revokedOwner.revoked_reason === "admin_revoked" ? cookieA : cookieB;
  const survivorCookie = revokedCookie === cookieA ? cookieB : cookieA;

  assert.equal((await worker.fetch(withCookie("/api/admin/sessions", revokedCookie), env(DB), {})).status, 401);
  assert.equal((await worker.fetch(withCookie("/api/admin/sessions", survivorCookie), env(DB), {})).status, 200);
});

test("revoke-all with keep_current invalidates the other sessions only", async () => {
  const DB = createDb();
  const cookieA = await login(DB);
  const cookieB = await login(DB);

  const response = await worker.fetch(withCookie("/api/admin/sessions/revoke-all?keep_current=1", cookieA, "POST"), env(DB), {});
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.kept_current, true);
  assert.ok(body.revoked >= 1);

  const results = await Promise.all([
    worker.fetch(withCookie("/api/admin/sessions", cookieA), env(DB), {}),
    worker.fetch(withCookie("/api/admin/sessions", cookieB), env(DB), {})
  ]);
  const statuses = results.map((r) => r.status).sort();
  assert.deepEqual(statuses, [200, 401], "exactly one cookie must survive revoke-all");
});

test("logout revokes the tracked session", async () => {
  const DB = createDb();
  const cookie = await login(DB);
  const logout = await worker.fetch(withCookie("/api/admin/key-logout", cookie, "POST"), env(DB), {});
  assert.equal(logout.status, 200);
  assert.equal([...DB.sessions.values()][0].revoked_reason, "logout");
  assert.equal((await worker.fetch(withCookie("/api/admin/sessions", cookie), env(DB), {})).status, 401);
});

test("a forged or tampered cookie is rejected", async () => {
  const DB = createDb();
  const cookie = await login(DB);
  const [name, value] = cookie.split("=");
  const parts = value.split(".");
  const tampered = name + "=" + parts[0] + "." + parts[1] + "." + "A".repeat(43);
  assert.equal((await worker.fetch(withCookie("/api/admin/sessions", tampered), env(DB), {})).status, 401);
});

test("without migration 0035 the deployment keeps stateless acceptance", async () => {
  const DB = createDb({ sessionsTable: false });
  const cookie = await login(DB);
  assert.equal(DB.sessions.size, 0, "no row is written when the table is absent");
  const response = await worker.fetch(withCookie("/api/admin/sessions", cookie), env(DB), {});
  assert.equal(response.status, 503, "the listing endpoint reports that tracking is not enabled");
});
