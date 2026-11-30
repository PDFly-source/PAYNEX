const MAX_CSV_BYTES = 256 * 1024;
const MAX_ROWS = 500;

function splitCsvRecords(source) {
  const records=[]; let row=[], field="", quoted=false;
  for(let i=0;i<source.length;i++) {
    const ch=source[i];
    if(quoted) {
      if(ch==='"' && source[i+1]==='"'){field+='"';i++;}
      else if(ch==='"') quoted=false;
      else field+=ch;
    } else if(ch==='"') {
      if(field.length) throw new Error("Unexpected quote inside an unquoted field");
      quoted=true;
    } else if(ch===",") { row.push(field);field=""; }
    else if(ch==="\n" || ch==="\r") {
      if(ch==="\r" && source[i+1]==="\n") i++;
      row.push(field);field="";
      if(row.some(value=>value.trim()!=="")) records.push(row);
      row=[];
    } else field+=ch;
  }
  if(quoted) throw new Error("Unclosed quoted CSV field");
  row.push(field);
  if(row.some(value=>value.trim()!=="")) records.push(row);
  return records;
}
function headerKey(value) { return String(value||"").replace(/^\uFEFF/,"").trim().toLowerCase().replace(/[\s-]+/g,"_"); }
function amountToMinor(value, isMinor) {
  const raw=String(value??"").trim().replace(/,/g,"");
  if(isMinor) {
    if(!/^\d+$/.test(raw)) throw new Error("amount_minor must be a positive integer");
    const amount=Number(raw);
    if(!Number.isSafeInteger(amount)||amount<1) throw new Error("amount_minor is outside the supported range");
    return amount;
  }
  if(!/^\d+(?:\.\d{1,2})?$/.test(raw)) throw new Error("amount must be a positive decimal with at most two places");
  const [whole,fraction=""]=raw.split(".");
  const amount=Number(whole)*100+Number((fraction+"00").slice(0,2));
  if(!Number.isSafeInteger(amount)||amount<1) throw new Error("amount is outside the supported range");
  return amount;
}

export function parseBankStatementCsv(input) {
  if(typeof input!=="string" || !input.trim()) throw new Error("CSV is empty");
  if(new TextEncoder().encode(input).byteLength>MAX_CSV_BYTES) throw new Error("CSV exceeds the 256 KB import limit");
  const records=splitCsvRecords(input.replace(/^\uFEFF/,""));
  if(records.length<2) throw new Error("CSV must include a header and at least one transaction row");
  if(records.length-1>MAX_ROWS) throw new Error("CSV exceeds the 500-row import limit");
  const headers=records[0].map(headerKey);
  const indexOf=(...names)=>headers.findIndex(header=>names.includes(header));
  const refIndex=indexOf("external_reference","bank_reference","transaction_reference","utr","rrn","reference","transaction_id");
  const minorIndex=indexOf("amount_minor");
  const amountIndex=indexOf("amount","credit_amount","transaction_amount");
  const currencyIndex=indexOf("currency");
  const dateIndex=indexOf("posted_at","transaction_date","date","value_date");
  const directionIndex=indexOf("type","direction","transaction_type","dr_cr","credit_debit");
  if(refIndex<0) throw new Error("Missing reference column (UTR, RRN or reference)");
  if(minorIndex<0 && amountIndex<0) throw new Error("Missing amount or amount_minor column");
  const output=[];
  for(let rowIndex=1;rowIndex<records.length;rowIndex++) {
    const record=records[rowIndex];
    if(record.length!==headers.length) throw new Error("Column count mismatch on CSV row "+(rowIndex+1));
    const direction=directionIndex>=0?String(record[directionIndex]||"").trim().toLowerCase():"";
    if(["debit","dr","withdrawal","outgoing"].includes(direction)) continue;
    const reference=String(record[refIndex]||"").trim();
    if(!reference) throw new Error("Missing transaction reference on CSV row "+(rowIndex+1));
    const currency=currencyIndex>=0?String(record[currencyIndex]||"INR").trim().toUpperCase():"INR";
    if(!/^[A-Z]{3}$/.test(currency)) throw new Error("Invalid currency on CSV row "+(rowIndex+1));
    output.push({external_reference:reference,amount_minor:amountToMinor(record[minorIndex>=0?minorIndex:amountIndex],minorIndex>=0),currency,posted_at:dateIndex>=0?String(record[dateIndex]||"").trim().slice(0,40):""});
  }
  if(!output.length) throw new Error("CSV contains no credit transaction rows");
  if(output.length>MAX_ROWS) throw new Error("CSV exceeds the 500-row import limit");
  return output;
}
