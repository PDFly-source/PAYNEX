import test from "node:test";
import assert from "node:assert/strict";
import { validateMoney, calculateSaasFee, choosePaymentRail, canStartAnotherAttempt, matchStatementRow } from "../src/payments-core.js";

test("money validation uses integer minor units and ISO currency", () => {
  assert.deepEqual(validateMoney(1250,"inr"),{amountMinor:1250,currency:"INR"});
  assert.throws(()=>validateMoney(1.2,"INR"),/positive safe integer/);
  assert.throws(()=>validateMoney(10,"RUPEE"),/three-letter/);
});
test("SaaS fee is bounded and rounded in minor units",()=>{
  assert.equal(calculateSaasFee(10000,100),100);
  assert.equal(calculateSaasFee(10000,200),200);
  assert.equal(calculateSaasFee(100,150),2);
  assert.throws(()=>calculateSaasFee(100,201),/between 0 and 200/);
});
test("router respects priority, amount range, currency and available rails",()=>{
  const rules=[
    {id:"low",priority:1,enabled:1,min_amount_minor:0,max_amount_minor:5000,currency:"INR",allowed_rails_json:'["upi_api"]'},
    {id:"high",priority:2,enabled:1,min_amount_minor:5001,max_amount_minor:null,currency:"INR",allowed_rails_json:'["gateway","direct_upi"]'}
  ];
  assert.equal(choosePaymentRail({rules,availableRails:["upi_api","gateway"],amountMinor:4000}).rail,"upi_api");
  assert.equal(choosePaymentRail({rules,availableRails:["gateway"],amountMinor:6000}).rail,"gateway");
  assert.equal(choosePaymentRail({rules,availableRails:["gateway"],amountMinor:6000,currency:"USD"}).ruleId,null);
});
test("unknown or pending attempt blocks duplicate fallback",()=>{
  assert.equal(canStartAnotherAttempt([{status:"failed"}]),true);
  assert.equal(canStartAnotherAttempt([{status:"unknown"}]),false);
  assert.equal(canStartAnotherAttempt([{status:"pending"}]),false);
});
test("statement matching requires exact provider reference, amount and currency",()=>{
  const tx={id:"tx1",provider_reference:"bank-ref",amount_minor:1200,currency:"INR"};
  assert.equal(matchStatementRow({externalReference:"bank-ref",amountMinor:1200,currency:"INR",transactions:[tx]}).status,"matched");
  assert.equal(matchStatementRow({externalReference:"bank-ref",amountMinor:1100,currency:"INR",transactions:[tx]}).status,"amount_mismatch");
  assert.equal(matchStatementRow({externalReference:"unseen",amountMinor:1200,currency:"INR",transactions:[tx]}).status,"unmatched");
});
