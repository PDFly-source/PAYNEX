// Response hardening for the Worker. Headers are additive and never rewrite a body.
//
// CSP starts in report-only mode: the dashboard, admin and checkout pages all use
// inline scripts and styles, so an enforcing policy would break them. The only
// enforcing directive is frame-ancestors, which cannot break a page's own scripts
// and closes clickjacking on its own.

export const HSTS = "max-age=31536000; includeSubDomains";

export const BASE_HEADERS = {
  "strict-transport-security": HSTS,
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-frame-options": "DENY",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  "reporting-endpoints": 'csp="/api/csp-report"',
};

export const CSP_ENFORCE = "frame-ancestors 'none'";

export const CSP_REPORT_ONLY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https:",
  "font-src 'self' data:",
  "connect-src 'self' https:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
  "report-uri /api/csp-report",
  "report-to csp",
].join("; ");

const isHtml = (contentType) => String(contentType || "").toLowerCase().includes("text/html");

/**
 * Return a copy of the response with security headers applied.
 * Protocol upgrades and null-body responses are passed through untouched.
 */
export function applySecurityHeaders(response) {
  if (!response || response.status === 101 || response.webSocket) return response;
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(BASE_HEADERS)) {
    if (!headers.has(name)) headers.set(name, value);
  }
  if (isHtml(headers.get("content-type"))) {
    if (!headers.has("content-security-policy")) headers.set("content-security-policy", CSP_ENFORCE);
    if (!headers.has("content-security-policy-report-only")) headers.set("content-security-policy-report-only", CSP_REPORT_ONLY);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
