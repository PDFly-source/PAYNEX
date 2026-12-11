# F3 admin sessions and CSP rollout (11 December 2026)

Scope: implementation notes for the F3 PR and the observation window required before CSP enforcement. Nothing in this
document authorises a production deploy, a production migration or a credential change.

## F3 — what changed

| Area | Before | After |
| --- | --- | --- |
| Session verification | HMAC over `expires.nonce` only | HMAC plus a revocation lookup keyed by `sha256(nonce)` |
| Storage | none | `admin_sessions` (migration 0035), hashed nonce only |
| Listing | none | `GET /api/admin/sessions` |
| Revocation | only by rotating `ADMIN_ACCESS_KEY` | `POST /api/admin/sessions/{id}/revoke`, `POST /api/admin/sessions/revoke-all` |
| Logout | cleared the cookie | clears the cookie and marks the row revoked |

Cookie properties are unchanged: `__Host-` prefix, `HttpOnly`, `Secure`, `SameSite=Strict`, `Path=/`, 8 hour TTL. The
signed payload format is unchanged, so no client change is required.

## Rollout plan

1. Merge the F3 PR. Nothing changes in production until it is deployed.
2. Deploy the Worker and apply migration 0035 in the same release window. Order does not matter: with the table absent the
   Worker keeps the previous stateless behaviour, and with the table present every new login is tracked.
3. Expect **one forced re-login** for anyone holding a cookie issued before the migration. Cookies issued before the table
   existed have no row, so they are rejected once the table is present. This is the intended behaviour of the proposal and
   it is the only user-visible impact.
4. Verify: log in, `GET /api/admin/sessions` shows one active row, `revoke-all` logs every other browser out while the
   caller stays signed in.

## Safety properties

- A database read cannot reconstruct a cookie: only `sha256(nonce)` is stored.
- Forged signatures are rejected before the database is touched.
- Revocation is per session, so a lost phone or a shared browser can be cut off without rotating the shared secret.
- `revoke-all` keeps the calling session when `?keep_current=1` is passed, which is what the admin UI should use.
- Rate limiting on `key-login` (5 per minute per IP) and the same-origin requirement are unchanged.

## F6 — rate limit retention

`pruneRateLimits` deletes rows older than 86,400 seconds on every scheduled run and returns a reason instead of throwing, so
cleanup cannot fail the scheduled batch or a payment request. Migration 0034 adds `idx_rate_limits_window_started_at`.

## F2 — CSP observation window

`Content-Security-Policy` is enforced with `frame-ancestors 'none'` only. The full policy ships as
`Content-Security-Policy-Report-Only` because the dashboard, admin and checkout pages use inline scripts and styles.

Before any future enforcement change:

1. Collect report-only violations for at least one full week across `/`, `/admin`, `/v2-payments`, the merchant workspace
   and `/checkout`.
2. Remove every inline handler (`onclick=`) in favour of addEventListener, and every inline `<style>` block, so
   `'unsafe-inline'` can be dropped from both directives.
3. Add a reporting endpoint before switching, otherwise violations are invisible.
4. Enforce one directive group at a time (`script-src`, then `style-src`, then `default-src`) and keep the previous header as
   report-only for one release.
5. Never enforce `frame-ancestors` removal: clickjacking protection stays on from day one.
