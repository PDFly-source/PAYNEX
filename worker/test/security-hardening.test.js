import test from "node:test";
import assert from "node:assert/strict";
import { applySecurityHeaders, BASE_HEADERS, CSP_ENFORCE, CSP_REPORT_ONLY } from "../src/security-headers.js";
import { pruneRateLimits, RATE_LIMIT_RETENTION_SECONDS } from "../src/rate-limits.js";

const html = () => new Response("<html>ok</html>", { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
const json = () => new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });

test("HTML responses get the base headers plus an enforcing frame-ancestors policy", async () => {
  const response = applySecurityHeaders(html());
  for (const [name, value] of Object.entries(BASE_HEADERS)) {
    assert.equal(response.headers.get(name), value, name);
  }
  assert.equal(response.headers.get("content-security-policy"), CSP_ENFORCE);
  assert.equal(response.headers.get("content-security-policy-report-only"), CSP_REPORT_ONLY);
  assert.equal(await response.text(), "<html>ok</html>");
});

test("JSON responses get the base headers and no CSP", () => {
  const response = applySecurityHeaders(json());
  assert.equal(response.headers.get("x-frame-options"), "DENY");
  assert.equal(response.headers.get("content-security-policy"), null);
  assert.equal(response.headers.get("content-security-policy-report-only"), null);
});

test("an existing header is never overwritten", () => {
  const response = new Response("x", { status: 200, headers: { "content-type": "text/html", "x-frame-options": "SAMEORIGIN" } });
  assert.equal(applySecurityHeaders(response).headers.get("x-frame-options"), "SAMEORIGIN");
});

test("status and statusText survive the rewrite", () => {
  const response = applySecurityHeaders(new Response("nope", { status: 404, statusText: "Not Found", headers: { "content-type": "text/plain" } }));
  assert.equal(response.status, 404);
  assert.equal(response.statusText, "Not Found");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
});

test("protocol upgrades pass through untouched", () => {
  const upgrade = { status: 101, headers: new Headers(), body: null, webSocket: {} };
  assert.equal(applySecurityHeaders(upgrade), upgrade);
});

test("prune deletes rows older than the retention window", async () => {
  const calls = [];
  const env = {
    DB: {
      prepare(sql) {
        calls.push(sql);
        return { bind: (value) => ({ run: async () => ({ meta: { changes: 7 } }) , boundValue: value }) };
      },
    },
  };
  const result = await pruneRateLimits(env);
  assert.deepEqual(result, { pruned: true, deleted: 7 });
  assert.match(calls[0], /DELETE FROM rate_limits WHERE window_started_at < unixepoch\(\) - \?/);
});

test("a prune failure is swallowed so the scheduled batch cannot fail", async () => {
  const env = { DB: { prepare() { throw new Error("d1_unavailable"); } } };
  const result = await pruneRateLimits(env);
  assert.equal(result.pruned, false);
  assert.match(result.reason, /d1_unavailable/);
});

test("prune without a database binding is a no-op", async () => {
  assert.deepEqual(await pruneRateLimits({}), { pruned: false, reason: "no_database" });
});

test("retention window is one day", () => {
  assert.equal(RATE_LIMIT_RETENTION_SECONDS, 86400);
});
