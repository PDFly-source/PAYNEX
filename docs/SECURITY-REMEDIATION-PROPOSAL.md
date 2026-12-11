> **Preserved from PR #53, reconciled 11 December 2026.** The body below is the text authored
> in PR #53 against base `f34ce91c15`. It is kept verbatim so the review, plan and proposal are not
> lost if #53 is closed. Everything that has since changed is recorded in the **Reconciliation**
> section at the end of the file, not by rewriting the original. Current code state: `4f4c63bed9`.
> See `docs/HANDOVER.md` for the live summary.

# Security remediation proposal — F2, F3, F6 (11 December 2026)

Proposal only. Nothing here was implemented, merged or deployed. Each item is written to be compatible with the
current code at `f34ce91c15` and to avoid weakening authentication.

Current measured state:

- HTML responses from the Worker carry **none** of `Content-Security-Policy`, `Strict-Transport-Security`,
  `X-Frame-Options`, `Permissions-Policy` (checked on `/admin`).
- Admin secret-key session: `__Host-paynex_admin_key`, HMAC-SHA256 over `expires.nonce` with `ADMIN_ACCESS_KEY`,
  8 h TTL, `HttpOnly; Secure; SameSite=Strict`. Verification is fully stateless, so an issued cookie cannot be
  revoked before it expires; the only global invalidation is rotating `ADMIN_ACCESS_KEY`.
- `rate_limits` has an upsert (`INSERT ... ON CONFLICT DO UPDATE`) per `routeClass + sha256(ip)` per 60 s window.
  There is no cleanup path anywhere in the Worker, so rows accumulate for every distinct IP that ever hit the API.

## F2 — response security headers (severity: Low, effort: S, risk: Low)

### Target header set

| Header | Value | Notes |
| --- | --- | --- |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` | No `preload`: the host is `*.workers.dev`, a shared domain that cannot be preloaded. |
| `X-Frame-Options` | `DENY` | Kept alongside `frame-ancestors 'none'` for older browsers. |
| `Content-Security-Policy` | see draft below | Must be introduced in report-only mode first. |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=(), payment=(), usb=()` | The dashboards use none of these. |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | Already set on the SSE route only; apply globally. |
| `X-Content-Type-Options` | `nosniff` | Already set on file downloads; apply globally. |

### CSP draft that will not break the current pages

The dashboards use inline `<style>`, inline `<script>` and inline `onclick=` handlers, plus a local
`dashboard/vendor/qrcode.min.js`. A nonce-only policy would break every page today, so phase 1 keeps
`'unsafe-inline'` while locking down everything that can be locked down:

```
default-src 'self';
script-src 'self' 'unsafe-inline';
style-src 'self' 'unsafe-inline';
img-src 'self' data:;
font-src 'self';
connect-src 'self';
form-action 'self';
frame-ancestors 'none';
object-src 'none';
base-uri 'none'
```

Phase 2 (after the inline handlers are extracted into files) removes `'unsafe-inline'` from `script-src` and
adds per-response nonces. Phase 3 tightens `style-src`.

### Implementation options

- **Option A, `dashboard/_headers`.** Workers Assets supports a `_headers` file next to the assets. Cheapest, but
  it only covers static assets, not API JSON responses, and cannot be validated locally without a deploy.
- **Option B, Worker middleware (recommended).** Wrap the response once, after routing, so HTML, assets and API
  share the same headers:

```js
const SECURITY_HEADERS = {
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  "content-security-policy-report-only": CSP_REPORT_ONLY
};
function withSecurityHeaders(response) {
  const out = new Response(response.body, response);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
    if (!out.headers.has(k)) out.headers.set(k, v);
  }
  return out;
}
```

The single wrap point is the end of `fetch`, so CORS headers, cache headers and streamed SSE responses keep
their existing values.

### Rollout and verification

1. Ship `Content-Security-Policy-Report-Only` first and watch for violations on `/admin`, `/`, `/personal`,
   `/v2-payments`, `/checkout`, `/pay`.
2. Verify with `curl -D - -o /dev/null https://<host>/admin | grep -i "content-security-policy\|strict-transport"`.
3. Confirm the QR vendor script and every inline handler still run on staging before production.
4. Only then promote to an enforcing `Content-Security-Policy`.

## F3 — admin session revocation (severity: Low, effort: M, risk: Medium)

### Design

Keep the HMAC so a leaked database alone cannot mint sessions, and add a server-side record so individual
sessions can be revoked and the TTL can be short.

Migration `0034_admin_sessions.sql` (additive, no ALTER):

```sql
CREATE TABLE IF NOT EXISTS admin_sessions (
  nonce_hash TEXT PRIMARY KEY,
  issued_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at INTEGER NOT NULL,
  revoked_at TEXT,
  auth_method TEXT NOT NULL DEFAULT 'secret_key',
  ip_hash TEXT,
  user_agent_hash TEXT
);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_expires ON admin_sessions(expires_at);
```

