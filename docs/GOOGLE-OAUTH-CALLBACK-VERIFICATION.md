# Google OAuth callback verification

**Date:** 11 December 2026
**Verdict:** the implementation side is VERIFIED. Google-side registration is **BLOCKED** —
it cannot be proven from GitHub, Cloudflare or the public Worker, and no client secret or
token was read or printed.

## 1. What the implementation actually expects

| Fact | Evidence |
| --- | --- |
| Base URL comes from configuration, not code | `worker/src/auth.js:44` `baseURL: env.BETTER_AUTH_URL` |
| Production base URL | `worker/wrangler.toml` `BETTER_AUTH_URL = "https://paynex-api.sbn50088.workers.dev"` (no trailing slash) |
| No redirect override exists | grep for `callbackURL`, `redirectURI`, `redirect_uri` in `worker/src` returns nothing |
| Trusted origins | `AUTH_TRUSTED_ORIGINS = "https://pdfly-source.github.io,https://paynex-api.sbn50088.workers.dev"` |
| Google provider configured | `worker/src/auth.js:68-72` `socialProviders.google` with scope `openid email profile` |
| Credentials are bound in production | `GET /api/config` returns `"auth": {"google": true}`; the Worker secret list contains `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` (names only, values never read) |
| Route is live | `GET /api/auth/callback/google` returns `302` to `https://paynex-api.sbn50088.workers.dev/api/auth/error?error=state_not_found` |

Because Better Auth derives the callback from `baseURL`, the exact URI that must be
registered is:

```
https://paynex-api.sbn50088.workers.dev/api/auth/callback/google
```

No trailing slash, no `www`, no `http`, no `localhost`. A `state_not_found` redirect proves
the Worker routed the request into the auth handler; it does **not** prove Google accepts the
URI.

## 2. Why this is still BLOCKED

`redirect_uri_mismatch` is only returned by Google after a real authorization request that
carries the client id. Reproducing that would mean reading `GOOGLE_CLIENT_ID` out of the
Worker secret store and driving a sign-in flow, which the operating rules forbid
(no secret inspection, no fabricated sign-in). No public read-only source lists a Google
OAuth client's registered redirect URIs.

The only acceptable evidence is one of:

- the owner opening Google Cloud Console and reading the Authorized redirect URIs, or
- the owner completing one real sign-in and reaching `/dashboard` (or seeing a
  `redirect_uri_mismatch` error).

## 3. Exact owner checklist

1. Open Google Cloud Console -> APIs & Services -> Credentials.
2. Select the OAuth 2.0 Client ID whose value is bound as `GOOGLE_CLIENT_ID` in the
   production Worker.
3. Under **Authorized redirect URIs**, confirm this exact entry exists:
   `https://paynex-api.sbn50088.workers.dev/api/auth/callback/google`
4. If it is missing, add it and save. Keep any staging URI
   (`https://paynex-api-v2-staging.sbn50088.workers.dev/api/auth/callback/google`) as a
   separate entry; do not replace the production one.
5. Under **Authorized JavaScript origins**, no entry is required for the server-side flow.
   Add `https://paynex-api.sbn50088.workers.dev` only if a browser flow is later added.
6. If the client is in **Testing** mode, add the owner's Google account under OAuth consent
   screen -> Test users, otherwise sign-in fails with `access_denied`.
7. Then complete one sign-in at `https://paynex-api.sbn50088.workers.dev/admin` and confirm
   you land on the dashboard rather than an error page.
8. Report back; the redirect will be re-verified read-only and this document updated.

## 4. What must not be done

- Do not print, copy or commit `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` or any token.
- Do not claim registration is verified because `/api/auth/callback/google` answers.
- Do not "fix" a mismatch by loosening `trustedOrigins` or by removing `useSecureCookies`.

## Owner confirmation — 12 December 2026

The owner updated Google Cloud Console: the previous redirect URI was removed and exactly
two were added.

- Production: `https://paynex-api.sbn50088.workers.dev/api/auth/callback/google`
- Staging: `https://paynex-api-v2-staging.sbn50088.workers.dev/api/auth/callback/google`

Repository configuration matches both, verified read-only this date:

| Environment | `BETTER_AUTH_URL` | Derived callback | Match |
| --- | --- | --- | --- |
| Production | `https://paynex-api.sbn50088.workers.dev` | `https://paynex-api.sbn50088.workers.dev/api/auth/callback/google` | exact, no trailing slash |
| Staging | `https://paynex-api-v2-staging.sbn50088.workers.dev` | `https://paynex-api-v2-staging.sbn50088.workers.dev/api/auth/callback/google` | exact, no trailing slash |

`worker/src/auth.js` contains no `callbackURL`, `redirectURI` or `redirect_uri` override, so
Better Auth derives the callback from `BETTER_AUTH_URL` alone. Both live routes answer
`302` on `GET /api/auth/callback/google`, so the handler is deployed in both environments.

**Status:** configuration and registration are now consistent. A real Google sign-in has
**NOT** been performed, so `redirect_uri_mismatch` at runtime is untested, not disproven.
No client id, secret or token was read, printed or changed.
