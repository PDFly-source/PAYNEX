import test from "node:test";
import assert from "node:assert/strict";
import { parseBankStatementCsv } from "../src/statement-csv.js";

test("parses quoted bank statement CSV and converts rupees to paise",()=>{
 const rows=parseBankStatementCsv('Date,UTR,Amount,Type,Currency\n2026-11-30,"ABC,123",125.50,Credit,INR\n2026-11-30,DEBIT-1,20.00,Debit,INR');
 assert.deepEqual(rows,[{external_reference:"ABC,123",amount_minor:12550,currency:"INR",posted_at:"2026-11-30"}]);
});

test("accepts exact integer minor units",()=>{
 const rows=parseBankStatementCsv("reference,amount_minor\nUTR-1,10001");
 assert.equal(rows[0].amount_minor,10001);
});

test("rejects malformed quoting and inconsistent columns",()=>{
 assert.throws(()=>parseBankStatementCsv('utr,amount\n"unterminated,10'),/Unclosed quoted/);
 assert.throws(()=>parseBankStatementCsv("utr,amount\nUTR-1,10,extra"),/Column count mismatch/);
});

test("rejects missing references, invalid amounts and unsafe currency",()=>{
 assert.throws(()=>parseBankStatementCsv("amount\n10"),/Missing reference/);
 assert.throws(()=>parseBankStatementCsv("utr,amount\nUTR-1,-10"),/positive decimal/);
 assert.throws(()=>parseBankStatementCsv("utr,amount,currency\nUTR-1,10,IN"),/Invalid currency/);
});

test("enforces input size and row limits",()=>{
 assert.throws(()=>parseBankStatementCsv("utr,amount\n"+"x,1\n".repeat(501)),/500-row/);
 assert.throws(()=>parseBankStatementCsv("x".repeat(256*1024+1)),/256 KB/);
});
