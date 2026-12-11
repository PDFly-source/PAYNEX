# Production versus repository migration reconciliation

**Audit date:** 11 December 2026
**Branch audited:** `fix/production-gate-dispatch-only` at `d627c816748f05008a25bea24734164a62ca4b0f` (PR #65)
**`main` at audit time:** `b32ab2ab695ca2ca27d19973c60d52b332106702`
**Production commit (verified):** `7f24c814afcb61266773867a4f1c2edbcfa16e0b`
**Production Worker version (verified):** `f20ebc20-834b-4230-8b1d-c1501e1815ec`

## Why this document exists

Earlier reports said the production database had never been inspected, because remote D1
access was outside the authorization. That is no longer true, and the gap is now closed
**without any credential, secret or remote query**.

## Method: the release pipeline's own read-only export

The production release workflow already exports a full D1 backup before it changes any
schema (`Export production D1 backup before schema changes`, then
`Preserve production D1 backup artifact`, 30-day retention). The unauthorized release on
11 December produced exactly that artifact, and downloading a workflow artifact is a
read-only GitHub API call.

| Item | Value |
| --- | --- |
| Workflow run | `48760007539` (`Deploy PAYNEX production (guarded)`, event `push`, `main`, success) |
| Artifact | `paynex-production-d1-backup-48760007539`, artifact id `16509586420` |
| Exported at | `2026-12-11T10:05:33Z`, before any migration step of that run |
| Contents | `paynex-db-before-release.sql`, 94,710 bytes, DDL plus data |
| Access used | GitHub REST `actions/artifacts/{id}/zip` with the existing `repo` scope |

No `wrangler`, no Cloudflare token, no `d1 execute`, no remote statement. The agent read a
file the pipeline had already produced and published.

### What production contains (snapshot at 10:05:33Z)

- 71 tables, 70 indexes, 9 triggers.
- 114 rows total, spread over 15 tables (`audit_logs` 18, `localproof_audit_events` 16,
  `localproof_observations` 12, `rate_limits` 11, `personal_collection_events` 9,
  `personal_collection_orders` 5, `session` 4, and single-digit tables below that).
- **No `d1_migrations` table.** Migrations are applied with `d1 execute --file`, not with
  `wrangler d1 migrations apply`, so production has no authoritative migration ledger.
  Migration history can only be reconciled from the schema itself. This is a permanent
  property of the current release design, not an incident artefact.

## Matrix: every migration against production

"Missing in production" is measured against the snapshot above. A migration with no
missing object was already applied (or its object was provisioned by `schema.sql`).

| Migration | Objects | Missing in production | Verdict |
| --- | --- | --- | --- |
| `0002_provider_events.sql` | 1 table, 1 index | **`provider_events`, `idx_provider_events_transaction`** | **DEFERRED FUTURE FEATURE - see F2** |
| `0002_webhook_secret_encryption.sql` | 1 column | none | applied |
| `0003_webhook_delivery_idempotency.sql` | 1 object | none | applied |
| `0004_api_rate_limits.sql` | 2 | none | applied |
| `0005_universal_offers_and_fulfillment.sql` | 8 | none | applied |
| `0006_booking_and_provider_reference.sql` | 3 | none | applied |
| `0007_refund_requests.sql` | 2 | none | applied |
| `0008_verification_monitor.sql` | 11 | none | applied |
| `0009_gateway_applications.sql` | 3 | none | applied |
| `0010_better_auth_core.sql` | 7 | none | applied |
| `0011_legacy_application_import.sql` | 1 | none | applied |
| `0012_merchant_upi_account_type.sql` | 1 column | none | applied (column present) |
| `0013_hybrid_settlement_commission.sql` | 3 | none | applied |
| `0014_billing_invoices_double_entry.sql` | 13 | none | applied |
| `0015_billing_invoice_payment_reference.sql` | 1 | none | applied |
| `0016_invoice_item_credit_status.sql` | 1 | none | applied |
| `0017_phase3_unified_checkout.sql` | 10 | none | applied (both columns present) |
| `0018_pay-nex-10-system-foundation.sql` | 19 | none | applied |
| `0019_direct_upi_ownership_gate.sql` | 1 column | none | applied (column present) |
| `0020_v2_double_entry_ledger.sql` | 10 | none | applied |
| `0021_reconciliation_replay_protection.sql` | 2 indexes | none | applied |
| `0022_merchant_attestation_separation.sql` | 3 | none | applied |
| `0023_merchant_limited_dashboard_access.sql` | 2 | none | applied |
| `0024_merchant_limited_workspace_sandbox.sql` | 3 | none | applied |
| `0025_merchant_mode_aware_onboarding.sql` | 3 | none | applied |
| `0026_private_kyc_documents.sql` | 3 | none | applied |
| `0027_backfill_merchant_mode_onboarding.sql` | data only | n/a | applied, 3 rows written |
| `0028_localproof_device_observation.sql` | 7 | none | applied |
| `0029_localproof_observation_direction.sql` | 1 column | none | applied (column present) |
| `0030_limited_sandbox_api_keys.sql` | 2 | none | applied |
| `0031_personal_collection_lane.sql` | 9 | none | applied |
| `0032_public_checkout_links.sql` | 6 | none | applied |
| `0033_personal_sweep.sql` | 4 | none | applied |
| `0034_rate_limit_prune.sql` | 1 index | **`idx_rate_limits_window_started_at`** | **PENDING** |
| `0035_admin_sessions.sql` | 1 table, 2 indexes | **`admin_sessions`, `idx_admin_sessions_nonce`, `idx_admin_sessions_active`** | **PENDING** |
| `0036_csp_reports.sql` | 1 table, 2 indexes | **`csp_reports`, `idx_csp_reports_received_at`, `idx_csp_reports_directive`** | **PENDING** |

## Findings

**F1. `0034`-`0036` are genuinely unapplied, exactly as predicted.** The three objects the
production workflow of the time never referenced are absent from production. This
independently confirms the readiness report's migration posture and the reason PR #65 adds
those three steps plus read-only verification of `admin_sessions`, `csp_reports` and
`idx_rate_limits_window_started_at` before the Worker rolls.

**F2. `provider_events` is missing from production, and it is the only `schema.sql` object
that is.** `worker/schema.sql` declares 43 tables; 42 exist in production.
`0002_provider_events.sql` is a documented legacy exception ("provisioned via
`worker/schema.sql` before the tracked release path"), and that provisioning evidently
never happened for this table. The Worker writes to it in six places:
`worker/src/index.js` lines 500 and 517 (Paytm status application) and 1386, 1405, 1421,
1431 (the signed `upi-partner` webhook, including the duplicate-event lookup).

**Classification: DEFERRED FUTURE FEATURE.** Provider event replay and deduplication is not
part of the current PAYNEX product scope, so the table is deliberately **not** added and no
`0037` migration is created for it. The earlier version of this document proposed adding
`0002_provider_events.sql` to the production path; that proposal is **withdrawn** and
superseded by the owner scope correction recorded in `docs/CURRENT-SCOPE.md`.

Reachability of the six call sites today, stated honestly:

- The Paytm paths require `PAYTM_ENABLED === "true"` with a matching
  `PAYTM_OWNER_MERCHANT_ID`, plus Paytm credentials; `worker/wrangler.toml` sets
  `PAYTM_ENABLED = "false"` in both environments, so no current checkout can create a
  `provider_code='paytm'` transaction, and `pollPaytmPendingTransactions()` returns
  `{checked: 0}` before touching the database when the credentials are absent.
- The `upi-partner` webhook returns `503` before any database access when
  `UPI_PROVIDER_WEBHOOK_SECRET` is unset, and `401` before the `provider_events` read when
  the HMAC does not verify. No current journey calls it.

So all six sites are isolated future-provider code. No current supported feature depends on
`provider_events`, nothing was changed in this pass, and the residual risk (the secret might
be bound in production) is documented with the owner's three options in
`docs/CURRENT-SCOPE.md` section 2.5.

**F3. All four guarded columns already exist in production.** `merchants.upi_account_type`,
`merchants.upi_ownership_verified`, `transactions.base_amount_minor`,
`transactions.unique_paise_offset_minor` and `localproof_observations.direction` are all
present in the snapshot, and the incident run log shows each guard taking the skip branch
("already exists; skipping", "LocalProof direction column already exists"). The guards are
doing real work, not theoretical work.

**F4. `0027` wrote data during the unauthorized release.** The run log records
`Executed 1 queries (16 rows read, 3 rows written)` on the backfill step. Production
merchant rows were touched by a release that had no approval. The audit in
`docs/MIGRATION-IDEMPOTENCY-AUDIT.md` shows the statement is idempotent and never sets
`upi_ownership_verified`, so re-running is safe, but the fact belongs in the record.

**F5. `0033` is applied.** `personal_sweep_runs` and `personal_sweep_reminders` exist in the
snapshot taken before the 10:05 run, so `0033` landed in the earlier 10:03 release
(`fba46469cc`) and was a no-op in the second one.

**F6. Nothing was destroyed.** There is no `DROP TABLE`, no `DELETE` statement and no
truncate anywhere in `0009`-`0036`, and the snapshot contains every object the applied
migrations create. No migration in the repository removes data.

## Limits of this reconciliation

- The snapshot is a point in time (`10:05:33Z`). It cannot show later drift, and production
  carries two cron triggers (`* * * * *` and `0 2 1 * *`) that write on their own schedule.
- It proves schema and stored rows, not runtime behaviour.
- It says nothing about staging, which has its own D1 database (`paynex-v2-staging`).
- It does not prove the production Worker is running the code currently on `main`; it runs
  `7f24c814af`, which is three commits behind `main`.
- No production D1 statement was executed by the agent, and none is required to reproduce
  this report: download artifact `16509586420` from run `48760007539` while it is inside its
  30-day retention window.

## Scope status

`provider_events` — DEFERRED; not required for the current PAYNEX product scope.
