# Merchant API least-privilege matrix

Status: reference document. It records how PAYNEX authorises merchant API traffic today,
what each credential class may reach, and what must change before a limited-scope key is
handed to a third party. No key is created, revoked or rotated by this document.

## 1. Credential classes

| Class | Storage | Lookup | Scope |
| --- | --- | --- | --- |
| Live merchant key (`pn_live_...`) | `api_keys` | `authenticate()` joins `api_keys` to `merchants` where `status='active'` | Full merchant scope for its own merchant only |
| Sandbox key (`pn_test_...`) | `sandbox_api_keys` | `authenticateSandboxApiKey()` joins `sandbox_api_keys` to `merchant_limited_access` | Limited access only, and only with an active grant |
| Owner session | Better Auth session | `authenticate()` / `authenticateLimitedMerchant()` | Full merchant scope, or limited scope when only a limited grant exists |
| Admin session | Admin allowlist plus Google or email session, or the admin secret-key session | `authenticateAdmin()` | Admin portal only |

Two structural properties matter:

1. `authenticate()` reads only `api_keys`, so a `pn_test_` key can never be promoted to full
   merchant scope by table overlap. The separation is by table, not by prefix string.
2. Every merchant-scoped query binds the merchant id returned by the credential, never an id
   supplied by the caller, so one credential cannot address another merchant's rows.

## 2. Expected status by credential class

| Endpoint group | No key | Invalid key | Live key | `pn_test` key | Admin session |
| --- | --- | --- | --- | --- | --- |
| `/api/v1/limited/profile`, `/storefront`, `/api-keys`, `/sandbox-checkouts` | 401 | 401 | 401 | 401 without an owner session | n/a |
| `/api/v1/merchant/*`, `/api/v1/orders`, `/api/v1/payment-links`, `/api/v1/payment-attempts`, `/api/v1/reconciliation`, `/api/v1/ledger/*`, `/api/v1/billing/*`, `/api/v1/summary`, `/api/v1/api-keys` | 401 | 401 | 200 for its own merchant | 401 | n/a |
| `/api/admin/*` | 401 | 401 | 401 | 401 | 200, or 503 when `ADMIN_EMAIL` is unset |
| `/api/v1/personal/*` (personal lane) | 401 | 401 | 200 for its own merchant | 401 | n/a |
| `/api/csp-report` (report-only collector) | 204, not authenticated by design | 204 | 204 | 204 | n/a |

Anything that returns 200 for a credential class not listed as permitted is a defect.

Admin surfaces fail closed: without `ADMIN_EMAIL` the admin layer answers 503, and with an
allowlist configured but no admin session it answers 401. A merchant key must never receive a
success status from an admin route.

## 3. Mutation endpoints and limited scope

Under limited access, every mutating route on the full merchant surface must be rejected before
any write is attempted: payment link create and disable, order create and cancel, personal lane
order and checkout-link writes, API key create and revoke, merchant settings, refunds, ledger
posting and reconciliation changes. The tests assert both the status code and that zero writes
reach the database.

Limited-access workspaces are sandbox-only: `capabilities` reports `live_collection:false`,
`live_api_keys:false`, `refunds:false` and `verified_ledger_posting:false`, and sandbox outcomes
never mark a live order paid.

## 4. OxigenDev position

The supplied key authenticates on production as merchant OxigenDev with full merchant scope. The
`/api/v1/limited/*` routes answer 401 for it, which confirms no limited-access grant exists for
that merchant. Consequences:

- It must not be used for broad endpoint testing; a full-scope production key can read orders,
  payment links, reconciliation, ledger, billing and the key list.
- Least privilege for OxigenDev needs two separate owner decisions: grant limited access to the
  merchant, and issue a `pn_test_` sandbox key for that grant. Neither is performed here.
- Until then, read-only GET probes are the only acceptable use, and they are not a substitute for
  the authorisation tests, which run against fixtures and never touch production.

## 5. Test coverage

`worker/test/merchant-authz.test.js` runs the real Worker handler against a fake D1 and covers:
no key, unknown key, full key success with merchant binding, `pn_test` key rejected on the full
surface, `pn_test` key rejected on limited routes without an owner session, admin isolation in
both fail-closed states, read-only access without writes, mutation rejection under limited scope,
and sandbox hashes not being accepted through the live key table.

Fixtures use obviously fake values (`pn_live_fixture_...`, `pn_test_fixture_...`) and a fake
merchant id. No real key, merchant or customer record appears in the tests.

## Verification status, 11 December 2026

Verified against the current tree at `726864a2a5fa040f51f535069f67ade4e2a15a3f` by
inspection and by the test suite only. No key was created, revoked or rotated, no
permission or ownership was changed, and no live merchant session was used.

- `worker/test/merchant-authz.test.js` (10 cases) and
  `worker/test/merchant-limited-access.integration.test.js` exercise cross-merchant
  isolation, the rejection of merchant-supplied IDs that fall outside the authenticated
  merchant, admin endpoints refusing merchant credentials, and limited grants not
  escalating to full merchant scope.
- `worker/test/direct-upi-ownership.test.js` and
  `worker/test/merchant-mode-onboarding.integration.test.js` cover the ownership gate;
  `worker/test/merchant-onboarding-backfill.integration.test.js` covers the 0027 backfill,
  which never sets `upi_ownership_verified`.
- `worker/test/localproof.test.js` confirms observation-only behaviour: no payment is
  created or confirmed from a device observation.
- OxigenDev's permission state is unchanged; nothing in this pass touched it.
- Suite total: 363 tests passing. This is evidence about the code, not about live
  credentials.
