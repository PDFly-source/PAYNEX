# Hybrid settlement and commission policy

## Default operating mode
- Settlement model is `direct_merchant`: the acquirer/provider settles directly to each merchant's own approved account.
- PAYNEX platform commission is 0% and collection mode is disabled by default.
- PAYNEX never deducts money from the merchant's gross payment, edits the payment amount silently, or treats an internal calculation as a collected fee.

## Commission readiness
The admin-only commercial settings API supports 0%, 1% (100 basis points), or 2% (200 basis points). A rate is only a configured preference; it does not itself authorise collection.

### Provider split/application fee
Collection mode `provider_split` is accepted only when all of these are present:
1. Provider has explicitly approved PAYNEX's platform/sub-merchant arrangement and split/application-fee feature.
2. The provider name and provider approval reference are recorded by an administrator.
3. The provider integration actually supports the split instruction and returns authoritative fee/settlement evidence.
4. Legal/compliance review confirms the arrangement is suitable for the relevant merchants and jurisdictions.

The setting is fail-closed: if provider approval is absent, the API refuses provider_split mode. This configuration alone does not activate a provider integration or move funds.

### Easy fallback
If provider split is unavailable, keep payment settlement direct to the merchant and use a separate merchant subscription or invoice for PAYNEX software fees. This does not subtract a percentage from the customer's payment and must be disclosed/agreed with the merchant. The commission ledger is an accounting record, not a payment rail.

## API
- `GET /api/admin/commercial-settings`: authenticated admin read.
- `POST /api/admin/commercial-settings`: authenticated admin update. Body accepts `settlement_model`, `commission_basis_points`, `commission_collection_mode`, and provider approval fields.
- `GET /api/admin/commercial-settings/preview?amount_minor=...`: safe estimate only; does not create a fee, change checkout totals, or collect money.

All settings changes are audited. No merchant or customer-facing payment amount is changed by these endpoints.
