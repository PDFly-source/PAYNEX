# PAYNEX external authentication: Better Auth

## Selected methods

- Google OAuth
- Email + password

AppDeploy's built-in auth is not the identity authority for the PAYNEX Worker.
Better Auth v1.5+ is configured against the existing Cloudflare D1 binding using its native D1 support.

## Runtime requirements

Set these Worker secrets / variables before enabling the auth route:

- `BETTER_AUTH_SECRET`: high-entropy secret, at least 32 characters
- `BETTER_AUTH_URL`: exact public origin of the Worker auth endpoint
- `GOOGLE_CLIENT_ID`
- `GOOGLE_CLIENT_SECRET`
- `AUTH_TRUSTED_ORIGINS`: comma-separated exact dashboard and app origins

Google OAuth redirect URI:

`<BETTER_AUTH_URL>/api/auth/callback/google`

Use Google OAuth consent-screen settings appropriate for a public application.
Never place the client secret in dashboard JavaScript or commit it to Git.

## Database

Migration `0010_better_auth_core.sql` creates only Better Auth's core
`user`, `session`, `account`, and `verification` tables. It is additive.
It does not change existing merchant, API-key, payment, or admin-token records.

Apply to a non-production D1 database first. Do not apply to production until
schema validation, OAuth callback tests, cookie/session tests, and the account
linking policy have passed.

## Email/password caveat

Email/password sign-in is enabled. Email verification is temporarily disabled
because no transactional email sender has been configured. Before public
rollout, configure a verified sender and implement verification + password
reset delivery, then set `requireEmailVerification: true`. Do not claim that
verification or reset emails work until end-to-end delivery is tested.

## Rollout safety

This commit is an integration foundation, not a live cutover. The auth handler
is mounted at `/api/auth/*` in this branch. Before cutover, authenticated dashboard requests must validate Better Auth sessions server-side, and merchant/admin authorization must be mapped explicitly. The auth handler
must be mounted at `/api/auth/*`, authenticated dashboard requests must validate
Better Auth sessions server-side, and merchant/admin authorization must be
mapped explicitly before this provider can replace any existing credential flow.

Do not infer admin privileges from Google email addresses. Admin access must be
granted server-side through an explicit allowlisted role assignment and audited.
Existing API-key authentication remains separate for merchant integrations.

## Free-cost boundary

Better Auth is open source and Cloudflare D1/Workers may fit within free usage
allowances, but Google OAuth credentials and email delivery are separate
configuration dependencies. Email delivery must not be assumed free or working
until a provider and its limits are confirmed.
