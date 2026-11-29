# PAYNEX external authentication: Better Auth

## Selected sign-in methods

- Google OAuth
- Email + password, with email verification and password-reset email delivery

AppDeploy's built-in authentication is not the identity authority for the PAYNEX Worker.
Better Auth v1.5+ uses the existing Cloudflare D1 binding directly.

## Required Worker secrets and variables

Set these only through the Cloudflare Worker secret/configuration interface. Never commit values:

- `BETTER_AUTH_SECRET`: cryptographically random secret, at least 32 characters
- `BETTER_AUTH_URL`: canonical public Worker origin, including scheme
- `GOOGLE_CLIENT_ID`
- `GOOGLE_CLIENT_SECRET`
- `RESEND_API_KEY`: Resend transactional email API key
- `RESEND_FROM_EMAIL`: sender address on a domain verified with Resend
- `AUTH_TRUSTED_ORIGINS`: comma-separated exact browser origins allowed by Better Auth

Google OAuth redirect URI:

`<BETTER_AUTH_URL>/api/auth/callback/google`

The dashboard must be served through the Worker origin or explicitly configured to call the Worker API with credentialed CORS. Do not use wildcard credentialed CORS. Verify cookie domain, SameSite, Secure and trusted-origin settings in a real browser before rollout.

## Email delivery

Verification and password-reset messages use the Resend HTTP API. Configure a verified sending domain and test actual delivery, link expiry, replay behavior and failure handling. Resend has its own free-tier limits and may require sender/domain verification; do not promise unlimited or unconditional free email delivery.

## Database

Migration `0010_better_auth_core.sql` creates Better Auth's core `user`, `session`, `account`, and `verification` tables. It is additive and does not change existing merchant, API-key, payment, or admin-token records.

Apply the migration to a non-production D1 database first. Use `npm run db:migrate:auth:local` for a local Wrangler database, or explicitly target a separate staging D1 binding/database. The `db:migrate:auth:remote` script is an explicit remote operation and must never be pointed at production until the generated schema has been verified. Compare the migration against the exact installed Better Auth schema before applying it anywhere persistent.

## Merchant authorization

The dashboard supports Google and email/password sign-in. Worker API authorization accepts a Better Auth session only when the session email is verified and exactly matches an existing active merchant's email address. This does not automatically create or activate a merchant account.

New users without an active merchant record cannot access merchant data. Merchant onboarding, operator approval, and explicit admin-role provisioning remain separate work. Admin endpoints continue to require the existing admin token; a Google identity or matching email must never imply admin access.

Existing merchant API keys remain supported for server integrations. They are not replaced by browser sessions.

## Rollout status and safety

This branch mounts Better Auth at `/api/auth/*`, adds dashboard login controls, and adds verified-session lookup for merchant API requests. It is not a production cutover.

No secrets were committed, no production D1 migration was applied, and no Worker deployment was performed. Before production use:

1. Configure all required secrets and exact origins.
2. Apply migration to staging D1 and verify the schema.
3. Run CI, then browser tests for Google OAuth, email signup/verification, sign-in, password reset, logout, cookie/session expiry and unauthorized merchant access.
4. Test that an unverified email and an email without an active merchant record cannot access merchant endpoints.
5. Verify dashboard hosting and credentialed CORS from the actual browser origin.

## Cost boundary

Better Auth is open source. Cloudflare Worker/D1 usage and Resend email delivery are subject to their respective free allowances and limits. Google OAuth credentials and a verified email sender are still required. No payment PSP, KYC, or bank-verification capability is provided by this authentication integration.
