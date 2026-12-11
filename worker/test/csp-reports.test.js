import test from "node:test";
import assert from "node:assert/strict";
import {
  cleanText,
  pathOnly,
  originOnly,
  normaliseDirective,
  normaliseDisposition,
  normaliseLineNumber,
  parseReports,
  pruneCspReports,
  handleCspReportRequest,
  isCspReportPath
} from "../src/csp-reports.js";

function makeEnv({ rateCount = 1, failLimiter = false, failStore = false } = {}) {
  const inserted = [];
  const pruned = [];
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
            if (/rate_limits/.test(sql)) return { request_count: rateCount };
            return null;
          },
          async run() {
            if (/DELETE FROM csp_reports/.test(sql)) {
              pruned.push(this.args[0]);
              return { meta: { changes: 0 } };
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
  const h = new Headers(headers);
  return { method, url: `https://paynex.test${path}`, headers: h, text: async () => body };
}

const legacyBody = JSON.stringify({
  "csp-report": {
    "document-uri": "https://paynex.test/admin?token=secret-value#frag",
    "blocked-uri": "https://evil.example/payload?x=1",
    "effective-directive": "script-src",
    disposition: "report",
    "source-file": "https://paynex.test/app.js?cache=1",
    "line-number": 42,
    sample: "<script>alert(1)</script>"
  }
});

test("cleanText strips markup and control characters and bounds length", () => {
  assert.equal(cleanText("<script>alert('x')</script>"), "scriptalert(x)/script");
  assert.equal(cleanText("a\u0000b\u001fc"), "a b c");
  assert.equal(cleanText("x".repeat(400)).length, 200);
  assert.equal(cleanText(null), "");
});

test("pathOnly keeps the path and drops the query string and fragment", () => {
  assert.equal(pathOnly("https://paynex.test/admin?token=abc#frag"), "/admin");
  assert.equal(pathOnly("/checkout?price=1"), "/checkout");
  assert.equal(pathOnly("inline"), "inline");
  assert.equal(pathOnly("data:text/html,<b>x</b>"), "data");
  assert.equal(pathOnly(""), null);
  assert.equal(pathOnly(undefined), null);
});

test("originOnly reduces to an origin and never keeps a path or query", () => {
  assert.equal(originOnly("https://evil.example/path?secret=1"), "https://evil.example");
  assert.equal(originOnly("http://a.test:8080/x"), "http://a.test:8080");
  assert.equal(originOnly("data:text/html;base64,AAA"), "data");
  assert.equal(originOnly("self"), "self");
  assert.equal(originOnly(""), null);
});

test("directive, disposition and line number are allowlisted", () => {
  assert.equal(normaliseDirective("script-src"), "script-src");
  assert.equal(normaliseDirective("STYLE-SRC-ELEM"), "style-src-elem");
  assert.equal(normaliseDirective("<img src=x>"), "unknown");
  assert.equal(normaliseDirective(""), "unknown");
  assert.equal(normaliseDirective("a".repeat(80)).length <= 41, true);
  assert.equal(normaliseDisposition("REPORT"), "report");
  assert.equal(normaliseDisposition("blocked"), "unknown");
  assert.equal(normaliseLineNumber("42"), 42);
  assert.equal(normaliseLineNumber(-1), null);
  assert.equal(normaliseLineNumber("not-a-number"), null);
});

test("parseReports accepts the legacy body and the Reporting API array", () => {
  const legacy = parseReports(JSON.parse(legacyBody));
  assert.equal(legacy.length, 1);
  assert.equal(legacy[0].document_path, "/admin");
  assert.equal(legacy[0].blocked_origin, "https://evil.example");
  assert.equal(legacy[0].effective_directive, "script-src");
  assert.equal(legacy[0].source_file, "/app.js");
  assert.equal(legacy[0].line_number, 42);

  const reporting = parseReports([
    { type: "csp-violation", body: { documentURL: "https://paynex.test/v2-payments?x=1", blockedURL: "eval", effectiveDirective: "script-src", disposition: "report", lineNumber: 7 } },
    { type: "deprecation", body: { id: "ignored" } }
  ]);
  assert.equal(reporting.length, 1);
  assert.equal(reporting[0].document_path, "/v2-payments");
  assert.equal(reporting[0].blocked_origin, "eval");
  assert.equal(reporting[0].line_number, 7);
});

test("parseReports caps a single request and rejects junk", () => {
  const many = parseReports(Array.from({ length: 12 }, () => ({ type: "csp-violation", body: { documentURL: "/a", effectiveDirective: "img-src" } })));
  // The cap tightened from 5 to 1 in the rate-cap hardening change.
  assert.equal(many.length, 1);
  assert.deepEqual(parseReports("nope"), []);
  assert.deepEqual(parseReports(null), []);
  assert.deepEqual(parseReports({ hello: "world" }), []);
});

test("path matching is exact so unrelated routes fall through", () => {
  assert.equal(isCspReportPath("/api/csp-report"), true);
  assert.equal(isCspReportPath("/api/csp-report/"), true);
  assert.equal(isCspReportPath("/api/csp-reports"), false);
  assert.equal(isCspReportPath("/api/admin/sessions"), false);
});

test("handler returns null for other paths and 405 for a non-POST", async () => {
  const env = makeEnv();
  assert.equal(await handleCspReportRequest(request({ path: "/api/admin/sessions" }), env), null);
  const response = await handleCspReportRequest(request({ method: "GET" }), env);
  assert.equal(response.status, 405);
  assert.equal(response.headers.get("allow"), "POST");
});

test("handler rejects oversize, empty and non-JSON bodies without storing anything", async () => {
  const env = makeEnv();
  assert.equal((await handleCspReportRequest(request({ body: legacyBody, headers: { "content-length": "999999" } }), env)).status, 413);
  assert.equal((await handleCspReportRequest(request({ body: "   " }), env)).status, 400);
  assert.equal((await handleCspReportRequest(request({ body: "{not json" }), env)).status, 400);
  assert.equal((await handleCspReportRequest(request({ body: JSON.stringify({ hello: "world" }) }), env)).status, 400);
  assert.equal(env.inserted.length, 0);
});

test("handler stores sanitised fields only and never the raw sample", async () => {
  const env = makeEnv();
  const response = await handleCspReportRequest(request({ body: legacyBody }), env);
  assert.equal(response.status, 204);
  assert.equal(await response.text(), "");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(env.inserted.length, 1);

  const args = env.inserted[0].args;
  const flat = args.map((value) => String(value ?? "")).join("|");
  assert.equal(flat.includes("secret-value"), false, "query string must not be stored");
  assert.equal(flat.includes("<script>"), false, "raw sample must not be stored");
  assert.equal(flat.includes("evil.example/payload"), false, "blocked path must not be stored");
  assert.equal(args.includes("/admin"), true);
  assert.equal(args.includes("https://evil.example"), true);
  assert.equal(args.some((value) => typeof value === "string" && /^[0-9a-f]{16}$/.test(value)), true, "sample must be a short hash");
});

test("handler rate limits per client and reports 429 with retry-after", async () => {
  const env = makeEnv({ rateCount: 21 });
  const response = await handleCspReportRequest(request({ body: legacyBody, headers: { "cf-connecting-ip": "203.0.113.9" } }), env);
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("retry-after"), "60");
  assert.equal(env.inserted.length, 0);
});

test("handler stays quiet when the limiter or storage is unavailable", async () => {
  const noLimiter = makeEnv({ failLimiter: true });
  assert.equal((await handleCspReportRequest(request({ body: legacyBody }), noLimiter)).status, 204);
  assert.equal(noLimiter.inserted.length, 0, "no limiter means no storage");

  const noStore = makeEnv({ failStore: true });
  assert.equal((await handleCspReportRequest(request({ body: legacyBody }), noStore)).status, 204);
});

test("pruneCspReports bounds the retention window", async () => {
  const env = makeEnv();
  await pruneCspReports(env, 0);
  await pruneCspReports(env, 999);
  await pruneCspReports(env, 14);
  assert.deepEqual(env.pruned, [86400, 7776000, 1209600]);
});
