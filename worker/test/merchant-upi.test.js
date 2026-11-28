import test from "node:test";
import assert from "node:assert/strict";
import { validateMerchantUpiId } from "../src/merchant-upi.js";

test("accepts a normal merchant VPA and trims whitespace", () => {
  assert.equal(validateMerchantUpiId(" merchant@bank "), "merchant@bank");
});
test("rejects missing and malformed VPAs", () => {
  for (const value of ["", null, "merchant", "name@@bank", "a b@bank", "@bank"]) {
    assert.throws(() => validateMerchantUpiId(value), /valid UPI ID/);
  }
});
