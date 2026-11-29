import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration = await readFile(new URL("../migrations/0010_better_auth_core.sql", import.meta.url), "utf8");
const auth = await readFile(new URL("../src/auth.js", import.meta.url), "utf8");
const worker = await readFile(new URL("../src/index.js", import.meta.url), "utf8");
const dashboard = await readFile(new URL("../../dashboard/index.html", import.meta.url), "utf8");
const adminDashboard = await readFile(new URL("../../dashboard/admin.html", import.meta.url), "utf8");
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

test("Merchant dashboard exposes Google, email sign-in and password reset", () => {
  for (const id of ["googleSignIn", "authEmail", "authPassword", "forgotPassword"]) {
    assert.match(adminDashboard, new RegExp('id="' + id + '"'));
  }
});

test("email/password sign-up is disabled until a verified transactional sender is configured", () => {
  assert.match(auth, /enabled: Boolean\(env\.RESEND_FROM_EMAIL\)/);
  assert.match(auth, /sendOnSignUp: Boolean\(env\.RESEND_FROM_EMAIL\)/);
});

