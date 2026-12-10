# PAYNEX — Latest Work Log
**Last updated:** 10 December 2026  
**Repository:** [PDFly-source/PAYNEX](https://github.com/PDFly-source/PAYNEX)  
**Main commit reviewed:** `35c70837c5c2bb41b51cad20b02e7f6bfa9a0bbc`

This document supersedes the earlier handover/work-log snapshot for the current Route B personal collection and LocalProof work. It records repository evidence separately from production claims.

## Executive status

| Area | Current status | Evidence / boundary |
| --- | --- | --- |
| Personal collection Worker lane | Merged and previously reported deployed | PRs #32–#34; migration 0031 |
| LocalProof Android premium UI and diagnostics | Merged to main | PR #35 merged 9 Dec 2026 |
| Public checkout links and payer page | Merged to main | PR #36; main commit 35c7083 |
| Worker CI after public checkout merge | PASS | Main workflow run #851; 219 tests reported by PR #36 |
| Public checkout production rollout | Needs guarded release verification | Merge/CI alone do not prove migration 0032 is live |
| Owner dashboard for orders/unmatched/sweep | Not yet implemented as a complete screen | Remains open |
| Automated sweep reminder | Not yet implemented | Current interval is configuration/reminder only |
| Physical Android device validation | Still required | CI build is not a substitute for device testing |

## Work completed

### 1. Personal collection lane (migration 0031)

The isolated personal collection lane supports owner-managed UPI collection without exposing the merchant API key to customers. The owner creates an order with a base amount; the system adds a unique paise offset and returns the exact UPI intent. The matching engine only accepts a signed, minimised credit observation with the exact payable amount in the permitted time window.

State transitions are deliberately two-step:

`pending → observed_paid → confirmed`

- `observed_paid` means the owner's enrolled Android device submitted a valid signed observation that matched the order.
- `confirmed` requires an explicit owner attestation that the credit is visible in the owner's UPI/bank app.
- The lane always reports `bank_verified: false`; no bank or PSP server-to-server verification is provided.

The personal lane and migration 0031 were reported applied to staging and production in the earlier rollout record.

### 2. LocalProof Android companion — PR #35 merged

PR #35, “rebuild LocalProof console in the PAYNEX dashboard visual language,” was merged on 9 December 2026.

Included:
- Premium dark PAYNEX visual system, status pill and brand header.
- Connection, Consent, Observation scope, Device and Diagnostics cards.
- Adaptive launcher icon and app theme.
- Existing preferences and enrollment/revocation flows retained.
- Merchant API key remains encrypted at rest using Android Keystore; device signing key remains generated and held by Android Keystore.
- Consent gate still controls notification access; notification content is parsed locally and minimised fields are sent.

The PR states the existing `android-debug-apk` CI job builds and uploads the debug APK. Physical Android validation remains a separate task.

### 3. Public checkout links — PR #36 merged

PR #36 adds a public payer path so a merchant website, web app or Android app does not need to receive the merchant API key.

Owner routes:
- `POST /api/v1/personal/checkout-links` — create a link with fixed amount, fixed customer reference, optional expiry and use limit.
- `GET /api/v1/personal/checkout-links` — list links and remaining uses.
- `DELETE /api/v1/personal/checkout-links/{id}` — disable a link.

Public routes:
- `GET /api/v1/personal/public/checkout/{token}` — preview the link.
- `POST /api/v1/personal/public/checkout/{token}/orders` — create an order using only the link's server-side amount and customer reference.
- `GET /api/v1/personal/public/orders/{public_token}` — read payer-safe status.

Payer UI:
- `dashboard/pay.html?t={token}` previews the link, creates the order, renders the UPI QR and polls status.
- Public responses omit internal merchant/customer/observation identifiers.
- A public caller cannot choose an amount, choose a customer reference, or confirm a payment.
- A link use is atomically reserved and released if order creation is refused.

Database and rollout:
- New additive/idempotent migration: `0032_public_checkout_links.sql`.
- Both staging and guarded-production workflows include migration application and schema checks.
- `worker/schema.sql` mirrors the migration.
- PR #36 reports 11 public-checkout test cases and 219 passing Worker tests.
- Main-branch Worker CI run #851 completed successfully after the merge.

**Production note:** The reviewed evidence confirms merge and CI, not the completion of the guarded production release for migration 0032. Verify the production workflow and run post-deploy smoke tests before describing public checkout links as live.

## Verified repository facts

- PR #35 is merged.
- PR #36 is merged.
- Current main commit reviewed: `35c70837c5c2bb41b51cad20b02e7f6bfa9a0bbc`.
- Worker CI run #851 completed with conclusion `success`.
- PR #36 reports 219 passing Worker tests.
- Migration 0032 and its workflow hooks are present in main.

## Open work

### P0 — release verification
1. Inspect the latest guarded production workflow run.
2. Confirm migration 0032 exists in production D1.
3. Confirm the Worker and static payer page are deployed.
4. Smoke-test public link preview, order creation, QR intent and token-scoped status.
5. Confirm public routes cannot move an order to `confirmed`; owner attestation remains required.
6. Preserve the production confirmation gate and Google redirect confirmation.

### P1 — operational usability
1. Add an owner dashboard for orders, unmatched credits, checkout links, device status and sweep status.
2. Add real sweep reminders/automation and delivery-failure visibility.
3. Add a safe workflow for reviewing unmatched observations and stale orders.
4. Revoke obsolete device enrollment only after verifying the currently active device.

### P1 — Android validation
1. Install the CI-built APK on the target Android device.
2. Verify consent and notification access flow.
3. Verify actual package allowlisting and notification parsing for the UPI apps in use.
4. Verify signature submission, duplicate notification behaviour and device revocation.
5. Test battery restrictions, offline/network-loss behaviour and recovery.

## Security and privacy notes

Do not copy live merchant API keys, Cloudflare tokens, personal UPI identifiers, payee names, customer details, bank receipts/UTRs, email addresses or device IDs into public documentation. Rotate credentials if they have been exposed. The public checkout design is specifically intended to keep the merchant API key out of payer-facing clients.

## Related documentation

- [Project handover](PAYNEX-HANDOVER.md)
- [Personal Collection Mode](PERSONAL-COLLECTION-MODE.md)
- [LocalProof status](LOCALPROOF-STATUS.md)
