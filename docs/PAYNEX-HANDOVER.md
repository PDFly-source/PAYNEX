# PAYNEX — Project Handover
**Last reviewed:** 10 December 2026  
**Repository:** [PDFly-source/PAYNEX](https://github.com/PDFly-source/PAYNEX)  
**Default branch:** `main`  
**Reviewed main commit:** `35c70837c5c2bb41b51cad20b02e7f6bfa9a0bbc`

## 1. Product and operating boundary

PAYNEX is a self-hosted payment collection platform built around Cloudflare Workers and D1. The current personal collection lane (Route B) is an owner-operated, tightly capped UPI flow. It does not make PAYNEX a payment aggregator, PSP, bank integration, or custodian of customer funds.

**Core trust rule:** PAYNEX never claims bank verification for a LocalProof notification observation. A signed Android observation can move an order to `observed_paid`; only the owner can attest that the credit is visible and move it to `confirmed`. Every response in this lane must continue to report `bank_verified: false`.

A bank-issued small-merchant QR remains the preferred compliant route for sustained commercial collection. A personal VPA is not made compliant or risk-free by software caps.

## 2. Repository and deployment locations

| Component | Location |
| --- | --- |
| Source repository | `https://github.com/PDFly-source/PAYNEX` |
| Default branch | `main` |
| Worker source | `worker/src/` |
| D1 migrations | `worker/migrations/` |
| Worker tests | `worker/test/` |
| Android companion | `android/` |
| Static dashboard / payer page | `dashboard/` |
| Collection design notes | `docs/PERSONAL-COLLECTION-MODE.md` |
| LocalProof status | `docs/LOCALPROOF-STATUS.md` |
| Production Worker | `https://paynex-api.sbn50088.workers.dev` |
| Staging Worker | `https://paynex-api-v2-staging.sbn50088.workers.dev` |
| Production D1 | `paynex-db` |
| Staging D1 | `paynex-v2-staging` |

Do not put live API keys, Cloudflare tokens, private signing keys, personal UPI details, bank receipts/UTRs, customer data, or device identifiers in this public repository or in public documentation. Keep secrets in the approved secret store and device keys in Android Keystore.

## 3. Current implementation status (10 Dec 2026)

### Personal collection lane — shipped

- Worker module and additive migration `0031_personal_collection_lane.sql`.
- Owner-authenticated profile, allowlist, order creation/list/detail, cancellation, confirmation and reconciliation routes.
- Unique paise offsets distinguish concurrent orders with the same base amount.
- Exact-amount credit matching uses a bounded time window and reports ambiguity rather than guessing.
- Signed LocalProof device observations are minimised; raw notification text is not uploaded or stored.
- `observed_paid` and `confirmed` remain separate states; `bank_verified` remains false.
- The lane and migration 0031 were reported deployed to production in the supplied work log (PRs #32–#34).

### Android LocalProof — integrated

- PR #35 was merged on 9 Dec 2026.
- The Android companion UI was rebuilt in the PAYNEX dashboard visual language.
- Connection, consent, observation scope, device and diagnostics cards, status pill, adaptive launcher icon and app theme are included.
- Existing enrollment, revocation, notification-access and Keystore protections were retained.
- The merged PR states the existing `android-debug-apk` CI job builds and uploads the debug APK.

### Public checkout links — merged, deployment gate must be checked

- PR #36 was merged; main commit `35c7083`.
- Owner-authenticated routes mint, list and disable fixed-amount checkout links.
- Public routes preview a link, create an order using its server-fixed amount/customer reference, and expose token-scoped payer status.
- The payer page is `dashboard/pay.html?t={token}`.
- The caller never receives the merchant API key and cannot choose an arbitrary amount or customer reference.
- Link use limits and optional expiry are enforced; a use is reserved atomically and released if order creation is refused.
- Public status cannot attest or confirm a payment.
- Migration `0032_public_checkout_links.sql` is included in both staging and guarded-production deployment workflows and mirrored in `worker/schema.sql`.
- The main-branch Worker test workflow run #851 completed successfully. PR #36 reports 219 passing Worker tests.
- **Do not assume migration 0032 or the new public checkout path is live in production until the guarded production workflow and post-deploy smoke checks are confirmed.** Code merge and CI success are not proof of production rollout.

## 4. Current API surface

All owner routes below require merchant authentication.

| Method | Route | Purpose |
| --- | --- | --- |
| GET / POST | `/api/v1/personal/profile` | Read / save owner profile and risk settings |
| GET / POST | `/api/v1/personal/allowlist` | List / add allowed customer references |
| DELETE | `/api/v1/personal/allowlist/{ref}` | Remove an allowed reference |
| POST | `/api/v1/personal/orders` | Create an owner order |
| GET | `/api/v1/personal/orders` | List orders |
| GET | `/api/v1/personal/orders/{id}` | Read order and event history |
| POST | `/api/v1/personal/orders/{id}/cancel` | Cancel a pending order |
| POST | `/api/v1/personal/orders/{id}/confirm` | Owner attestation after credit is visible |
| POST | `/api/v1/personal/reconcile` | Expire stale orders and rerun matching |
| GET | `/api/v1/personal/unmatched` | Read unmatched credit observations |
| POST | `/api/v1/personal/checkout-links` | Create a fixed-amount public link |
| GET | `/api/v1/personal/checkout-links` | List links and remaining uses |
| DELETE | `/api/v1/personal/checkout-links/{id}` | Disable a link |

Public, unauthenticated payer routes:

| Method | Route | Purpose |
| --- | --- | --- |
| GET | `/api/v1/personal/public/checkout/{token}` | Preview a link |
| POST | `/api/v1/personal/public/checkout/{token}/orders` | Create an order from fixed link data |
| GET | `/api/v1/personal/public/orders/{public_token}` | Read payer-safe order status |

LocalProof device routes remain under `/api/v1/localproof/`.

## 5. Risk and safety controls

- Keep the personal lane allowlist-only and retain the configured low caps; do not increase limits merely to increase volume.
- Do not accept third-party funds or describe this lane as a merchant acquiring facility.
- Do not treat screenshots, typed UTRs, redirects, payer claims or notification text as bank proof.
- Duplicate notifications from more than one UPI app are expected; the first valid observation may claim an order and later duplicates remain unmatched.
- Notification delivery can fail due to OS restrictions, package-name changes, app format changes or network loss.
- LocalProof is an observation source, not a bank feed. It has no chargeback protection.
- Keep tax and accounting records and consult the bank/provider before using a personal VPA for commercial activity.

## 6. Immediate next work (priority order)

1. Verify the guarded production deployment for PR #36, migration 0032, Worker release and public payer page with smoke tests. Do not bypass the production confirmation gate.
2. Complete physical-device validation on the target Android device: consent, pairing, notification parsing, signature verification, revocation, battery restrictions and network-loss behaviour.
3. Build the owner dashboard for orders, unmatched observations, checkout links and sweep status.
4. Implement a real sweep reminder/automation; the current sweep interval is a reminder/configuration, not proof of an automated transfer.
5. Review and revoke any obsolete device enrollment after confirming the currently active device.
6. Add operational monitoring and clear user-facing explanations for pending, observed, confirmed, expired, cancelled and unmatched states.

## 7. Release and migration discipline

- Pushes to `main` trigger the staging workflow.
- Production is guarded. Use the documented `DEPLOY-PRODUCTION` confirmation and the required Google redirect confirmation; never infer approval from a successful staging run.
- Add every new migration to both relevant deployment workflows and verify the resulting D1 schema before Worker rollout.
- Keep migrations additive/idempotent where possible. D1 SQL execution does not accept transaction wrappers embedded in migration files in this project; follow the repository workflow.
- After production rollout, check Worker health, unauthenticated owner-route rejection, public checkout preview/order/status, and that no public route can confirm a payment.

## 8. Related documents

- [Personal Collection Mode](PERSONAL-COLLECTION-MODE.md)
- [LocalProof status](LOCALPROOF-STATUS.md)
- [LocalProof safety and limitations](PERSONAL-UPI-SAFETY-AND-LIMITATIONS.md)
- [Latest work log](PAYNEX-LATEST-WORK.md)
