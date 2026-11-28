# PAYNEX Provider Eligibility & Go-Live Gate

**Decision order:** Paytm PG → PhonePe PG → Cashfree. PAYNEX platform commission remains 0% by default. Gateway charges, GST, settlement and refund charges are separate and may apply.

This checklist is a record of questions to obtain written answers to. It is not evidence that any provider has approved PAYNEX.

## 1. Required written answers (ask each provider)

1. Can you onboard this exact business/app and its actual product/service category?
2. Do you accept a Slice Small Finance Bank **Savings Account** in the applicant's own name for commercial merchant settlement? Is a current/business account mandatory? Please cite the applicable policy in writing.
3. Which applicant, business, PAN, address, website, policy-page and KYC documents are required?
4. Is custom website/app Payment Gateway API access enabled, or is the offer limited to Payment Links/Payment Pages?
5. Is UPI available with server-to-server payment-status verification and signed/checksummed webhooks?
6. What is the exact UPI fee, card fee, netbanking fee, wallet fee, UPI credit-line/credit-card fee, international fee, GST, refund fee, chargeback fee, settlement fee and any minimum monthly charge?
7. If any mode is advertised as 0%, what is the offer start/end date, eligibility, transaction cap, exclusions and post-offer price?
8. What are normal and instant settlement timelines, reserves/holds, refund timelines and settlement report formats?
9. Are recurring payments / UPI AutoPay available for this merchant category? What are mandate and renewal charges/limits?
10. Can we receive sandbox credentials, production credentials after approval, API docs, webhook test tools and a named technical support channel?

## 2. Provider-specific enquiry messages

### Paytm PG — first choice

Subject: PAYNEX Payment Gateway eligibility, savings-account settlement and UPI pricing confirmation

Hello Paytm Payments Team,

I am evaluating Paytm Payment Gateway for PAYNEX, a software platform with its own checkout, order, subscription, merchant and admin systems. Paytm would provide the payment processing rail; PAYNEX would maintain its own application and backend.

Please confirm in writing:

- Whether this business/product category is eligible for onboarding.
- Whether a Slice Small Finance Bank savings account in the applicant's own name is accepted for commercial PG settlements, or whether a current/business account is mandatory.
- The exact KYC and website-policy requirements.
- Whether custom API checkout, UPI, server-side status verification, signed/checksummed webhooks, refunds and recurring/UPI AutoPay can be enabled.
- The complete fee schedule including UPI, cards, netbanking, GST, refunds, chargebacks, settlement and any platform fees.
- Whether 0% UPI pricing applies to this exact custom API PG plan, its validity period, exclusions and post-offer rate.
- Sandbox access and the steps to receive production credentials.

Please share the relevant official policy/pricing document and onboarding steps. No live integration will be enabled until eligibility and settlement terms are confirmed.

Regards,
PAYNEX

### PhonePe PG — backup

Subject: PAYNEX PG backup eligibility, savings-account settlement and 0% offer scope

Hello PhonePe Payment Gateway Team,

I am evaluating PhonePe PG as the backup provider for PAYNEX. PAYNEX will own the checkout and software platform while PhonePe processes the payment.

Please confirm the exact business-category eligibility; whether a Slice Small Finance Bank savings account in the applicant's own name is accepted for commercial settlement; required KYC; custom API checkout and UPI webhook/status-verification availability; UPI AutoPay eligibility; and the complete fee schedule.

Your pricing page currently advertises a 0% Standard Plan offer subject to terms. Please confirm whether that offer applies to custom API integration for this applicant, all eligible UPI modes, its validity period, exclusions, GST, and the price after the offer ends. Also confirm card/netbanking/refund/chargeback/settlement charges and sandbox access.

Please provide written confirmation and the official terms.

Regards,
PAYNEX

### Cashfree — second backup

Subject: PAYNEX PG eligibility, savings-account settlement and custom API pricing clarification

Hello Cashfree Team,

I am evaluating Cashfree PG as the second backup provider for PAYNEX. Please confirm whether this business category can be onboarded and whether a Slice Small Finance Bank savings account in the applicant's own name is accepted for commercial settlement.

Please clarify which pricing applies to custom API Payment Gateway integration: the UPI Gateway pricing or the separate Payment Pages pricing. Please confirm UPI, card and netbanking fees, GST, refunds, chargebacks, settlement charges, offer duration and any minimum fees. Also confirm custom API access, server-side status API, signed webhooks, UPI AutoPay availability, sandbox access and required KYC documents.

Please send the exact applicable pricing schedule and settlement-account policy in writing.

Regards,
PAYNEX

## 3. PAYNEX integration gate

Do not configure a provider as production-enabled until all boxes are evidenced:

- [ ] Business/product category accepted in writing.
- [ ] Savings-account settlement eligibility confirmed in writing by provider; account terms separately confirmed with Slice.
- [ ] Exact applicable pricing and GST schedule saved.
- [ ] API product and payment methods enabled.
- [ ] Sandbox credentials received and stored only as Worker secrets.
- [ ] Official checksum/signature algorithm and webhook headers documented.
- [ ] Server-side payment-status API tested.
- [ ] Amount, currency, order-reference and merchant-account matching tested.
- [ ] Duplicate, replay, invalid-signature and delayed-webhook tests pass.
- [ ] Refund request and provider-confirmed refund-status flow tested.
- [ ] Settlement/reconciliation report format and escalation contact documented.
- [ ] Production credentials approved and stored as Worker secrets.

## 4. Integration safety rules

- A browser redirect, UPI intent, screenshot, SMS or client callback never marks an order paid.
- A payment becomes succeeded only after authenticated server-to-server provider verification and exact order/amount/currency matching.
- Unknown provider states remain pending and are escalated for reconciliation.
- Never log provider secrets, OTPs, card numbers or CVV.
- Keep provider credentials in Cloudflare Worker secrets; never commit them or expose them to web/mobile clients.
- PAYNEX does not pool or settle third-party merchant funds in this design.
- A 0% PAYNEX platform commission does not mean the provider's payment processing is free.

## 5. Current implementation status

- Provider-neutral contract and fail-closed payment validation: implemented in worker/src/providers/contract.js.
- Contract regression tests: added in worker/test/providers.contract.test.js.
- Provider-specific Paytm adapter: not yet connected to live APIs.
- Provider onboarding/settlement-account approval: pending external written confirmation.
- Sandbox and production credentials: not configured.
- Live payment processing: disabled until all gates pass.
