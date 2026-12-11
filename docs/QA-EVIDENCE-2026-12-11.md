# QA evidence — 11 December 2026

Every result below was produced by a command in this session against the repository,
the live production Worker or the production D1 database. Read-only unless stated.
Nothing in this document authorises a deployment.

## 1. Automated suite (local, on `main`)

| Check | Command | Result |
| --- | --- | --- |
| Worker + Android + workflow tests | `cd worker && npm test` | **372 tests, 372 pass, 0 fail** |
| Migration tracking | `node scripts/check-migrations.mjs` | PASS: 36 files, every file applied by an executable path |
| Documentation consistency | `node scripts/check-docs.mjs` | PASS: 51 markdown files |
| Migration history reconciler (dry run) | `node scripts/reconcile-migration-history.mjs` | PASS, writes nothing |
| Production gate regression | `worker/test/production-gate.test.js` | pass (inside the suite) |
| Workflow YAML parser | `worker/test/workflow-yaml.test.js` | pass (inside the suite) |

The suite includes the authorisation matrix (`merchant-authz.test.js`), ledger balancing
(`ledger.test.js`), payment lifecycle (`payments-core.test.js`, `personal-lane.test.js`),
UPI input validation (`upi-intent.test.js`, `statement-csv.test.js`), rate limits
(`csp-rate-cap.test.js`, `security-hardening.test.js`), CSP collector
(`csp-reports.test.js`), admin session revocation (`admin-sessions.test.js`) and the
production gate (`production-gate.test.js`).

## 2. Production authorisation boundary (live probes, read-only GET)

| Request | Status | Body |
| --- | --- | --- |
| `GET /api/v1/transactions` | 401 | `{"error":"Unauthorised"}` |
| `GET /api/v1/payment-links` | 401 | `{"error":"Unauthorised"}` |
| `GET /api/v1/api-keys` | 401 | `{"error":"Unauthorised"}` |
| `GET /api/v1/ledger/journals` | 401 | `{"error":"Unauthorised"}` |
| `GET /api/v1/personal/orders` | 401 | `{"error":"Unauthorised"}` |
| `GET /api/v1/limited/api-keys` | 401 | `{"error":"A verified account with an active limited-access grant is required"}` |
| `GET /api/admin/overview` | 401 | `{"error":"A verified Google/email session is required"}` |
| `GET /api/admin/merchants` | 401 | `{"error":"A verified Google/email session is required"}` |
| `GET /api/v1/transactions` with `x-api-key: pn_test_invalid_audit_key` | 401 | `{"error":"Unauthorised"}` |
| `GET /api/admin/overview` with `x-api-key: pn_test_invalid_audit_key` | 401 | `{"error":"A verified Google/email session is required"}` |

**Conclusion:** a merchant API key cannot reach admin or cross-merchant routes, an invalid
key is rejected everywhere, and no admin data is served unauthenticated. No probe returned
`200`.

## 3. Capability posture (`GET /api/config`, production)

- Phase A `active`, mode `independent_merchant_direct`.
- Phase B `active`, mode `provider_neutral_orchestration`.
- Phase C **`locked`, `enabled: false`** — own PA/PSP/TPAP, escrow, pooled settlement and
  network participation remain unavailable through runtime configuration.
- `payment_verification`: `trusted_live_bank_feed: false`, `authorised_provider_adapter: false`,
  `customer_screenshot_as_proof: false`, `customer_entered_utr_as_proof: false`,
  `automatic_paid_without_trusted_evidence: false`.
- `PAYTM_ENABLED` is `false` in both `[vars]` blocks of `worker/wrangler.toml`.

**Conclusion:** `bank_verified` cannot become true from a UTR, screenshot, notification or
LocalProof observation, and no provider is active.

## 4. Payment lifecycle state in production (aggregate counts only)

| Table | Rows | Note |
| --- | --- | --- |
| `merchants` | 1 | `OxigenDev`, `upi_account_type=personal`, **`upi_ownership_verified=0`**, active |
| `transactions` | 2 | both `pending`, no provider |
| `orders` | 0 | |
| `personal_collection_orders` | 5 | 1 confirmed, 1 cancelled, 3 expired |
| `localproof_observations` | 12 | observations only |
| `ledger_entries` | 0 | no journal posted, consistent with no confirmed payment |
| `admin_sessions` | 0 | admin session table exists, no session yet |
| `csp_reports` | 0 | report-only CSP has collected nothing yet |
| `personal_sweep_runs` | 2 | cron alive, 12 hour sweep interval per profile |

**Conclusion:** no payment has ever been confirmed in production, so no unverified payment
has been presented as verified. The `pending -> observed_paid -> confirmed` transition is
proven by tests, not by production data.

## 5. Secret handling

- No secret value was read, printed or committed. Cloudflare secret **names** only:
  production has `ADMIN_ACCESS_KEY`, `ADMIN_API_TOKEN`, `ADMIN_EMAIL`, `BETTER_AUTH_SECRET`,
  `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `PAYNEX_BRIDGE_ENCRYPTION_KEY`,
  `RESEND_API_KEY`, `WEBHOOK_ENCRYPTION_KEY`.
- `UPI_PROVIDER_WEBHOOK_SECRET` is **not bound** in either environment, so the deferred
  UPI-partner webhook returns 503 before any database access (code-verified at
  `worker/src/index.js:1374`).
- The owner Android app stores the merchant key with an Android Keystore AES-GCM key and
  masks it in the UI (`OwnerCore.maskKey`); no admin token is compiled into the APK.

## 6. Explicitly NOT tested

- Physical-device LocalProof QA (notification access, background delivery, offline queue
  drain, device revocation). No device is available to this session. **NOT TESTED.**
- Android 16 (API 36) behaviour. The build targets API 35. **NOT TESTED.**
- Real-money payment, refund or settlement. Requires separate owner approval. **NOT TESTED.**
- Google OAuth sign-in end to end. See `docs/GOOGLE-OAUTH-CALLBACK-VERIFICATION.md`. **BLOCKED.**
- Production Worker deployment of `main`. Requires exact `DEPLOY-PRODUCTION` approval.
  **NOT AUTHORIZED.**
