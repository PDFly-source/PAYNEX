import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import workerApp from "../src/index.js";

const migration = await readFile(new URL("../migrations/0010_better_auth_core.sql", import.meta.url), "utf8");
const auth = await readFile(new URL("../src/auth.js", import.meta.url), "utf8");
const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
const dashboard = await readFile(new URL("../../dashboard/index.html", import.meta.url), "utf8");
const adminDashboard = await readFile(new URL("../../dashboard/admin.html", import.meta.url), "utf8");

test("Better Auth migration creates core identity and session tables", () => {
  for (const table of ["user", "session", "account", "verification"]) {
    assert.match(migration, new RegExp("CREATE TABLE IF NOT EXISTS " + table + "\\b"));
  }
  assert.match(migration, /FOREIGN KEY|REFERENCES user\(id\)/);
});

test("PAYNEX auth configuration enables Google and sender-gated email/password", () => {
  assert.match(auth, /emailAndPassword:\s*\{/);
  assert.match(auth, /requireEmailVerification:\s*true/);
  assert.match(auth, /socialProviders:\s*\{\s*google:/);
  assert.match(auth, /sendVerificationEmail:/);
  assert.match(auth, /sendResetPassword:/);
  assert.match(auth, /useSecureCookies:\s*true/);
});

test("Worker mounts auth endpoints and gates merchant session access", () => {
  assert.match(worker, /url\.pathname\.startsWith\("\/api\/auth\/"\)/);
  assert.match(worker, /auth\.api\.getSession\(\{ headers: request\.headers \}\)/);
  assert.match(worker, /session\.user\.emailVerified !== true/);
  assert.match(worker, /status='active'/);
});

test("Dashboard exposes Google, email sign-in and password reset", () => {
  for (const id of ["googleSignIn", "authEmail", "authPassword", "forgotPassword"]) {
    assert.match(adminDashboard, new RegExp('id="' + id + '"'));
  }
});

test("email/password sign-up is disabled until a verified transactional sender is configured", () => {
  assert.match(auth, /enabled: Boolean\(env\.RESEND_FROM_EMAIL\)/);
  assert.match(auth, /sendOnSignUp: Boolean\(env\.RESEND_FROM_EMAIL\)/);
});


function adminAuthEnv(secret = "12345678901234567890123456789012") {
  const DB = {
    prepare(sql) {
      const statement = {
        bind() { return statement; },
        async first() {
          if (sql.includes("INSERT INTO rate_limits")) return { request_count: 1 };
          return null;
        },
        async run() { return { meta: { changes: 1 } }; },
        async all() { return { results: [] }; }
      };
      return statement;
    }
  };
  return { DB, ADMIN_ACCESS_KEY: secret, APP_ENV: "staging", CORS_ORIGIN: "https://paynex-api-v2-staging.sbn50088.workers.dev" };
}

test("admin secret key login issues an HttpOnly Secure SameSite=Strict session accepted by admin routes", async () => {
  const secret = "12345678901234567890123456789012";
  const env = adminAuthEnv(secret);
  const login = await workerApp.fetch(new Request("https://paynex-api-v2-staging.sbn50088.workers.dev/api/admin/key-login", {
    method: "POST",
    headers: { origin: "https://paynex-api-v2-staging.sbn50088.workers.dev", "content-type": "application/json" },
    body: JSON.stringify({ key: secret })
  }), env, {});
  assert.equal(login.status, 200);
  const result = await login.json();
  assert.equal(result.authenticated, true);
  assert.equal(result.auth_method, "secret_key");
  const cookieHeader = login.headers.get("set-cookie");
  assert.match(cookieHeader, /HttpOnly/);
  assert.match(cookieHeader, /Secure/);
  assert.match(cookieHeader, /SameSite=Strict/);
  assert.doesNotMatch(cookieHeader, new RegExp(secret));
  const cookie = cookieHeader.split(";")[0];
  const session = await workerApp.fetch(new Request("https://paynex-api-v2-staging.sbn50088.workers.dev/api/admin/session", {
    headers: { cookie }
  }), env, {});
  assert.equal(session.status, 200);
  assert.equal((await session.json()).auth_method, "secret_key");
});

test("admin secret key login rejects wrong keys and cross-origin requests", async () => {
  const env = adminAuthEnv("12345678901234567890123456789012");
  const wrong = await worker.fetch(new Request("https://paynex-api-v2-staging.sbn50088.workers.dev/api/admin/key-login", {
    method: "POST",
    headers: { origin: "https://paynex-api-v2-staging.sbn50088.workers.dev", "content-type": "application/json" },
    body: JSON.stringify({ key: "99999999999999999999999999999999" })
  }), env, {});
  assert.equal(wrong.status, 401);
  const crossOrigin = await worker.fetch(new Request("https://paynex-api-v2-staging.sbn50088.workers.dev/api/admin/key-login", {
    method: "POST",
    headers: { origin: "https://attacker.example", "content-type": "application/json" },
    body: JSON.stringify({ key: "PAYNEX-test-admin-secret-key-0123456789" })
  }), env, {});
  assert.equal(crossOrigin.status, 403);
});

test("admin secret-key session is cleared by the same-origin logout endpoint", async () => {
  const env = adminAuthEnv("12345678901234567890123456789012");
  const logout = await worker.fetch(new Request("https://paynex-api-v2-staging.sbn50088.workers.dev/api/admin/key-logout", {
    method: "POST",
    headers: { origin: "https://paynex-api-v2-staging.sbn50088.workers.dev" }
  }), env, {});
  assert.equal(logout.status, 200);
  assert.match(logout.headers.get("set-cookie"), /Max-Age=0/);
});

test("admin secret-key login is server-verified and protected by a secure signed cookie", () => {
  for (const token of [
    "ADMIN_ACCESS_KEY",
    "ADMIN_KEY_SESSION_SECONDS",
    "__Host-paynex_admin_key",
    "HttpOnly",
    "SameSite=Strict",
    "crypto.subtle.sign",
    "verifyAdminKeySession",
    "/api/admin/key-login",
    "/api/admin/key-logout",
    "/api/admin/session"
  ]) assert.ok(worker.includes(token), "Missing admin key security feature: " + token);
  assert.match(worker, /routeClass === "admin-key-login" \? 5/);
  assert.match(worker, /return \{ limited: routeClass === "admin-key-login"/);
});

test("admin portal offers both Google and secret-key login without browser key storage", () => {
  for (const id of ["googleAdminSignIn", "adminSecretForm", "adminSecretKey", "adminSecretSubmit"]) {
    assert.match(dashboard, new RegExp('id="' + id + '"'));
  }
  assert.ok(adminDashboard.includes("/api/admin/key-login"));
  assert.ok(adminDashboard.includes("/api/admin/key-logout"));
  assert.doesNotMatch(adminDashboard, /localStorage\.(?:setItem|getItem).*adminSecretKey/i);
  assert.doesNotMatch(adminDashboard, /sessionStorage\.(?:setItem|getItem).*adminSecretKey/i);
});
