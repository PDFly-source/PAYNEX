# PAYNEX Release Readiness — 2026-12-14

Scope of this report: PR #88 (`feat/native-premium-create-forms-20261213`, head `f76ea0a`).
Every line is evidence-based. Nothing here has been deployed to production.

## Status summary

| # | Item | Status | Evidence |
|---|---|---|---|
| 1 | Total screens | **49 / 60 PASS, 11 GAP** | `docs/NATIVE-60-SCREEN-ACCEPTANCE-MATRIX.md`, generated from the route registry and the Worker route table |
| 2 | Fully functional screens | **49** read real authenticated data; 6 have native create forms; 10 have native record/review actions | `PremiumModuleCatalogTest`, `NativePremiumFormValidationTest` |
| 3 | Single APK package / version / size | `com.paynex.owner` · 1.0.0 (8) · 13,765,978 bytes | manifest read from the built APK; `build.gradle.kts` |
| 4 | APK signature and SHA-256 | **BLOCKED** for release signing; debug artefact SHA-256 `e9241518b47fd121a899b7d17a2568df806978decaf8659f6a40486944ee130f` | `apksigner` cannot run without the signing workflow; see §Blockers |
| 5 | Owner + LocalProof in one APK | **PASS** | both component classes and manifest entries present in the built APK; one `LAUNCHER` intent |
| 6 | Authentication and security | **PARTIAL** — implemented, runtime **NOT TESTED** | see §Authentication |
| 7 | Payment workflow tests | **NOT TESTED** against a real UPI account; state machine verified in Worker tests | `worker/test` green (run 49148724362) |
| 8 | Ledger and reconciliation | **PASS (unit/CI)**, no production reconciliation run | `worker/src/ledger.js`, worker tests |
| 9 | Worker CI / Android CI | **PASS** | [49148724362](https://github.com/PDFly-source/PAYNEX/actions/runs/49148724362) · [49148724308](https://github.com/PDFly-source/PAYNEX/actions/runs/49148724308) |
| 10 | PR and merged commit | PR #88 open, **not merged** | head `f76ea0a` |
| 11 | Migrations | 38 migrations on `main` (0001–0038), additive; **no production migration run** | `worker/migrations` |
| 12 | Public website | **PASS** — https://pdfly-source.github.io/PAYNEX/ (HTTP 200) | live check |
| 13 | Owner portal | **PASS** — https://paynex-api.sbn50088.workers.dev/workspace (HTTP 200) | live check |
| 14 | Admin portal | **PARTIAL** — same authenticated console; separate admin host not configured | — |
| 15 | Merchant portal | **PARTIAL** — `/dashboard` returns 307 redirect; merchant portal is not independently verified | live check |
| 16 | Production Worker health | **PASS** — `/health` → `{"ok":true,"mode":"collection-only"}` | live check |
| 17 | Production deployment workflow | **NOT RUN** — no release dispatch, no approval | — |
| 18 | Rollback plan | **READY** | `docs/ROLLBACK-RUNBOOK-v1.0.0.md` |
| 19 | External approvals | **OPEN** — see §Regulatory gates | — |

## Authentication

Implemented: Worker-issued access token held in memory, rotating refresh token encrypted
with AES-256-GCM under an Android Keystore key, single transparent refresh on 401, local
token clear on unauthorized session, Admin Key never persisted, Google sign-in via
`google-nonce` → `google-login` with a single-use nonce.

Not tested: Google sign-in and Admin Key sign-in on a physical device, refresh-token
rotation across a process restart, and revocation propagation. These need a device or
emulator run, which this environment does not provide.

## Payment state model

`pending → observed_paid → confirmed` is preserved. `bank_verified` is never set from a
notification, a UTR or a screenshot. LocalProof is observation only. The Worker refuses
UPI mandate creation until a provider adapter is configured, and `/api/admin/premium/settlements`
reports `paynex_holds_funds: false`.

## Regulatory gates (not satisfied by this release)

PAYNEX remains **collection-only and non-custodial**. Before any of the following can be
enabled, the owner must obtain and record the corresponding approval:

1. Third-party merchant payment aggregation / PA / PSP / TPAP operation.
2. Escrow, pooled balances, settlement or payout to third parties.
3. Provider-backed processing beyond the merchant's own permitted UPI account.

No such capability is enabled by this release, and none is advertised in the app.

## Blockers

1. **Signed release APK** — two owner actions are required:
   - the GitHub credential used here is a fine-grained token without the `Workflows`
     permission, so `.github/workflows/release-apk.yml` cannot be pushed (GitHub rejects
     the push). The file is ready in this conversation's workspace;
   - four repository secrets must be created (`docs/SIGNED-RELEASE-KEY-SETUP.md`). The
     release keystore has already been generated and handed to the owner as an encrypted
     backup; it is not in the repository.
2. **Production deployment** — requires a fresh explicit owner approval and the
   regulatory/provider checks above.
3. **Device acceptance testing** — requires a physical device or emulator.
4. **Real-money UPI test** — requires the owner's UPI account and provider permission.

## What was not touched

No production deploy, no dispatch, no rollback, no production D1 read or write, no
migration run, no secret read, rotation or replacement, no merchant key or permission
change, no payment or refund, no merge.

---

## Final verification — 2026-12-14 (later pass)

**Code commit verified:** `e073736` on `feat/native-premium-create-forms-20261213` (PR #88, Draft, open, unmerged).

| Check | Result | Evidence |
|---|---|---|
| Worker test suite | PASS, 412 tests (404 baseline + 8 new) | CI run `49208721627` |
| Android CI (unit tests, assembleDebug, lintDebug, APK structure) | PASS | CI run `49208721621` |
| GitHub Pages build | PASS | CI run `49208721617` |
| Single APK output | PASS, exactly one `ownerApp-debug.apk` in the artifact | artifact `16715119939` |
| APK package / version | `com.paynex.owner`, `1.0.0` | manifest read from the built APK |
| APK size | 13,782,362 bytes | downloaded artifact |
| APK SHA-256 | `6f85b85202ee0094600bfccf8457232e006b1c6e1dd9d6c9ebe7bb1be9566f2a` | computed locally from the downloaded APK |
| LocalProof inside the APK | PASS: `LocalProofNotificationListener`, `ObservationDrainWorker`, `com.paynex.localproof.MainActivity` present, single LAUNCHER | dex and manifest inspection |
| WebView usage | PASS at source level (0 hits); one `android/webkit/WebView` descriptor appears in a bundled framework type table, not as app UI | dex string-pool inspection |
| 60-screen matrix | 59 PASS / 1 GAP | `docs/NATIVE-60-SCREEN-ACCEPTANCE-MATRIX.md` |

### Still not done, and why

- **Signed release APK: BLOCKED.** The available GitHub credential is a fine-grained
  PAT with full repository admin but without the Actions Secrets or Workflows
  permissions. It cannot create `.github/workflows/release-apk.yml` (push is rejected)
  and cannot write the four `PAYNEX_RELEASE_*` secrets (HTTP 403). The signing config
  is already in `android/ownerApp/build.gradle.kts` and refuses to fall back to the
  debug key. Once the workflow file and secrets exist, one dispatch produces the
  signed APK. The keystore itself was generated and delivered to the owner separately
  and is not in the repository.
- **Device / instrumentation tests: NOT TESTED.** No Android device or emulator is
  reachable from this environment.
- **Real UPI payment end-to-end: NOT TESTED.** Requires the owner's payment account
  and explicit approval for a controlled transaction.
- **Production deployment: NOT AUTHORIZED.** No production deploy, dispatch, rollback,
  migration or D1 access was performed in this pass.

---

## 60/60 closure — backup and restore

The last open route, `backup-restore`, now reports real status instead of showing a gap notice:

- New read-only owner resource `GET /api/admin/premium/backup` (admin-authenticated, no writes).
- Returns `in_app_backup: false`, `in_app_restore: false`, `operator_managed: true`, the three operator steps, the runbook path and live row counts for the exportable datasets.
- Never returns a backup file, download URL, credential or restore token; a worker test asserts no artefact-shaped key and no `https://` value in the payload.
- The native screen renders an `OPERATOR-MANAGED · NO IN-APP RESTORE` panel plus the live dataset sizes, so it is informative without implying the app can restore data.
- Catalog guard updated: no route may lack an `/api/admin/` source, and `backup-restore` must map to `/api/admin/premium/backup`.

Matrix after this change: **60 PASS / 0 GAP** (`scripts/generate-acceptance-matrix.py`).
