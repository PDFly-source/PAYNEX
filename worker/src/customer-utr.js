const cleanUtr = value => String(value || "").replace(/[^a-zA-Z0-9]/g,"").toUpperCase();

export async function handleCustomerUtrRequest(request, env, origin, authenticate, json, makeId, sha256) {
  const url=new URL(request.url), path=url.pathname;
  const publicMatch=path.match(/^\/api\/pay\/utr\/([0-9a-f-]{36})$/i);
  const reviewMatch=path.match(/^\/api\/v1\/utr-submissions\/([0-9a-f-]{36})\/confirm$/i);
  const isList=path==="/api/v1/utr-submissions";
  if(!publicMatch&&!reviewMatch&&!isList)return null;
  const respond=(data,status=200)=>json(data,status,origin);

  if(request.method==="POST"&&publicMatch){
    const transactionId=publicMatch[1], body=await request.json().catch(()=>({}));
    const utr=cleanUtr(body.utr);
    const note=String(body.note||"").trim().slice(0,200);
    if(utr.length<6||utr.length>80)return respond({error:"Enter a valid UTR / UPI reference (6–80 letters or digits)."},400);
    const tx=await env.DB.prepare("SELECT id,merchant_id,amount_minor,currency,status,method FROM transactions WHERE id=?").bind(transactionId).first();
    if(!tx)return respond({error:"Payment request not found."},404);
    if(tx.status!=="pending"||tx.method!=="upi_intent")return respond({error:"Only pending direct-UPI payments can accept a customer UTR."},409);
    const id=makeId();
    try{
      await env.DB.batch([
        env.DB.prepare("INSERT INTO customer_utr_submissions (id,merchant_id,transaction_id,utr,utr_normalized,amount_minor,currency,customer_note) VALUES (?,?,?,?,?,?,?,?)").bind(id,tx.merchant_id,transactionId,String(body.utr||"").trim().slice(0,100),utr,tx.amount_minor,tx.currency,note),
        env.DB.prepare("UPDATE transactions SET payer_reference=?,updated_at=datetime('now') WHERE id=? AND merchant_id=? AND status='pending'").bind(utr,transactionId,tx.merchant_id),
        env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,actor,action,resource_type,resource_id,metadata_json) VALUES (?,?, 'customer','customer.utr_submitted','transaction',?,?)").bind(makeId(),tx.merchant_id,transactionId,JSON.stringify({utr_hash:await sha256(utr),amount_minor:tx.amount_minor,currency:tx.currency}))
      ]);
    }catch{return respond({error:"This UTR may already have been submitted or this payment already has a UTR. Contact the merchant if you made a mistake."},409);}
    return respond({submission_id:id,transaction_id:transactionId,status:"pending_review",payment_status:"pending",verified:false,fulfillment_triggered:false,note:"UTR received. It is not proof of payment. The merchant must match it to their bank statement and confirm the credit."},202);
  }

  const merchantId=await authenticate(request,env);
  if(!merchantId)return respond({error:"Unauthorised"},401);
  if(request.method==="GET"&&isList){
    const rows=await env.DB.prepare("SELECT s.id,s.transaction_id,s.utr,s.amount_minor,s.currency,s.status,s.customer_note,s.submitted_at,s.reviewed_at,t.payment_link_id,t.status AS payment_status FROM customer_utr_submissions s JOIN transactions t ON t.id=s.transaction_id WHERE s.merchant_id=? ORDER BY s.submitted_at DESC LIMIT 100").bind(merchantId).all();
    return respond({submissions:rows.results||[],note:"Customer UTR submissions remain pending until matched against the merchant's original bank statement and explicitly confirmed."});
  }
  if(request.method==="POST"&&reviewMatch){
    const submissionId=reviewMatch[1],body=await request.json().catch(()=>({}));
    if(body.owner_confirmed_bank_credit!==true)return respond({error:"Explicitly confirm that the exact credit is visible in your own bank/UPI statement."},400);
    const evidence=String(body.bank_statement_note||"").trim().slice(0,500);
    if(evidence.length<12)return respond({error:"Add a short bank statement evidence note (date, amount and bank entry context). Do not include full account numbers."},400);
    const row=await env.DB.prepare("SELECT s.id,s.transaction_id,s.utr_normalized,s.amount_minor,s.currency,s.status,t.status AS tx_status,t.payer_reference FROM customer_utr_submissions s JOIN transactions t ON t.id=s.transaction_id WHERE s.id=? AND s.merchant_id=?").bind(submissionId,merchantId).first();
    if(!row)return respond({error:"UTR submission not found."},404);
    if(row.status==="confirmed"||row.tx_status!=="pending")return respond({error:"Submission is already reviewed or transaction is no longer pending."},409);
    const match=await env.DB.prepare("SELECT ri.id,ri.amount_minor,ri.currency,ri.external_reference,ri.item_status,rb.status AS batch_status FROM reconciliation_items ri JOIN reconciliation_batches rb ON rb.id=ri.batch_id AND rb.merchant_id=ri.merchant_id WHERE ri.merchant_id=? AND ri.transaction_id=? AND ri.item_status='matched' AND upper(replace(replace(ri.external_reference,' ',''),'-',''))=upper(?) AND ri.amount_minor=? AND ri.currency=? ORDER BY ri.created_at DESC LIMIT 1").bind(merchantId,row.transaction_id,row.utr_normalized,row.amount_minor,row.currency).first();
    if(!match)return respond({error:"No exact matching bank-statement row found yet. Import the original bank statement CSV and resolve the reference, exact amount, currency and date first."},409);
    const evidenceHash=await sha256(JSON.stringify({transaction_id:row.transaction_id,utr:row.utr_normalized,amount_minor:row.amount_minor,currency:row.currency,statement_item_id:match.id,owner_note:evidence,confirmed_at:new Date().toISOString()}));
    try{
      const results=await env.DB.batch([
        env.DB.prepare("UPDATE transactions SET status='verified',verification_source='merchant_bank_statement_manual',verified_at=datetime('now'),provider_reference=?,updated_at=datetime('now') WHERE id=? AND merchant_id=? AND status='pending' AND payer_reference=?").bind(row.utr_normalized,row.transaction_id,merchantId,row.utr_normalized),
        env.DB.prepare("UPDATE customer_utr_submissions SET status='confirmed',owner_evidence_note=?,reviewed_at=datetime('now'),reviewed_by='merchant_owner' WHERE id=? AND merchant_id=? AND status IN ('pending_review','matched_statement') AND EXISTS (SELECT 1 FROM transactions WHERE id=? AND merchant_id=? AND status='verified')").bind(evidence,submissionId,merchantId,row.transaction_id,merchantId),
        env.DB.prepare("INSERT INTO verification_attempts (id,transaction_id,provider,attempt_type,outcome,provider_reference,evidence_hash,reason_code) SELECT ?,?,'merchant_statement','manual_review','verified',?,?,? WHERE EXISTS (SELECT 1 FROM transactions WHERE id=? AND merchant_id=? AND status='verified')").bind(makeId(),row.transaction_id,row.utr_normalized,evidenceHash,"merchant_confirmed_original_statement_credit",row.transaction_id,merchantId),
        env.DB.prepare("INSERT INTO audit_logs (id,merchant_id,actor,action,resource_type,resource_id,metadata_json) SELECT ?,?,'merchant','customer.utr_confirmed','transaction',?,? WHERE EXISTS (SELECT 1 FROM customer_utr_submissions WHERE id=? AND merchant_id=? AND status='confirmed')").bind(makeId(),merchantId,row.transaction_id,JSON.stringify({submission_id:submissionId,statement_item_id:match.id,evidence_hash:evidenceHash,verification_source:"merchant_bank_statement_manual"}),submissionId,merchantId)
      ]);
      if(!results?.[0]?.meta?.changes||!results?.[1]?.meta?.changes)return respond({error:"Concurrent review conflict. Refresh the transaction and try again."},409);
    }catch{return respond({error:"Could not confirm this UTR. Check for duplicate references and retry."},409);}
    return respond({submission_id:submissionId,transaction_id:row.transaction_id,status:"confirmed",payment_status:"verified",verification_source:"merchant_bank_statement_manual",provider_bank_verified:false,note:"Marked verified based on the merchant's explicit confirmation against an imported matching statement row. This is merchant-attested, not an automated bank API verification."},200);
  }
  return respond({error:"Method not allowed"},405);
}
