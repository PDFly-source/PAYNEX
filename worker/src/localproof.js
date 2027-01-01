// LocalProof server contract: signed device observations are reconciliation hints only.
import { matchPendingObservations } from "./personal-lane.js";
import { ingestEvidence } from "./owner-master.js";
const MAX_EVENT_BYTES = 8192;
const CLOCK_SKEW_MS = 300000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const B64URL_RE = /^[A-Za-z0-9_-]+$/;
const PACKAGE_RE = /^[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+){1,10}$/;
const sha256 = async value => {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2,"0")).join("");
};
const decode64 = value => {
  if (typeof value !== "string" || !B64URL_RE.test(value)) throw new Error("Invalid base64url");
  const raw = atob(value.replace(/-/g,"+").replace(/_/g,"/")+"=".repeat((4-value.length%4)%4));
  return Uint8Array.from(raw,c=>c.charCodeAt(0));
};
const text = (v,n) => String(v ?? "").trim().slice(0,n);
async function parseRequest(request) {
  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > MAX_EVENT_BYTES) throw new Error("Request exceeds 8 KB");
  let body; try { body=JSON.parse(raw); } catch { throw new Error("Invalid JSON"); }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("JSON object required");
  return {raw,body};
}
function publicJwk(jwk) {
  if (!jwk || jwk.kty!=="EC" || jwk.crv!=="P-256" || typeof jwk.x!=="string" || typeof jwk.y!=="string" || jwk.d || jwk.x.length!==43 || jwk.y.length!==43) throw new Error("Public P-256 JWK required");
  decode64(jwk.x); decode64(jwk.y);
  return {kty:"EC",crv:"P-256",x:jwk.x,y:jwk.y,ext:true};
}
async function verify(jwk,message,signature) {
  const key=await crypto.subtle.importKey("jwk",jwk,{name:"ECDSA",namedCurve:"P-256"},false,["verify"]);
  return crypto.subtle.verify({name:"ECDSA",hash:"SHA-256"},key,decode64(signature),new TextEncoder().encode(message));
}
export async function handleLocalProofRequest(request,env,origin,authenticate,json) {
  const url=new URL(request.url), path=url.pathname;
  const devices=path==="/api/v1/localproof/devices", events=path==="/api/v1/localproof/events";
  const revoke=path.match(/^\/api\/v1\/localproof\/devices\/([0-9a-f-]{36})$/i);
  if (!devices && !events && !revoke) return null;
  const respond=(data,status)=>json(data,status,origin);
  if (request.method==="POST" && events) {
    let raw,body; try {({raw,body}=await parseRequest(request));} catch(e){return respond({error:e.message},400);}
    const id=text(request.headers.get("x-localproof-device"),64), ts=Number(request.headers.get("x-localproof-timestamp"));
    const nonce=text(request.headers.get("x-localproof-nonce"),128), sig=text(request.headers.get("x-localproof-signature"),256);
    if(!UUID_RE.test(id)||!Number.isSafeInteger(ts)||Math.abs(Date.now()-ts)>CLOCK_SKEW_MS||nonce.length<16||!B64URL_RE.test(nonce)||!sig) return respond({error:"Invalid device authentication"},401);
    const device=await env.DB.prepare("SELECT id,merchant_id,public_key_jwk,status FROM localproof_devices WHERE id=?").bind(id).first();
    if(!device||device.status!=="active") return respond({error:"Device is not active"},401);
    let valid=false; try{valid=await verify(JSON.parse(device.public_key_jwk),ts+"."+nonce+"."+raw,sig);}catch{}
    if(!valid) return respond({error:"Invalid device signature"},401);
    const allowed=["event_uuid","source_package","parser_version","amount_minor","currency","observed_at","utr","direction"];
    if(Object.keys(body).some(k=>!allowed.includes(k))) return respond({error:"Only minimised parsed fields are accepted; notification text is prohibited"},400);
    const event=text(body.event_uuid,64), pkg=text(body.source_package,180), parser=text(body.parser_version,40), observed=text(body.observed_at,40);
    const amount=body.amount_minor==null?null:Number(body.amount_minor), currency=text(body.currency||"INR",3).toUpperCase(), direction=text(body.direction||"unknown",12);
    const utr=text(body.utr,80).replace(/\s+/g,"").toUpperCase();
    const observedMs=Date.parse(observed);
    if(!UUID_RE.test(event)||!PACKAGE_RE.test(pkg)||!/^[A-Za-z0-9._-]{1,32}$/.test(parser)||!Number.isFinite(observedMs)||observedMs>Date.now()+5*60*1000||observedMs<Date.now()-7*24*60*60*1000||(amount!==null&&(!Number.isSafeInteger(amount)||amount<1||amount>10000000000))||currency!=="INR"||!["credit","debit","unknown"].includes(direction)||(utr&&!/^[A-Z0-9]{6,80}$/.test(utr))) return respond({error:"Invalid observation fields"},400);
    const now=Math.floor(Date.now()/1000), nonceHash=await sha256(nonce), payloadHash=await sha256(raw), utrHash=utr?await sha256(utr):null;
    try {
      const batchResult = await env.DB.batch([
        env.DB.prepare("DELETE FROM localproof_nonces WHERE expires_at < ?").bind(now),
        env.DB.prepare("INSERT INTO localproof_nonces (device_id,nonce_hash,expires_at,used_at) VALUES (?,?,?,datetime('now'))").bind(id,nonceHash,now+600),
        env.DB.prepare("INSERT INTO localproof_observations (id,merchant_id,device_id,event_uuid,source,source_package,parser_version,amount_minor,currency,observed_at,utr_hash,canonical_payload_hash,direction,match_state) SELECT ?,merchant_id,id,?,'android_notification_observation',?,?,?,?,?,?,?,?, 'unmatched' FROM localproof_devices WHERE id=? AND status='active'").bind(crypto.randomUUID(),event,pkg,parser,amount,currency,observed,utrHash,payloadHash,direction,id),
        env.DB.prepare("UPDATE localproof_devices SET last_seen_at=datetime('now') WHERE id=? AND status='active'").bind(id),
        env.DB.prepare("INSERT INTO localproof_audit_events (id,merchant_id,device_id,action,resource_id,metadata_json) SELECT ?,merchant_id,device_id,'observation_received',?,? FROM localproof_observations WHERE device_id=? AND event_uuid=?").bind(crypto.randomUUID(),event,JSON.stringify({amount_present:amount!==null,reference_present:Boolean(utrHash),source_package:pkg}),id,event)
      ]);
      if (Number(batchResult?.[2]?.meta?.changes || 0) === 0) return respond({error:"Device was revoked before the observation could be stored"},401);
    } catch {
      const duplicate=await env.DB.prepare("SELECT id FROM localproof_observations WHERE device_id=? AND event_uuid=?").bind(id,event).first();
      return respond({error:duplicate?"Duplicate observation event":"Replay, duplicate nonce or storage conflict",duplicate:Boolean(duplicate)},409);
    }
    // A credit observation may satisfy a pending personal collection order. This only
    // produces observed_paid; owner attestation is still required to confirm.
    try { await matchPendingObservations(env, device.merchant_id); } catch { /* matching is best-effort */ }
    // Master: trusted-package notification may auto-confirm a pending
    // unexpired exact-amount order (owner correction; bank_verified
    // stays false). Mismatch/duplicate/ambiguous -> observed review.
    let masterOutcome = null;
    try {
      const result = await ingestEvidence(env, device.merchant_id, {
        source: "localproof_notification", source_package: pkg, device_id: id,
        amount_minor: amount, direction, utr_hash: utrHash,
        utr_masked: utr ? "*".repeat(Math.max(0, utr.length - 4)) + utr.slice(-4) : null,
        observed_at: observed
      });
      masterOutcome = result?.outcome || null;
    } catch { /* master ingest is best-effort; observation is stored */ }
    const autoConfirmed = masterOutcome === "auto_confirmed";
    return respond({accepted:true,observation_id:event,state:autoConfirmed?"AUTO_CONFIRMED_NOTIFICATION_MATCHED":"OBSERVED_UNVERIFIED",master_outcome:masterOutcome,confirmation_label:autoConfirmed?"Auto-confirmed Notification matched":null,bank_verified:false,payment_marked_paid:autoConfirmed,fulfilment_triggered:autoConfirmed},202);
  }
  const merchantId=await authenticate(request,env);
  if(!merchantId) return respond({error:"Unauthorised"},401);
  if(request.method==="POST"&&devices){
    let body;try{body=await request.json();}catch{return respond({error:"Invalid JSON"},400);}
    let jwk;try{jwk=publicJwk(body.public_key_jwk);}catch(e){return respond({error:e.message},400);}
    const label=text(body.label||"Android device",80), thumb=await sha256(JSON.stringify({crv:jwk.crv,kty:jwk.kty,x:jwk.x,y:jwk.y}));
    const existing=await env.DB.prepare("SELECT id,merchant_id,status FROM localproof_devices WHERE key_thumbprint=?").bind(thumb).first();
    if(existing){
      if(existing.merchant_id!==merchantId) return respond({error:"This device key is already bound to another merchant; it cannot be transferred"},409);
      if(existing.status==="revoked"){
        const results=await env.DB.batch([
          env.DB.prepare("UPDATE localproof_devices SET label=?,status='active',enrolled_at=datetime('now'),last_seen_at=NULL,revoked_at=NULL WHERE id=? AND merchant_id=? AND status='revoked'").bind(label,existing.id,merchantId),
          env.DB.prepare("INSERT INTO localproof_audit_events (id,merchant_id,device_id,action,resource_id,metadata_json) SELECT ?,?,?, 'device_enrolled',?,? WHERE EXISTS (SELECT 1 FROM localproof_devices WHERE id=? AND merchant_id=? AND status='active')").bind(crypto.randomUUID(),merchantId,existing.id,existing.id,JSON.stringify({label,algorithm:"ECDSA_P256_SHA256",reactivated:true}),existing.id,merchantId)
        ]);
        if(Number(results?.[0]?.meta?.changes||0)!==1) return respond({error:"Device could not be reactivated; refresh and retry"},409);
      }else if(existing.status!=="active"){
        return respond({error:"This device is pending review"},409);
      }
      return respond({device_id:existing.id,status:"active",reactivated:existing.status==="revoked",algorithm:"ECDSA_P256_SHA256",signing_message:"timestamp.nonce.raw_request_body",notification_content_uploaded:false},200);
    }
    const id=crypto.randomUUID();
    try{await env.DB.batch([
      env.DB.prepare("INSERT INTO localproof_devices (id,merchant_id,label,public_key_jwk,key_thumbprint,status,enrolled_at) VALUES (?,?,?,?,?,'active',datetime('now'))").bind(id,merchantId,label,JSON.stringify(jwk),thumb),
      env.DB.prepare("INSERT INTO localproof_audit_events (id,merchant_id,device_id,action,resource_id,metadata_json) VALUES (?,?,?,'device_enrolled',?,?)").bind(crypto.randomUUID(),merchantId,id,id,JSON.stringify({label,algorithm:"ECDSA_P256_SHA256"}))
    ]);}catch{return respond({error:"Device key already enrolled or could not be stored"},409);}
    return respond({device_id:id,status:"active",algorithm:"ECDSA_P256_SHA256",signing_message:"timestamp.nonce.raw_request_body",notification_content_uploaded:false},201);
  }
  if(request.method==="GET"&&devices){
    const rows=await env.DB.prepare("SELECT id,label,status,enrolled_at,last_seen_at,revoked_at,created_at FROM localproof_devices WHERE merchant_id=? ORDER BY created_at DESC LIMIT 50").bind(merchantId).all();
    return respond({devices:rows.results||[]},200);
  }
  if(request.method==="DELETE"&&revoke){
    const id=revoke[1];
    const result=await env.DB.prepare("UPDATE localproof_devices SET status='revoked',revoked_at=datetime('now') WHERE id=? AND merchant_id=? AND status='active'").bind(id,merchantId).run();
    if(Number(result.meta?.changes||0)) await env.DB.prepare("INSERT INTO localproof_audit_events (id,merchant_id,device_id,action,resource_id,metadata_json) VALUES (?,?,?,'device_revoked',?,'{}')").bind(crypto.randomUUID(),merchantId,id,id).run();
    return respond({revoked:Number(result.meta?.changes||0)>0,device_id:id},Number(result.meta?.changes||0)>0?200:404);
  }
  if(request.method==="GET"&&events){
    const limit=Math.min(100,Math.max(1,Number(url.searchParams.get("limit")||50)));
    const rows=await env.DB.prepare("SELECT id,event_uuid,device_id,source_package,parser_version,amount_minor,currency,direction,observed_at,utr_hash,match_state,received_at FROM localproof_observations WHERE merchant_id=? ORDER BY received_at DESC LIMIT ?").bind(merchantId,limit).all();
    return respond({observations:rows.results||[],verification_authority:"reconciliation_assistance_only"},200);
  }
  return respond({error:"Method not allowed"},405);
}
