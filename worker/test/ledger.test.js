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
  const sql=await readFile(new URL("../migrations/0020_v2_double_entry_ledger.sql",import.meta.url),"utf8");
  assert.match(sql,/transaction_id TEXT NOT NULL UNIQUE REFERENCES transactions\(id\)/);
  assert.match(sql,/UNIQUE\(journal_id, account_code\)/);
  assert.match(sql,/ledger_journals_no_update/);
  assert.match(sql,/ledger_entries_no_delete/);
  assert.match(sql,/ledger_accounts_no_delete/);
});

test("verified payment paths post an evidence-linked ledger journal", async () => {
  const source=await readFile(new URL("../src/index.js",import.meta.url),"utf8");
  assert.match(source,/postMerchantCollectionLedger\(env,transactionId,"authorised_upi_partner_webhook",evidenceHash\)/);
  assert.match(source,/postMerchantCollectionLedger\(env, tx\.id, "paytm_v3_order_status", evidenceHash\)/);
  assert.match(source,/runLedgerRepair\(env\)/);
});
test("ledger read APIs are authenticated and merchant-scoped", async () => {
  const source=await readFile(new URL("../src/index.js",import.meta.url),"utf8");
  assert.match(source,/url\.pathname === "\/api\/v1\/ledger\/journals"/);
  assert.match(source,/WHERE merchant_id=\? ORDER BY posted_at DESC LIMIT 100/);
  assert.match(source,/WHERE id=\? AND merchant_id=\?/);
  assert.match(source,/Merchant accounting mirror only/);
});

test("merchant attestations never post bank-verified ledger entries", async () => {
  const source=await readFile(new URL("../src/index.js",import.meta.url),"utf8");
  const start=source.indexOf("const directReviewRoute=");
  const end=source.indexOf('if (request.method === "GET" && url.pathname === "/api/v1/ledger/journals")',start);
  const route=source.slice(start,end);
  assert.match(route,/merchant_payment_confirmations/);
  assert.match(route,/status:"merchant_confirmed"/);
  assert.match(route,/bank_verified:false/);
  assert.doesNotMatch(route,/postMerchantCollectionLedger|payment\.succeeded|fulfillVerifiedTransaction/);
  assert.doesNotMatch(route,/UPDATE orders SET status='paid'/);
});

test("merchant dashboard exposes ledger journals and entry detail view", async () => {
  const dashboard=await readFile(new URL("../../dashboard/index.html",import.meta.url),"utf8");
  assert.match(dashboard,/id="powerRefreshLedger"/);
  assert.match(dashboard,/id="powerLedger"/);
  assert.match(dashboard,/api\("\/api\/v1\/ledger\/journals"\)/);
  assert.ok(dashboard.includes('api("/api/v1/ledger/journals/"+encodeURIComponent'));
});
