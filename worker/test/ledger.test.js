import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { buildMerchantCollectionJournal, isBalancedJournal } from "../src/ledger.js";
const hash = "a".repeat(64);
test("merchant collection journal is balanced and mirrors an external merchant bank receipt", () => {
  const journal = buildMerchantCollectionJournal({transactionId:"tx-1",merchantId:"merchant-1",amountMinor:12500,currency:"inr",evidenceType:"merchant_manual_bank_review",evidenceReferenceHash:hash});
  assert.equal(journal.currency,"INR");
  assert.equal(journal.source,"merchant_direct_collection");
  assert.equal(journal.entries.length,2);
  assert.equal(journal.entries[0].side,"debit");
  assert.equal(journal.entries[1].side,"credit");
  assert.equal(journal.entries[0].amountMinor,12500);
  assert.equal(journal.entries[1].amountMinor,12500);
  assert.equal(isBalancedJournal(journal.entries),true);
});
test("ledger builder rejects missing transaction, invalid amounts and untrusted evidence hash", () => {
  assert.throws(()=>buildMerchantCollectionJournal({transactionId:"",merchantId:"m",amountMinor:1,evidenceType:"x",evidenceReferenceHash:hash}));
  assert.throws(()=>buildMerchantCollectionJournal({transactionId:"t",merchantId:"m",amountMinor:0,evidenceType:"x",evidenceReferenceHash:hash}));
  assert.throws(()=>buildMerchantCollectionJournal({transactionId:"t",merchantId:"m",amountMinor:1,evidenceType:"x",evidenceReferenceHash:"typed-utr"}));
});
test("ledger balance validator rejects unbalanced and malformed entries", () => {
  assert.equal(isBalancedJournal([{side:"debit",amountMinor:100},{side:"credit",amountMinor:99}]),false);
  assert.equal(isBalancedJournal([{side:"debit",amountMinor:100}]),false);
  assert.equal(isBalancedJournal([{side:"debit",amountMinor:0},{side:"credit",amountMinor:0}]),false);
});
test("V2 ledger migration is append-only and keyed to merchant transactions", async () => {
  const sql=await readFile(new URL("../migrations/0011_v2_double_entry_ledger.sql",import.meta.url),"utf8");
  assert.match(sql,/transaction_id TEXT NOT NULL UNIQUE REFERENCES transactions\(id\)/);
  assert.match(sql,/UNIQUE\(journal_id, account_code\)/);
  assert.match(sql,/ledger_journals_no_update/);
  assert.match(sql,/ledger_entries_no_delete/);
  assert.match(sql,/ledger_accounts_no_delete/);
});
