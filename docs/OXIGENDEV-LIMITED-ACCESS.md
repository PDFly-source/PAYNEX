# OxigenDev limited-access implementation

## Implemented in PR #23

- Additive D1 grant/revoke table with actor, reason and timestamps.
- Admin-only grant/revoke endpoint and merchant queue indicator/action.
- Dedicated verified-account session lookup that requires an active, non-revoked limited-access grant and does not require changing merchant live status.
- Limited merchant workspace API for storefront drafts.
- Isolated sandbox checkout records for UPI QR, UPI Intent, card, net banking and wallet method simulation.
- Merchant portal UI for storefront drafts and sandbox test records.
- Regression tests for access separation, admin authorization ordering and sandbox/live data isolation.

## Important separation

Limited access is not full merchant activation. The merchant's live status remains pending; no live API key is issued. Sandbox outcomes are simulated and do not update live orders, transactions, fulfilments, subscriptions, payment webhooks or ledger journals.

A personal UPI ID is not evidence of business-account ownership. Direct public UPI collection remains unavailable until a merchant-eligible business account and independent ownership evidence are reviewed. Card, net banking and wallet remain test simulations until the merchant has an approved provider/acquirer integration.

## Payment methods available to OxigenDev

| Method | Limited mode | Live mode |
|---|---|---|
| UPI QR / UPI Intent | Simulated sandbox | Requires eligible merchant business UPI and authorised confirmation path |
| Cards | Simulated sandbox | Requires approved PSP/acquirer |
| Net banking | Simulated sandbox | Requires approved PSP/acquirer |
| Wallets | Simulated sandbox | Requires approved provider |

## Mode-aware onboarding update (2026-11-30)

- Shared Identity KYC and Business KYB review states are stored separately from independent Mode A, Mode B and Mode C eligibility states.
- Verified applicants can save a UPI ID and choose personal/business account type before merchant activation. Updating or clearing the UPI ID resets ownership verification; personal UPI is never marked as business-owned.
- Admin mode reviews require a reviewer note and shared Identity + Business approval before approving a mode or UPI ownership. Identity/business decisions are also mirrored into the existing merchant review queue used by merchant activation.
- Mode A can be reviewed for manual UPI use, but UPI QR/Intent never confirms payment. Public live collection still requires the applicable merchant eligibility and independent ownership evidence.
- Mode B statement ingestion is deliberately blocked: CSV import and bank-feed integrations are not configured for this deployment. Admin cannot mark Mode B approved until an authenticated source and reconciliation tests exist.
- Mode C approval requires an active live provider connection for the selected provider; provider name entry alone is not approval.
- Evidence fields currently accept reference IDs only. Secure document upload/storage, document inspection and statement ingestion are not implemented. Do not upload raw identity or bank data into the JSON reference field.

## Staging rollout — 2026-11-30

- Owner-approved staging rollout completed successfully.
- D1 backup/export completed before schema changes. The staging database export reached `status: complete`; bookmark: `00000067-00000000-00005133-3d70e6a71552585d69d60f4b444c8620`.
- Existing V2 schema and migrations 0018–0022 were checked; migrations 0023, 0024 and 0025 were applied successfully to staging D1 `paynex-v2-staging`.
- Staging Worker `paynex-api-v2-staging` deployed successfully; version `8fa2460b-b0ea-4ba7-bca7-be28f2ba0e3b`.
- Health smoke test passed: `ok=true`, `service=PAYNEX API`, `mode=collection-only`, `payment_status_policy=pending_until_authorised_verification`.
- Worker regression suite passed in run `46477503758`; staging deployment workflow passed in run `46477503271`.
- OxigenDev production merchant record remains unchanged. No production record was copied into staging; staging onboarding still needs a verified Google session to submit the real applicant profile.

## Remaining verification and release gates

- PR #23 remains draft and unmerged. Latest staging deployment and Worker regression checks passed at commit `796b3f4409f026e22384c88b41303fa4e2bf0027` (run IDs `46477503271` and `46477503758`). The docs-only status refresh does not change Worker code.
- Still required: sign in to the staging portal with the merchant's verified Google account; submit/read back the onboarding profile; test UPI save; test admin grant/revoke; save a storefront draft; create sandbox records; confirm revoked access and all live routes remain denied.
- OxigenDev production merchant row remains in production only; it was not copied into staging. Do not treat a successful staging schema/health check as a completed merchant application or approval.
- KYC evidence references are metadata only in this branch; a secure private document upload, malware/content validation, access-controlled reviewer retrieval and retention/deletion lifecycle are still required before claiming full document KYC.
- Mode B statement ingestion is explicitly blocked from approval until authenticated source provenance, safe file parsing, matching, duplicate/replay checks and reviewer workflows are implemented and tested.
- Mode C requires a real approved provider connection and server-side verification; no provider connection or live collection was activated.
- Production Worker/D1 were not changed. A future production release requires a fresh `DEPLOY-PRODUCTION` confirmation and successful readiness checks.

## Mode A / B / C onboarding (PR #23 follow-up)

- Migration `0025_merchant_mode_aware_onboarding.sql` stores a shared applicant KYC/KYB profile and independent review states for Mode A, Mode B, Mode C and UPI ownership.
- Verified applicants can save a UPI ID before live merchant activation. The UPI ID is validated and stored against the applicant profile; if a matching merchant row already exists, its configured UPI profile is updated with ownership reset to unverified.
- Personal UPI is explicitly distinguished from business UPI. Saving a personal UPI ID does not prove business ownership, approve commercial collection, issue API keys or confirm a payment.
- Mode A review is manual/evidence-based; Mode B records the statement source (CSV or authorised bank feed) and requires provenance/matching review; Mode C requires an approved provider connection and server-to-server confirmation.
- Admin endpoints expose the review queue and separate decisions for identity, business, each mode and UPI ownership. All decisions are audited.
- Merchant portal captures selected modes, UPI ID/account type, statement source, provider code, evidence reference IDs and compliance acknowledgement. Evidence references are metadata only; this form is not a secure document upload vault and must not receive raw Aadhaar/PAN/bank-account numbers or document contents.
- The new migration is wired into production, V2 staging and Worker staging workflows. Production remains gated by the existing explicit release confirmation; no deployment has been performed from this branch.
