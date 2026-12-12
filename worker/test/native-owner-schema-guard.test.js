import test from "node:test";
import assert from "node:assert/strict";
import { handleNativeOwnerAuthRequest } from "../src/native-owner-auth.js";

function dbThrowing(message) {
  return { prepare() { return { first: async () => { throw new Error(message); }, bind: () => ({ first: async () => { throw new Error(message); }, run: async () => { throw new Error(message); } }), run: async () => { throw new Error(message); } }; } };
}
function dbWorking() {
  const stmt = { first: async () => null, bind: () => stmt, run: async () => ({ meta: {} }) };
  return { prepare: () => stmt };
}

test("native routes fail closed with an explicit 503 before migration 0037 is applied", async () => {
  const request = new Request("https://paynex.test/api/native/owner/session", { method: "GET" });
  const res = await handleNativeOwnerAuthRequest(request, { DB: dbThrowing("D1_ERROR: no such table: native_owner_sessions") }, "*");
  assert.equal(res.status, 503);
  const body = await res.json();
  assert.equal(body.code, "native_sessions_not_provisioned");
  assert.match(body.error, /0037_native_owner_sessions/);
});

test("the guard does not block native routes once the schema exists", async () => {
  const request = new Request("https://paynex.test/api/native/owner/session", { method: "GET" });
  const res = await handleNativeOwnerAuthRequest(request, { DB: dbWorking() }, "*");
  assert.notEqual(res.status, 503);
  const body = await res.json();
  assert.notEqual(body.code, "native_sessions_not_provisioned");
});
