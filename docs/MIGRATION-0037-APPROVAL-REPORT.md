# Migration 0037 approval report: native_owner_sessions

**Date:** 12 December 2026
**File:** `worker/migrations/0037_native_owner_sessions.sql` (28 lines, PR #31)
**Production state:** not applied. Verified read only: neither `native_owner_sessions` nor
`native_owner_google_nonces` exists in `paynex-db`.

## What it creates

Two new tables and three indexes. Nothing else is touched.

- `native_owner_sessions`: id, owner_email, auth_method constrained to `admin_key` or `google`, SHA-256 hashes of
  the access and refresh tokens, both expiry instants, created_at, last_used_at, device_label, revoked_at,
  revoke_reason. The tokens themselves are never stored.
- `native_owner_google_nonces`: nonce hash, expiry, created and consumed timestamps.
- Indexes: active sessions, sessions per owner, nonce expiry.

## Correctness review

- Additive only: no `ALTER`, no `DROP`, no data rewrite, no foreign key onto an existing table.
- Idempotent: every statement uses `IF NOT EXISTS`, so a re-run is a no-op.
- Safe on the existing schema: no dependency on 0034-0036 objects beyond both being present, which they are.
- Token handling is hash-only, so a database read cannot replay a session.

## Rollback

Dropping the two tables removes native owner sessions and forces every device to sign in again. No merchant,
order, transaction, ledger or invoice row is affected, because the tables hold no financial data. This is
recoverable without a restore.

## Is it necessary?

Only if the native app's session model is wanted in production. Without it the app can still use the admin key
path, but every launch would re-authenticate and there would be no server-side revocation list. With it, logout
and revocation are real.

## Decision required

Applying 0037 is a production D1 write and is **not** covered by the 0034-0036 approval. PR #31 also adds the
migration to the guarded release workflow, so a future release would apply it. Approval options:

1. Approve 0037 and its workflow steps, then the next guarded release applies it.
2. Hold 0037 back and remove its workflow steps from PR #31, keeping the app on the admin key path.
3. Split 0037 into its own PR so the app can ship without the migration.

Option 3 is the least risky and is what I recommend. No migration was applied in producing this report.
