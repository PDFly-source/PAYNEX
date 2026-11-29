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

 
## Phase 2 — separate merchant billing
- Commission accrues only after an authoritative provider path marks a transaction `verified`, and only when the admin selects `separate_invoice` with a 1% or 2% rate.
- Accrual is idempotent per transaction. The merchant's gross settlement is unchanged.
- Admins can generate period invoices from pending commission entries, list invoices, and record an external payment reference after independently checking the bank statement.
- Invoice payment marking is a manual admin attestation, not automatic UPI/bank verification. The UI and API state this explicitly.
- A double-entry journal records commission receivable against fee revenue, and invoice payment against cash clearing and receivable. Entries must balance; the journal uses a SHA-256 previous-hash chain with a unique previous-hash constraint to prevent forks.
- The staging workflow applies migrations 0013 and 0014 before deploying the staging Worker. Production is not targeted.
- Provider split, UPI AutoPay, automatic bank reconciliation and customer convenience fees remain disabled pending provider approval and Phase 3 integration.

- Monthly invoices are generated automatically on the first day of each month (02:00 UTC) for the previous month. Period uniqueness prevents duplicate invoices; generation is batched atomically per merchant/currency.
- Admins can run a read-only integrity check over the SHA-256 journal chain; database triggers reject update/delete attempts against journal entries and lines.
- Merchants can view their own invoice history through the authenticated merchant API and workspace. The endpoint is merchant-scoped and does not expose other merchants' invoices.
- A provider-confirmed full refund waives pending commission and credits an open invoice line before reversing receivable/revenue in the journal. If the invoice was already paid, the system creates an audit review event requiring a manual credit note rather than silently issuing a refund.
- Refund credits are represented in a separate idempotent invoice-item credit table, avoiding schema rewrites and preventing the same line from being credited twice.
- Invoice payment marking, collection-state changes, audit record and double-entry journal append are committed in one D1 batch so a failed accounting append cannot leave an invoice marked paid without its matching journal entry.
