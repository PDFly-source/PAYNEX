# OXIGENDEV-HARD-DELETE-IMPACT-REPORT.md

**Status: ASSESSMENT ONLY. NO DELETION, ARCHIVE, SUSPENSION OR MODIFICATION WAS EXECUTED.**
Prepared 11 December 2026 against production D1 `paynex-db` (`f62b795a-eda0-4827-9d5d-37baea1ac212`) using
read-only `SELECT` statements only, through the Cloudflare D1 HTTP query API, with a local SELECT-only guard
identical in spirit to the repository guard merged in PR #54.

| Item | Value |
| --- | --- |
| Repository | `PDFly-source/PAYNEX` |
| `main` at assessment time | `63e2cf6cee347548c37e1d8f556d94e285e65cb8` (PR #54) |
| Production release commit | `3ac39fe5`, run 48608712190 |
| Production Cloudflare deployment | `b00bbdef-ffd8-4601-895b-64cd5d187165`, created `2026-12-10T17:51:14Z` |
| Duplicate merchant under assessment | `84589f1c-ffc1-4a3a-8fab-10ba2c158e65` |
| Canonical merchant that must not change | `2f7f7a91-c597-4bae-8956-f5c089a35cb4` |

---

## 1. Exact rows affected

Both merchant records were read side by side. Emails and UPI ids are masked here; the full values were only
used inside the audit queries.

| Field | Duplicate `84589f1c…` | Canonical `2f7f7a91…` |
| --- | --- | --- |
| `business_name` | OxigenDev | OxigenDev |
| `email` | `st***@gmail.com` | `sb***@gmail.com` |
| `upi_id` | `NULL` | `kr***@ptyes` |
| `status` | `pending` | `active` |
| `upi_account_type` | `personal` | `personal` |
| `upi_ownership_verified` | `0` | `0` |
| `created_at` | `2026-11-30 18:59:10` | `2026-11-30 11:04:26` |

### 1.1 Merchant-scoped tables that actually hold a row for the duplicate

Exactly **three** rows exist. This re-verifies the previously reported set and the counts are unchanged.

| # | Table | Primary key | Referencing column | FK delete behaviour | Row content (redacted) |
| --- | --- | --- | --- | --- | --- |
| 1 | `gateway_applications` | `7b7cadd7-6c9c-4bc0-a126-e995ebd2fb47` | `merchant_id` | `NO ACTION` (restrictive) | `status=approved`, `gateway_status=provider_pending`, `review_note="approved enjoy"`, `business_name=OxigenDev`, created `2026-11-30 18:58:19`, updated `2026-11-30 18:59:10` |
| 2 | `merchant_mode_onboarding` | `applicant_email = st***@gmail.com` | `merchant_id` | `ON DELETE SET NULL` | `identity_type=individual`; identity, business, mode A, mode B and mode C status all `pending_review` |
| 3 | `audit_logs` | `8079ecc7-6c79-4946-bb65-84e0ffb5edb3` | `merchant_id` | `NO ACTION` (restrictive) | `action=gateway_application.approved`, `resource_type=gateway_application`, `resource_id=7b7cadd7…`, actor `st***@gmail.com`, created `2026-11-30 18:59:10` |

### 1.2 Merchant-scoped tables that hold **zero** rows for the duplicate

All **49** remaining tables that reference `merchants(id)` return `0`. The ones that matter most:

| Table | Duplicate rows | Canonical rows |
| --- | --- | --- |
| `api_keys` | 0 | 1 (1 unrevoked) |
| `transactions` | 0 | 2 |
| `orders` | 0 | 0 |
| `payment_links` | 0 | 2 |
| `payment_attempts` | 0 | 0 |
| `ledger_accounts` / `ledger_journals` | 0 / 0 | 0 / 0 |
| `ledger_entries` (no FK to `merchants`, checked directly) | 0 | 0 |
| `reconciliation_batches` / `_cases` / `_items` | 0 / 0 / 0 | 0 / 2 / 0 |
| `refund_requests` | 0 | 0 |
| `merchant_payment_confirmations` | 0 | 0 |
| `localproof_devices` / `_observations` / `_audit_events` | 0 / 0 / 0 | 3 / 10 / 14 |
| `personal_collection_profiles` / `_orders` / `_events` | 0 / 0 / 0 | 1 / 5 / 9 |
| `personal_collection_checkout_links` / `_public_orders` | 0 / 0 | 0 / 0 |
| `personal_sweep_runs` / `_reminders` | 0 / 0 | 2 / 2 |
| `merchant_limited_access` | 0 | 1 |
| `merchant_kyc_documents` | 0 | 0 |
| `sandbox_api_keys`, `webhook_endpoints`, `subscriptions`, `saas_invoices`, `saas_billing_profiles` | 0 | 0 |
| `billing_invoices`, `billing_journal_lines`, `commission_ledger`, `idempotency_keys` | 0 | 0 |

### 1.3 Indirect and application-level references discovered

| Reference | Rows | Effect if the duplicate merchant is deleted |
| --- | --- | --- |
| `legacy_application_imports.application_id → gateway_applications.id` (CASCADE) | 0 | None |
| `webhook_deliveries` via `webhook_endpoints` or `transactions` | 0 | None |
| `audit_logs.resource_id = 7b7cadd7…` (no FK, application-level) | **2** | Both rows survive; one of them (`83719d90-8fe7-4761-aff9-7cd150e0d962`, `gateway_application.submitted`, `merchant_id = NULL`) keeps a `resource_id` pointing at a deleted application. The other is row 3 above. |
| `audit_logs.metadata_json LIKE '%84589f1c%'` | 0 | None |
| `audit_logs.resource_id = 84589f1c…` | 0 | None |

### 1.4 Schema census (re-verified, not assumed)

- **52** columns across 52 tables declare `REFERENCES merchants(id)`.
- Delete behaviour: **43 CASCADE**, **7 NO ACTION** (restrictive: `audit_logs`, `billing_invoices`, `billing_journal_lines`, `commission_ledger`, `gateway_applications`, `idempotency_keys`, `transactions`), **2 SET NULL** (`merchant_kyc_documents`, `merchant_mode_onboarding`).
- **97** foreign-key edges exist in total; **8** tables sit at second level or deeper under `merchants` (`billing_invoice_items`, `billing_invoice_item_credits`, `legacy_application_imports`, `localproof_nonces`, `saas_invoice_lines`, `transaction_risk_flags`, `verification_attempts`, `webhook_deliveries`).
- **`PRAGMA foreign_keys = 1`** in production D1: enforcement is ON, so an unordered delete fails loudly instead of silently orphaning rows.
- **9 triggers**, all immutability guards on ledger and billing tables (`ledger_accounts_no_delete`, `ledger_journals_no_update/_no_delete`, `ledger_entries_no_update/_no_delete`, `billing_journal_entries_no_update/_no_delete`, `billing_journal_lines_no_update/_no_delete`). They do not fire for the duplicate: those tables hold 0 rows for it.
- **70** explicit indexes; none is unique on `merchants.email`, so no constraint collision is created by the remaining records.

---

## 2. Exact historical data lost

Two outcomes are possible, and they differ only in what is destroyed.

**Option A — delete the duplicate merchant only, after detaching the two restrictive rows.**
Nothing is lost. The gateway application row, the onboarding row and the audit row all survive with
`merchant_id = NULL`.

**Option B — delete the duplicate merchant and its gateway application row.**
Lost, permanently:

1. `gateway_applications` `7b7cadd7…`: the whole application record for OxigenDev as submitted on
   `2026-11-30 18:58:19` and approved at `2026-11-30 18:59:10`, including `business_type`, `website`,
   `monthly_volume`, `use_case` and the review note.
2. `audit_logs` `8079ecc7…` if it is deleted rather than detached: the record that the application was
   approved, by whom, and when.
3. The `merchant_id` link on the remaining audit rows: after deletion, `83719d90…` and any detached rows
   keep a `resource_id` that no longer resolves.

**Never lost under either option:** the canonical merchant, its API key, its transactions, payment links,
LocalProof devices and observations, personal collection orders and events, reconciliation cases, limited
access and UPI configuration. No financial record of the duplicate exists to lose.

---

## 3. Exact retained data

| Retained | Detail |
| --- | --- |
| Canonical merchant `2f7f7a91…` | `status=active`, unchanged by any proposed statement |
| Canonical API keys | 1 row, 1 unrevoked |
| Canonical financial records | 2 transactions, 2 payment links, 0 orders, 0 ledger rows |
| Canonical LocalProof | 3 devices, 10 observations, 14 audit events |
| Canonical personal lane | 1 profile, 5 orders, 9 events |
| Canonical reconciliation | 2 cases |
| Canonical access control | 1 `merchant_limited_access` row |
| Canonical audit trail | 14 `audit_logs` rows |
| Duplicate's onboarding row (Option A and B) | Kept, `merchant_id` becomes `NULL` automatically |
| Duplicate's audit row (Option A) | Kept, `merchant_id` becomes `NULL` |
| Both `gateway_application` audit rows under Option A | Kept, with a resolvable `resource_id` |

---

## 4. Foreign-key dependency sequence

Deletion must run children-first. `PRAGMA foreign_keys = 1` means a wrong order aborts rather than corrupts.

```
merchants (84589f1c…)
├── gateway_applications.merchant_id            NO ACTION   <-- must be handled FIRST (delete or detach)
├── audit_logs.merchant_id                      NO ACTION   <-- must be handled FIRST (delete or detach)
├── merchant_mode_onboarding.merchant_id        SET NULL    <-- automatic, no action needed
├── api_keys … transactions … payment_links …   CASCADE     <-- 43 tables, all 0 rows for this merchant
└── (2nd level) legacy_application_imports → gateway_applications   CASCADE, 0 rows
```

Why a single `DELETE FROM merchants WHERE id='84589f1c…'` is **not** safe as written:

1. `gateway_applications.merchant_id` is `NO ACTION` and holds 1 row, so the statement fails with a foreign-key
   constraint error.
2. `audit_logs.merchant_id` is `NO ACTION` and holds 1 row, so it fails for the same reason.
3. Even with those handled, SQLite does not guarantee the processing order between two cascading children that
   are linked by a `NO ACTION` edge (`personal_collection_public_orders.checkout_link_id →
   personal_collection_checkout_links`). It holds 0 rows for this merchant, so it cannot bite here, but the
   pattern is a trap for any future merchant with checkout links.

---

## 5. Transaction and rollback strategy

- **Transactionality.** D1 exposes no interactive `BEGIN … ROLLBACK` session through `wrangler d1 execute`.
  Statements sent in one `--file` or one batch are applied in order, and a failure part-way leaves the earlier
  statements applied. So the sequence must be ordered so that every intermediate state is valid, and the final
  merchant delete must be the last statement. A partial run is recoverable only by re-running the remaining
  statements, not by rolling back.
- **Rollback.** The only real recovery path is Cloudflare D1 **Time Travel** (point-in-time restore). It is a
  whole-database restore to a timestamp, not a row-level undo, so restoring would also discard unrelated writes
  made after that point (new orders, observations, audit rows). Whether Time Travel is available on the current
  plan, and its retention window, must be confirmed before any deletion; this report does not assume it.
- **No backup was created**, as instructed. A pre-deletion export would be the safest rollback artifact and
  requires separate approval.
- **Verification is possible before the destructive step.** Steps 1 and 2 (detach or delete the two restrictive
  rows) are independently valid and leave the system consistent, so they can be applied, inspected, and only
  then followed by step 3.

---

## 6. Recommended safe deletion procedure

Recommended: **Option A**, because it destroys no history and the duplicate has no financial or operational
data to clean up.

```
-- STEP 0 — preflight (read-only, run and read the output before anything else)
SELECT COUNT(*) AS dup_rows FROM merchants WHERE id='84589f1c-ffc1-4a3a-8fab-10ba2c158e65' AND status='pending';
SELECT COUNT(*) AS dup_txn FROM transactions WHERE merchant_id='84589f1c-ffc1-4a3a-8fab-10ba2c158e65';
SELECT COUNT(*) AS dup_keys FROM api_keys WHERE merchant_id='84589f1c-ffc1-4a3a-8fab-10ba2c158e65';
SELECT COUNT(*) AS dup_apps FROM gateway_applications WHERE merchant_id='84589f1c-ffc1-4a3a-8fab-10ba2c158e65';
SELECT COUNT(*) AS dup_audit FROM audit_logs WHERE merchant_id='84589f1c-ffc1-4a3a-8fab-10ba2c158e65';
-- canonical snapshot, to prove it is untouched afterwards
SELECT (SELECT COUNT(*) FROM transactions WHERE merchant_id='2f7f7a91-c597-4bae-8956-f5c089a35cb4') txn,
       (SELECT COUNT(*) FROM api_keys WHERE merchant_id='2f7f7a91-c597-4bae-8956-f5c089a35cb4' AND revoked_at IS NULL) active_keys,
       (SELECT status FROM merchants WHERE id='2f7f7a91-c597-4bae-8956-f5c089a35cb4') status;
-- EXPECTED: 1, 0, 0, 1, 1, then 2, 1, active

-- STEP 1 — detach the duplicate's gateway application (keeps the application record)
UPDATE gateway_applications
   SET merchant_id = NULL, updated_at = datetime('now')
 WHERE id = '7b7cadd7-6c9c-4bc0-a126-e995ebd2fb47'
   AND merchant_id = '84589f1c-ffc1-4a3a-8fab-10ba2c158e65';

-- STEP 2 — detach the audit row (keeps the approval history)
UPDATE audit_logs
   SET merchant_id = NULL
 WHERE id = '8079ecc7-6c79-4946-bb65-84e0ffb5edb3'
   AND merchant_id = '84589f1c-ffc1-4a3a-8fab-10ba2c158e65';

-- STEP 3 — delete the duplicate merchant only; status guard keeps an active record unreachable
DELETE FROM merchants
 WHERE id = '84589f1c-ffc1-4a3a-8fab-10ba2c158e65'
   AND status = 'pending';

-- STEP 4 — postflight (read-only)
SELECT COUNT(*) AS merchants_left FROM merchants;                              -- EXPECTED: 1
SELECT COUNT(*) AS canonical_ok FROM merchants
 WHERE id='2f7f7a91-c597-4bae-8956-f5c089a35cb4' AND status='active';          -- EXPECTED: 1
SELECT COUNT(*) AS dup_left FROM merchants WHERE id='84589f1c-ffc1-4a3a-8fab-10ba2c158e65'; -- EXPECTED: 0
SELECT COUNT(*) AS onboarding_kept FROM merchant_mode_onboarding WHERE merchant_id IS NULL;  -- EXPECTED: 1
SELECT COUNT(*) AS app_kept FROM gateway_applications WHERE id='7b7cadd7-6c9c-4bc0-a126-e995ebd2fb47'; -- EXPECTED: 1
SELECT COUNT(*) AS audit_kept FROM audit_logs WHERE id='8079ecc7-6c79-4946-bb65-84e0ffb5edb3';         -- EXPECTED: 1
```

Variant B, if the approved application must not survive as an orphan: replace Step 1 with
`DELETE FROM gateway_applications WHERE id='7b7cadd7-6c9c-4bc0-a126-e995ebd2fb47' AND merchant_id='84589f1c…';`
and accept the loss described in section 2. Do not combine Variant B's application delete with Variant A's
audit detach unless you accept two audit rows with an unresolvable `resource_id`.

If the change should live in the repository rather than a one-off command, the same statements become
`worker/migrations/0034_delete_duplicate_oxigendev_merchant.sql`, applied through `deploy-production.yml`
after review. That path is explicitly **not** authorized here and no such migration was created.

---

## 7. Risks and irreversible consequences

| # | Risk | Severity | Note |
| --- | --- | --- | --- |
| R1 | Audit history loss if the `audit_logs` row is deleted instead of detached | Medium | Option A avoids it entirely. Deleting destroys the only record that this application was approved. |
| R2 | Dangling `audit_logs.resource_id` pointing at a deleted application | Low | Application-level only; no query joins on it today, but any future forensic join would find 1–2 unresolved ids. |
| R3 | No row-level rollback | High | Recovery is whole-database Time Travel, which also reverts unrelated later writes. Confirm availability and retention before executing. |
| R4 | Partial application of the sequence | Medium | A failure between steps leaves a valid but half-finished state; it must be completed, not rolled back. |
| R5 | A later re-registration with `st***@gmail.com` inherits the detached onboarding row | Low | `merchant_mode_onboarding` is keyed by `applicant_email` and survives with `merchant_id = NULL`; the new signup would find an existing row with `pending_review` statuses rather than a clean slate. |
| R6 | Wrong record touched | High | Mitigated by exact-id predicates, the `status='pending'` guard, and a preflight/postflight canonical snapshot. The canonical id must never appear in a mutating statement. |
| R7 | FK enforcement surprises | Low | Enforcement is ON and every restrictive edge is identified above; a wrong order fails loudly rather than corrupting data. |
| R8 | Triggers blocking ledger work | None for this delete | 9 immutability triggers exist but all target ledger/billing tables with 0 rows for the duplicate. |

**Financial impact: none.** The duplicate holds no transactions, no orders, no payment links, no ledger
journals or entries, no reconciliation cases, no refunds and no payment confirmations. No money, balance or
settlement state depends on it.

---

## 8. Final confirmation

- **No deletion was executed.** No `DELETE` statement was run against any database.
- **No archive, suspension or modification** of the duplicate record was performed.
- **The canonical merchant `2f7f7a91-c597-4bae-8956-f5c089a35cb4` was not modified** in any way: it remains
  `active` with exactly 1 unrevoked API key, limited access, its UPI configuration and all of its financial,
  device and audit records.
- **No write of any kind reached production.** Every statement used in this assessment was a `SELECT`,
  executed through the Cloudflare D1 HTTP query API behind a local SELECT-only guard that refuses statements
  not starting with `SELECT`, any `;`, and any mutation keyword.
- **No migration or cleanup code was created or merged**, and **PR #53 was not merged**. No other PR was merged
  besides PR #54, which is a workflow/documentation change unrelated to this merchant.
- **No production backup was created**, and **no deployment** was performed.

**Awaiting explicit approval before any of the above is executed.**
