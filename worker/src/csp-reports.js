// CSP report collector (report-only observation window).
//
// The dashboard, admin and checkout pages use inline scripts and styles, so the
// full policy ships as Content-Security-Policy-Report-Only. Without a collector
// those violations are invisible, which is why enforcement cannot be decided yet.
//
// Design rules, in the order they matter:
//  1. Nothing from the payload is stored verbatim. Every field goes through an
//     allowlist or a reducer (path only, origin only, directive whitelist), and the
//     raw sample is replaced by a short hash.
//  2. Stored values can never become markup: angle brackets, quotes, backticks and
//     control characters are stripped before the value reaches the database.
//  3. The body is bounded before parsing, so a large or hostile report cannot cost
//     unbounded memory or storage.
//  4. Reports are rate limited per hashed client address, 20 requests per client per
//     minute. The address itself is never stored, only used as a rate-limit key, and
//     the user agent is never read at all.
//  5. A report endpoint must never break a page: every failure path returns a small
//     status and no body, and a storage failure is swallowed after the response.

const MAX_BODY_BYTES = 8192;
// One stored report per request. A browser sends a violation as its own request, so
// a batched body is either a broken client or an attempt to inflate storage; the
// first report is kept and the rest are dropped rather than rejected outright, so a
// real page is never broken by its own report.
const MAX_REPORTS_PER_REQUEST = 1;
// 20 report requests per client per minute. A page with a real violation sends a
// handful; anything above this is a loop and is answered with 429.
const RATE_LIMIT_PER_MINUTE = 20;
const RETENTION_DAYS = 14;
const FIELD_MAX = 200;

/** Frozen bounds, exported so the tests assert the shipped values, not a copy. */
export const CSP_LIMITS = Object.freeze({
  maxBodyBytes: MAX_BODY_BYTES,
  maxReportsPerRequest: MAX_REPORTS_PER_REQUEST,
  rateLimitPerMinute: RATE_LIMIT_PER_MINUTE,
  retentionDays: RETENTION_DAYS
});

const TOKENS = new Set(["inline", "eval", "self", "data", "blob", "about", "none", "unknown", "wasm-eval"]);

export const CSP_REPORT_PATH = "/api/csp-report";

export function isCspReportPath(pathname) {
  return pathname === CSP_REPORT_PATH || pathname === `${CSP_REPORT_PATH}/`;
}

function respond(status, headers = {}) {
  return new Response(null, {
    status,
    headers: { "cache-control": "no-store", "x-content-type-options": "nosniff", ...headers }
  });
}

