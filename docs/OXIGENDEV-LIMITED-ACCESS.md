# OxigenDev limited-access implementation

## Current delivery state

This change introduces an additive D1 table for an audited limited dashboard-access grant. It does not change merchant status, approve bank ownership, issue API keys, or enable checkout. A grant is deliberately separate from live merchant approval.

## Eligibility and security contract

- Identity and business reviews may remain approved while bank ownership remains pending.
- A personal UPI profile is not evidence of business-account ownership.
- Limited access must be enforced through a dedicated authenticated session scope and a route allowlist. It must not be implemented by changing the merchant to active.
- Live payment initiation, public payment-link collection, provider connections, refunds, subscription fulfilment, paid entitlements, API-key use, verified ledger posting and live webhooks remain unavailable until full live eligibility is independently satisfied.
- Sandbox data must be explicitly marked as test data and must not update live payment/order state.
- The grant and revocation must be audited with actor, reason and timestamps.

## Migration

Apply `0023_merchant_limited_dashboard_access.sql` only after staging backup and schema checks. Production migration is not part of this branch.

## Not yet enabled

The migration alone is not a usable merchant access feature. Authenticated session-scope middleware, merchant-facing limited workspace, route allowlist tests, admin grant/revoke controls, staging D1 migration and end-to-end browser QA remain required before release.
