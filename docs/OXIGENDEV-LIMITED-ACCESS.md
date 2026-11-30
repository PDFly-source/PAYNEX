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

## Release gates still pending

- CI worker tests and syntax checks passed on PR head `1f1f9d212437b44aeaa32befcbc5158cffd32d0c` (run #624); GitHub Pages validation also passed.
- PR #23 remains draft and unmerged pending approval for staging rollout.
- Back up and inspect the isolated staging D1 schema; apply migrations 0023 and 0024 to staging only after explicit approval.
- Test Google sign-in with the merchant's verified email, admin grant/revoke, storefront draft save, sandbox record creation, access revocation and denied live API routes.
- Verify GitHub Pages and Worker staging deployment behavior. Production Worker and production D1 are not changed by this PR.