/** Strip control characters and anything that could be read as markup, then bound. */
export function cleanText(value, max = FIELD_MAX) {
  return String(value ?? "")
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
    .replace(/[<>"'`\\]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/** Reduce a URL to a path: the query string and fragment are dropped on purpose. */
export function pathOnly(value) {
  const raw = cleanText(value, 500);
  if (!raw) return null;
  const token = raw.toLowerCase();
  if (TOKENS.has(token)) return token;
  const schemeMatch = raw.match(/^([a-z][a-z0-9+.-]*):/i);
  if (schemeMatch && !/^https?$/i.test(schemeMatch[1])) return schemeMatch[1].toLowerCase();
  try {
    const url = new URL(raw, "https://report.invalid");
    return cleanText(url.pathname || "/") || "/";
  } catch {
    return null;
  }
}

/** Reduce a blocked URI to an origin, or to a bare scheme for non-http sources. */
export function originOnly(value) {
  const raw = cleanText(value, 500);
  if (!raw) return null;
  const token = raw.toLowerCase();
  if (TOKENS.has(token)) return token;
  const schemeMatch = raw.match(/^([a-z][a-z0-9+.-]*):/i);
  if (!schemeMatch) return cleanText(raw);
  const scheme = schemeMatch[1].toLowerCase();
  if (scheme !== "http" && scheme !== "https") return scheme;
  try {
    return cleanText(new URL(raw).origin);
  } catch {
    return `${scheme}:invalid`;
  }
}

/** Directive names are a closed vocabulary; anything else becomes "unknown". */
export function normaliseDirective(value) {
  const text = cleanText(value, 60).toLowerCase();
  return /^[a-z][a-z0-9-]{0,40}$/.test(text) ? text : "unknown";
}

export function normaliseDisposition(value) {
  const text = cleanText(value, 20).toLowerCase();
  return text === "report" || text === "enforce" ? text : "unknown";
}

export function normaliseLineNumber(value) {
  const number = Number(value);
  return Number.isInteger(number) && number >= 0 && number <= 10000000 ? number : null;
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(value ?? "")));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function normaliseReport(report) {
  if (!report || typeof report !== "object") return null;
  const directive = normaliseDirective(
    report["effective-directive"] ?? report.effectiveDirective ?? report["violated-directive"] ?? report.violatedDirective
  );
  const documentPath = pathOnly(report["document-uri"] ?? report.documentURL ?? report.documentUri);
  if (directive === "unknown" && !documentPath) return null;
  return {
    disposition: normaliseDisposition(report.disposition),
    effective_directive: directive,
    blocked_origin: originOnly(report["blocked-uri"] ?? report.blockedURL ?? report.blockedUri),
    document_path: documentPath,
    source_file: pathOnly(report["source-file"] ?? report.sourceFile),
    line_number: normaliseLineNumber(report["line-number"] ?? report.lineNumber),
    sample: typeof report.sample === "string" ? report.sample.slice(0, 500) : ""
  };
}

/** Accept both the legacy `{"csp-report": …}` body and the Reporting API array. */
export function parseReports(payload) {
  const collected = [];
  if (Array.isArray(payload)) {
    for (const entry of payload) {
      if (entry && typeof entry === "object" && entry.type && entry.type !== "csp-violation") continue;
      const body = entry && typeof entry === "object" ? (entry.body ?? entry) : null;
      const normalised = normaliseReport(body);
      if (normalised) collected.push(normalised);
    }
  } else if (payload && typeof payload === "object") {
    const legacy = payload["csp-report"] ?? payload.cspReport;
    if (legacy) {
      const normalised = normaliseReport(legacy);
      if (normalised) collected.push(normalised);
    } else {
      const normalised = normaliseReport(payload.body ?? payload);
      if (normalised) collected.push(normalised);
    }
  }
  return collected.slice(0, MAX_REPORTS_PER_REQUEST);
}

async function overRateLimit(env, request) {
  const address = request.headers.get("cf-connecting-ip") || request.headers.get("x-forwarded-for") || "unknown";
  try {
    const row = await env.DB.prepare(
      "INSERT INTO rate_limits (key,window_started_at,request_count) VALUES (?,unixepoch(),1) ON CONFLICT(key) DO UPDATE SET request_count=CASE WHEN window_started_at <= unixepoch()-60 THEN 1 ELSE request_count+1 END, window_started_at=CASE WHEN window_started_at <= unixepoch()-60 THEN unixepoch() ELSE window_started_at END RETURNING request_count"
    ).bind(`csp-report:${await sha256Hex(address)}`).first();
    return Number(row?.request_count || 0) > RATE_LIMIT_PER_MINUTE;
  } catch {
    // The limiter is unavailable, so storage is skipped rather than unbounded.
    return null;
  }
}

async function storeReports(env, reports) {
  try {
    for (const report of reports) {
      await env.DB.prepare(
        "INSERT INTO csp_reports (id,received_at,disposition,effective_directive,blocked_origin,document_path,source_file,line_number,sample_sha256,report_count) VALUES (?,unixepoch(),?,?,?,?,?,?,?,1)"
      ).bind(
        crypto.randomUUID(),
        report.disposition,
        report.effective_directive,
        report.blocked_origin,
        report.document_path,
        report.source_file,
        report.line_number,
        report.sample ? (await sha256Hex(report.sample)).slice(0, 16) : null
      ).run();
    }
    return true;
  } catch {
    return false;
  }
}

/** Retention: reports are aggregates for an observation window, not an audit trail. */
export async function pruneCspReports(env, days = RETENTION_DAYS) {
  const requested = Number(days);
  const bounded = Number.isFinite(requested) ? Math.max(1, Math.min(90, Math.trunc(requested))) : RETENTION_DAYS;
  try {
    const result = await env.DB.prepare("DELETE FROM csp_reports WHERE received_at < unixepoch()-?").bind(bounded * 86400).run();
    return Number(result?.meta?.changes ?? 0);
  } catch {
    return null;
  }
}

/**
 * Handle a report POST. Returns null for any other path so the caller can fall through.
 * Every response carries no body: a report endpoint has nothing to say to a browser.
 */
export async function handleCspReportRequest(request, env) {
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return null;
  }
  if (!isCspReportPath(url.pathname)) return null;
  if (request.method !== "POST") return respond(405, { allow: "POST" });

  const declared = Number(request.headers.get("content-length") || 0);
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return respond(413);

  let raw;
  try {
    raw = await request.text();
  } catch {
    return respond(400);
  }
  if (typeof raw !== "string" || raw.length > MAX_BODY_BYTES) return respond(413);
  if (!raw.trim()) return respond(400);

  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    return respond(400);
  }

  const reports = parseReports(payload);
  if (reports.length === 0) return respond(400);

  const limited = await overRateLimit(env, request);
  if (limited === true) return respond(429, { "retry-after": "60" });
  if (limited === null) return respond(204);

  await storeReports(env, reports);
  return respond(204);
}
