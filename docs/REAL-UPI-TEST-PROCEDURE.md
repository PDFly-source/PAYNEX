# Real ₹1.01 UPI + LocalProof test procedure

Status: **NOT EXECUTED.** No device and no owner-named receiving UPI account were
available. This is the exact procedure to run once both exist. Nothing here is a
result.

## Preconditions
1. Owner names the receiving UPI ID and confirms it is authorized for this test.
2. Test APK installed on the Android 16 device, package `com.paynex.owner`.
3. LocalProof notification access granted, battery optimisation exemption granted.
4. Merchant connected in the app with a merchant API key for that receiving account.
5. Personal collection lane enabled for the merchant, caps above ₹1.01.

## Steps and expected evidence
1. Create a ₹1.01 request in Collect. Record the order reference and payable amount.
2. Render the dynamic QR / UPI intent. Record the `upi://pay?...` payload.
3. Open the UPI app from the intent. **The intent opening is not a payment.**
4. Pay ₹1.01 to the named UPI ID from an owner-authorized payer account.
5. LocalProof captures the credit notification. Record the observation id and the
   `event_uuid`.
6. Confirm matching: order moves `pending` -> `observed_paid`. Record the order row
   and the matching decision.
7. Enter or reconcile the UTR. Record what was stored and where.
8. Re-post the same notification to test duplicate handling. Expected: one stored
   observation, no second state change.
9. Verify states in order: `pending`, then `observed_paid`. `confirmed` only after the
   owner attests the credit in their own bank/UPI app. `bank_verified` must stay
   `false` in every response.
10. Verify ledger and transaction history show the entry once, with no duplicate.

## Stop conditions
- Any state reaching `confirmed` without an owner attestation: FAIL, stop.
- `bank_verified: true` anywhere: FAIL, stop.
- Two observations or two ledger entries for one payment: FAIL, stop.

## What this test cannot prove
LocalProof is an observation source, not a bank feed. A PASS here proves the pipeline
end to end for one payment; it does not make the lane bank-verified or compliant for
sustained commercial collection.