Changes to the existing flow:

1. On successful `POST /api/admin/key-login`, also insert `sha256(nonce)` with the expiry, plus hashed IP and
   user-agent for the audit trail. Never store the raw nonce or the cookie.
2. In `verifyAdminKeySession`, after the HMAC check passes, require a matching, unrevoked, unexpired row. If the
   table does not exist yet (older deployment during rollout), fall back to today's stateless check so the login
   path cannot hard-fail.
3. New owner-only endpoints: `GET /api/admin/sessions` (list, hashes only), `POST /api/admin/sessions/revoke`
   with a specific `nonce_hash`, and `POST /api/admin/sessions/revoke-all`.
4. Optional: reduce `ADMIN_KEY_SESSION_SECONDS` from 8 h to 2 h, with sliding renewal on activity. Sliding
   renewal needs care: only reissue when more than half the TTL has elapsed, to avoid a write per request.
5. Add an `admin.session_revoked` audit row so revocation is auditable like other admin actions.

### Compatibility and safety

- Old cookies keep working during rollout because the fallback only applies when the table is absent, not when a
  row is missing. Once the table exists, a cookie with no row is rejected, so ship the table and the code in the
  same release and accept one forced re-login.
- The secret-key path stays the only bootstrap: no new credential type, no second factor removed, no change to
  `sameOriginAdminRequest`.
- Rate limit on `key-login` (5/min/IP) is unchanged.

### Test plan

Unit tests with the in-memory D1 harness already used by `test/admin-secret-key.integration.test.js`:

- valid session with a row -> 200; row revoked -> 401; row expired -> 401; table missing -> stateless fallback.
- `revoke-all` invalidates every outstanding cookie but leaves `ADMIN_ACCESS_KEY` unchanged.
- cookie contents never appear in logs or in the sessions listing.

## F6 — rate-limit table growth (severity: Low, effort: S, risk: Low)

### Problem

One row per `sha256(routeClass + ":" + ip)` is created and never removed. The table grows with the number of
distinct IPs that ever reached the API, and every window rollover writes to an existing row.

### Fix

1. Add a cleanup step to the existing scheduled handler (it already runs every minute in staging and on the
   production cron):

```js
async function pruneRateLimits(env) {
  await env.DB.prepare(
    "DELETE FROM rate_limits WHERE window_started_at < unixepoch() - 3600"
  ).run();
}
```

   Call it inside the existing `Promise.allSettled([...])` batch, behind the same error isolation so a failure
   never blocks the sweep, webhook delivery or the invoice job.

2. Migration `0035_rate_limits_prune_index.sql`: `CREATE INDEX IF NOT EXISTS idx_rate_limits_window ON
   rate_limits(window_started_at);` so the delete stays cheap as the table grows.
3. Keep the 60 s window semantics untouched: deleting rows older than one hour cannot change any live limit,
   because the upsert resets the counter once the window has passed.
4. Optional metric: write a single `rate_limits.pruned` audit row with the deleted count when the count is
   non-zero, so growth is observable without a new dashboard.

### Verification

- After deploy, `SELECT COUNT(*) FROM rate_limits` should stay flat over a day.
- Re-run the existing 429 tests (`worker/test/rate-limit*.test.js` where present) plus one new test that a
  stale row is removed and a live window is untouched.

## Suggested sequencing

| Order | Item | Why first |
| --- | --- | --- |
| 1 | F2 headers (report-only CSP) | Zero behaviour change, immediately visible hardening. |
| 2 | F6 prune + index | One small migration, removes unbounded growth. |
| 3 | F3 sessions + `0034` | Needs its own release and a deliberate forced re-login. |

All three ship through the normal guarded release: backup, migrations `0034`/`0035`, schema verification, deploy,
health check. No production change was made by this proposal.

## Reconciliation (11 December 2026)

The proposal has been implemented, so this file is now the design record rather than a pending request.

| Item | Status | Evidence |
| --- | --- | --- |
| F2 response hardening headers | **Implemented** | PR #56 (`1c65f63b`) for Worker responses, PR #58 (`4f4c63be`) for statically served pages via `_headers` |
| F3 server-side admin sessions | **Implemented and verified** | PR #57 (`7a7a24f7`); authenticated staging verification passed 24/24 checks on 11 December 2026 |
| F6 bounded rate-limit growth | **Implemented** | PR #56 plus migration `0034_rate_limit_prune`; the scheduled run prunes rows older than 86,400 seconds |
| Add a CSP reporting endpoint | **Implemented in an open PR** | PR #60, `POST /api/csp-report`, report-only, sanitised fields only, 14-day retention |
| Switch CSP to enforced | **Not done, not authorised** | The policy stays report-only until a week of real reports is reviewed |

Production still serves `3ac39fe5`, so none of this is live for real traffic yet. That remains a separate,
owner-authorised release.
