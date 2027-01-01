import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

test("Stage 1.3: legacy /api/v1/limited/* and /api/v1/sandbox/* routes are retired with 410 Gone", async () => {
  const env = { DB: { prepare: () => ({ bind: () => ({ first: async () => null, all: async () => ({ results: [] }), run: async () => ({ meta: { changes: 0 } }) }) }) } };
  for (const [method, path] of [
    ["GET", "/api/v1/limited/profile"],
    ["GET", "/api/v1/limited/sandbox-checkouts"],
    ["POST", "/api/v1/limited/sandbox-checkouts"],
    ["GET", "/api/v1/limited/storefront"],
    ["POST", "/api/v1/limited/storefront"],
    ["GET", "/api/v1/sandbox/me"],
    ["POST", "/api/v1/sandbox/checkouts"]
  ]) {
    const res = await worker.fetch(new Request(`https://paynex-api-v2-staging.sbn50088.workers.dev${path}`, {
      method,
      headers: { "x-api-key": "pn_test_dummy" },
      body: method === "POST" ? "{}" : undefined
    }), env, {});
    assert.equal(res.status, 410, `Expected 410 for ${method} ${path}`);
    assert.equal((await res.json()).code, "legacy_endpoint_retired");
  }
});
