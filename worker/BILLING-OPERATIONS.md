# PAYNEX billing operations (staging-first)

## Commercial defaults
- Direct merchant settlement is the default settlement model.
- Commission is disabled at 0 basis points by default.
- Do not enable provider split unless the payment provider has approved it in writing and the approval reference is recorded in Admin.
- The billing ledger represents a PAYNEX software/service fee receivable. It is not a stored-value wallet and does not hold customer funds.

## Commission lifecycle
1. A transaction must reach the authoritative `verified` state through the configured provider verification path.
2. Commission accrues only when the commercial setting is `separate_invoice` and the rate is 1% or 2%.
3. Accrual is idempotent per transaction. Merchant gross settlement and customer checkout amount must remain unchanged.
4. Refunds waive pending commission or credit an open invoice line. A refund after an invoice is paid is flagged for a manual credit-note review.

## Invoice lifecycle
- Admin can generate invoices for a date range; a monthly cron generates the prior month's invoices at 02:00 UTC on day 1.
- A unique merchant + period + currency key prevents duplicate invoices.
- Merchants can read only their own invoices from the authenticated invoice-history endpoint.
- Admin's "Record payment received" action is a manual attestation. The operator must first independently confirm the bank/UPI credit in the PAYNEX receiving account and record the external reference. It is not automatic bank verification.
- External payment references are unique across invoices. Never mark an invoice paid based only on a screenshot or customer claim.

## Journal controls
- Commission accrual and invoice payment create balanced double-entry journal entries.
- Journal entry payloads are SHA-256 chained. Database triggers reject updates/deletes to journal entries and lines.
- Use Admin > Billing & invoices > Verify journal integrity after a billing batch or reconciliation.
- A paid-invoice refund is not automatically netted from a future invoice; create and approve a separate credit note through the documented accounting process.

## Release controls
- CI tests and staging deployment are required before merging.
- Apply migrations only to the isolated staging database during validation.
- Do not deploy to production or enable provider split, customer convenience fees, UPI AutoPay, or automatic bank reconciliation without separate approval, provider integration evidence, and compliance review.
