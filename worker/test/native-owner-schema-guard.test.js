import test from "node:test";
import assert from "node:assert/strict";
import { handleNativeOwnerAuthRequest } from "../src/native-owner-auth.js";

// Order matters: the module caches a positive schema probe, so every
// "migration absent" case must run before any "migration present" case.
const MISSING = "D1_ERROR: no such table: native_owner_sessions";

function dbThrowing(message) {
  const fail = async () => { throw new Error(message); };
  const stmt = { first: fail, bind: () => stmt, run: fail, all: fail };
  return { prepare: () => stmt };
}
function dbWorking() {
  const stmt = { first: async () => null, bind: () => stmt, run: async () => ({ meta: {} }), all: async () => ({ results: [] }) };
  return { prepare: () => stmt };
}

async function call(path, method, env, init = {}) {
  const request = new Request("https://paynex.test" + path, { method, ...init });
  return handleNativeOwnerAuthRequest(request, env, "*");
}

function assertFailsClosed(res, label) {
  assert.equal(res.status, 503, label + " must return 503, not 500");
  const body = res.__body;
  assert.equal(body.code, "native_sessions_not_provisioned", label + " must carry the guard code");
  assert.match(body.error, /0037_native_owner_sessions/, label + " must name the migration");
  // No partially created session may leak out of a failed login.
  for (const key of ["access_token", "refresh_token", "session_id", "access_expires_in", "refresh_expires_in"]) {
    assert.equal(body[key], undefined, label + " must not return " + key);
  }
}

const absent = { DB: dbThrowing(MISSING) };

test("migration absent: session read fails closed", async () => {
  const res = await call("/api/native/owner/session", "GET", absent);
  res.__body = await res.json();
  assertFailsClosed(res, "session read");
});

test("migration absent: admin key login fails closed", async () => {
  const res = await call("/api/native/owner/admin-key-login", "POST", absent, {
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ admin_key: "x".repeat(64) })
  });
  res.__body = await res.json();
  assertFailsClosed(res, "admin key login");
});

test("migration absent: Google login fails closed", async () => {
  const res = await call("/api/native/owner/google-login", "POST", absent, {
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ credential: "header.payload.signature", nonce: "n" })
  });
  res.__body = await res.json();
  assertFailsClosed(res, "Google login");
});

test("migration absent: refresh fails closed", async () => {
  const res = await call("/api/native/owner/refresh", "POST", absent, {
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ refresh_token: "r".repeat(43) })
  });
  res.__body = await res.json();
  assertFailsClosed(res, "refresh");
});

test("migration absent: logout fails closed", async () => {
  const res = await call("/api/native/owner/logout", "POST", absent, {
    headers: { authorization: "Bearer " + "a".repeat(43) }
  });
  res.__body = await res.json();
  assertFailsClosed(res, "logout");
});

test("migration present: guard releases and login without credentials is a 4xx, never a 503", async () => {
  const env = { DB: dbWorking(), ADMIN_ACCESS_KEY: "f".repeat(64), ADMIN_EMAIL: "owner@example.com" };
  const res = await call("/api/native/owner/admin-key-login", "POST", env, {
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ admin_key: "wrong" })
  });
  assert.notEqual(res.status, 503);
  assert.ok(res.status >= 400 && res.status < 500, "expected a client error, got " + res.status);
  const body = await res.json();
  assert.notEqual(body.code, "native_sessions_not_provisioned");
  assert.equal(body.access_token, undefined);
  assert.equal(body.refresh_token, undefined);
});
