// Rate-cap hardening for the CSP report collector.
//
// The collector is a report-only observation endpoint, so these tests pin the two
// bounds that keep it cheap: one stored report per request, and 20 requests per
// client per minute. They also re-assert the privacy rules around the cap, because a
// tighter limit must not weaken sanitisation or start logging payload data.
import test from "node:test";
import assert from "node:assert/strict";
import {
  CSP_LIMITS,
  handleCspReportRequest,
  pruneCspReports,
  parseReports
} from "../src/csp-reports.js";

const BODY_ONE = JSON.stringify({
  "csp-report": {
    "document-uri": "https://paynex.test/admin?token=super-secret#frag",
    "blocked-uri": "https://evil.example/steal?cookie=1",
    "effective-directive": "script-src",
    disposition: "report",
    "source-file": "https://paynex.test/app.js?cache=2",
    "line-number": 7,
    sample: "<script>alert('secret')</script>"
  }
});

const BODY_MANY = JSON.stringify([
  { type: "csp-violation", body: { "document-uri": "https://paynex.test/one", "effective-directive": "script-src" } },
  { type: "csp-violation", body: { "document-uri": "https://paynex.test/two", "effective-directive": "style-src" } },
  { type: "csp-violation", body: { "document-uri": "https://paynex.test/three", "effective-directive": "img-src" } }
]);

function makeEnv({ counts = null, failLimiter = false, failStore = false } = {}) {
  const inserted = [];
  const pruned = [];
  let call = 0;
  return {
    inserted,
    pruned,
    DB: {
      prepare(sql) {
        return {
          args: [],
          bind(...args) {
            this.args = args;
            return this;
          },
          async first() {
            if (failLimiter) throw new Error("d1 down");
            if (/rate_limits/.test(sql)) {
              if (Array.isArray(counts)) return { request_count: counts[call++] };
              call += 1;
              return { request_count: call };
            }
            return null;
          },
          async run() {
            if (/DELETE FROM csp_reports/.test(sql)) {
              pruned.push(this.args[0]);
              return { meta: { changes: 3 } };
            }
            if (failStore) throw new Error("d1 down");
            inserted.push({ sql, args: this.args });
            return { meta: { changes: 1 } };
          }
        };
      }
    }
  };
}

function request({ method = "POST", path = "/api/csp-report", body = "", headers = {} } = {}) {
  return { method, url: `https://paynex.test${path}`, headers: new Headers(headers), text: async () => body };
}

test("the shipped caps are one report per request and 20 per minute", () => {
  assert.equal(CSP_LIMITS.maxReportsPerRequest, 1);
  assert.equal(CSP_LIMITS.rateLimitPerMinute, 20);
  assert.equal(CSP_LIMITS.maxBodyBytes, 8192);
  assert.equal(CSP_LIMITS.retentionDays, 14);
});

test("a single well formed report is accepted and stored once", async () => {
  const env = makeEnv();
  const response = await handleCspReportRequest(request({ body: BODY_ONE }), env);
  assert.equal(response.status, 204);
  assert.equal(env.inserted.length, 1);
  assert.equal(await response.text(), "");
});

test("a batched body is limited to one report instead of fanning out into storage", async () => {
  assert.equal(parseReports(JSON.parse(BODY_MANY)).length, 1);
  const env = makeEnv();
  const response = await handleCspReportRequest(request({ body: BODY_MANY }), env);
  assert.equal(response.status, 204);
  assert.equal(env.inserted.length, 1);
  const stored = env.inserted[0].args.join("|");
  assert.equal(stored.includes("/one"), true);
  assert.equal(stored.includes("/two"), false);
  assert.equal(stored.includes("/three"), false);
});

test("twenty requests inside one window are accepted", async () => {
  const env = makeEnv();
  for (let i = 0; i < 20; i += 1) {
    const response = await handleCspReportRequest(request({ body: BODY_ONE }), env);
    assert.equal(response.status, 204, `request ${i + 1} should be accepted`);
  }
  assert.equal(env.inserted.length, 20);
});

