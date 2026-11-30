# PAYNEX V2 staging release candidate

This file records the staging-only release gate for the V2 integration branch.

- Target Worker: `paynex-api-v2-staging`
- Target D1 database: `paynex-v2-staging`
- Production Worker and production D1 are out of scope.
- Provider live credentials and live payment processing remain disabled.
- Required checks: Worker regression tests, additive migrations 0018-0020, staging deployment, health check, authenticated route smoke tests, and ledger invariants.
- A successful build or unit-test run alone does not constitute a successful staging release.