test("the twenty first request inside one window returns 429 and stores nothing", async () => {
  const env = makeEnv();
  for (let i = 0; i < 20; i += 1) {
    await handleCspReportRequest(request({ body: BODY_ONE }), env);
  }
  const before = env.inserted.length;
  const response = await handleCspReportRequest(request({ body: BODY_ONE }), env);
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("retry-after"), "60");
  assert.equal(env.inserted.length, before);
  assert.equal(await response.text(), "");
});

test("a limiter that reports a count at the cap still rejects the next request", async () => {
  const env = makeEnv({ counts: [20] });
  const atCap = await handleCspReportRequest(request({ body: BODY_ONE }), env);
  assert.equal(atCap.status, 204);
  const over = makeEnv({ counts: [21] });
  const rejected = await handleCspReportRequest(request({ body: BODY_ONE }), over);
  assert.equal(rejected.status, 429);
  assert.equal(over.inserted.length, 0);
});

test("an oversized body is rejected with 413 before parsing", async () => {
  const big = "x".repeat(CSP_LIMITS.maxBodyBytes + 1);
  const declared = await handleCspReportRequest(
    request({ body: big, headers: { "content-length": String(CSP_LIMITS.maxBodyBytes + 1) } }),
    makeEnv()
  );
  assert.equal(declared.status, 413);
  const actual = await handleCspReportRequest(request({ body: big }), makeEnv());
  assert.equal(actual.status, 413);
  const exactlyAtLimit = await handleCspReportRequest(
    request({ body: JSON.stringify({ "csp-report": { "effective-directive": "script-src" } }) }),
    makeEnv()
  );
  assert.equal(exactlyAtLimit.status, 204);
});

test("stored fields stay sanitised, hashed and free of client identifiers", async () => {
  const env = makeEnv();
  const response = await handleCspReportRequest(
    request({
      body: BODY_ONE,
      headers: {
        "cf-connecting-ip": "203.0.113.7",
        "x-forwarded-for": "203.0.113.7",
        "user-agent": "SecretAgent/1.0 (identifiable)"
      }
    }),
    env
  );
  assert.equal(response.status, 204);
  const [row] = env.inserted;
  const flat = JSON.stringify(row.args);
  assert.equal(flat.includes("203.0.113.7"), false, "raw client IP must not be stored");
  assert.equal(flat.includes("SecretAgent"), false, "user agent must not be stored");
  assert.equal(flat.includes("super-secret"), false, "query string must be dropped");
  assert.equal(flat.includes("cookie=1"), false, "blocked query string must be dropped");
  assert.equal(flat.includes("alert("), false, "raw sample must not be stored");
  assert.equal(flat.includes("<"), false, "no markup may reach storage");
  assert.equal(row.args.includes("/admin"), true);
  assert.equal(row.args.includes("https://evil.example"), true);
  assert.equal(/^[0-9a-f]{16}$/.test(row.args.find((value) => typeof value === "string" && /^[0-9a-f]{16}$/.test(value)) || ""), true);
});

test("retention stays at fourteen days and is clamped to a safe range", async () => {
  const env = makeEnv();
  await pruneCspReports(env);
  assert.deepEqual(env.pruned, [14 * 86400]);
  const clamped = makeEnv();
  await pruneCspReports(clamped, 5000);
  assert.deepEqual(clamped.pruned, [90 * 86400]);
  const floored = makeEnv();
  await pruneCspReports(floored, 0);
  assert.deepEqual(floored.pruned, [86400]);
});

test("a report never writes payload data to the console", async () => {
  const seen = [];
  const original = { log: console.log, warn: console.warn, error: console.error, info: console.info };
  for (const level of Object.keys(original)) {
    console[level] = (...args) => seen.push([level, args.map(String).join(" ")]);
  }
  try {
    await handleCspReportRequest(request({ body: BODY_ONE }), makeEnv());
    await handleCspReportRequest(request({ body: BODY_ONE }), makeEnv({ failStore: true }));
    await handleCspReportRequest(request({ body: BODY_ONE }), makeEnv({ failLimiter: true }));
  } finally {
    Object.assign(console, original);
  }
  assert.deepEqual(seen, []);
});

test("a limiter outage fails open to a bare 204 without storage", async () => {
  const env = makeEnv({ failLimiter: true });
  const response = await handleCspReportRequest(request({ body: BODY_ONE }), env);
  assert.equal(response.status, 204);
  assert.equal(env.inserted.length, 0);
});
