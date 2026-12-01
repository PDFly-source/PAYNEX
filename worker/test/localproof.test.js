import test from "node:test";
import assert from "node:assert/strict";
import { handleLocalProofRequest } from "../src/localproof.js";

const json = (body,status=200) => new Response(JSON.stringify(body),{status});

test("LocalProof handler ignores unrelated routes", async () => {
  const request = new Request("https://paynex.example/api/v1/orders");
  const result = await handleLocalProofRequest(request, {}, "*", async()=>null, json);
  assert.equal(result,null);
});

test("LocalProof rejects oversized event payload before database access", async () => {
  const request = new Request("https://paynex.example/api/v1/localproof/events",{
    method:"POST",
    headers:{"content-type":"application/json"},
    body:JSON.stringify({payload:"x".repeat(9000)})
  });
  const result = await handleLocalProofRequest(request, {}, "*", async()=>null, json);
  assert.equal(result.status,400);
  assert.match((await result.json()).error,/8 KB/);
});

test("LocalProof rejects malformed JSON without accessing merchant credentials", async () => {
  const request = new Request("https://paynex.example/api/v1/localproof/events",{
    method:"POST",headers:{"content-type":"application/json"},body:"{not-json"
  });
  const result = await handleLocalProofRequest(request, {}, "*", async()=>null, json);
  assert.equal(result.status,400);
  assert.match((await result.json()).error,/JSON/);
});

test("LocalProof merchant routes require an authenticated active merchant", async () => {
  const request = new Request("https://paynex.example/api/v1/localproof/devices");
  let authCalls=0;
  const result = await handleLocalProofRequest(request, {}, "*", async()=>{authCalls++;return null;}, json);
  assert.equal(authCalls,1);
  assert.equal(result.status,401);
});

test("valid signed LocalProof event is observation-only and cannot change payment state", async () => {
  const pair = await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},true,["sign","verify"]);
  const jwk = await crypto.subtle.exportKey("jwk",pair.publicKey);
  const deviceId = "123e4567-e89b-42d3-a456-426614174000";
  const body = JSON.stringify({
    event_uuid:"123e4567-e89b-42d3-a456-426614174001",
    source_package:"com.example.upi",
    parser_version:"android-0.1.0",
    amount_minor:12345,
    currency:"INR",
    direction:"credit",
    observed_at:new Date().toISOString(),
    utr:"ABCD12345678"
  });
  const timestamp=String(Date.now()), nonce="0123456789abcdef0123456789abcdef";
  const message=timestamp+"."+nonce+"."+body;
  const signature=await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},pair.privateKey,new TextEncoder().encode(message));
  const b64url=Buffer.from(signature).toString("base64url");
  const statements=[];
  const db={
    prepare(sql){return {sql,args:[],bind(...args){this.args=args;return this;},async first(){return sql.includes("FROM localproof_devices")?{id:deviceId,merchant_id:"merchant-A",public_key_jwk:JSON.stringify(jwk),status:"active"}:null;}};},
    async batch(items){statements.push(...items);return [{meta:{changes:0}},{meta:{changes:1}},{meta:{changes:1}},{meta:{changes:1}},{meta:{changes:1}}];}
  };
  const request=new Request("https://paynex.example/api/v1/localproof/events",{
    method:"POST",
    headers:{
      "content-type":"application/json",
      "x-localproof-device":deviceId,
      "x-localproof-timestamp":timestamp,
      "x-localproof-nonce":nonce,
      "x-localproof-signature":b64url
    },
    body
  });
  const result=await handleLocalProofRequest(request,{DB:db},"*",async()=>null,json);
  assert.equal(result.status,202);
  const data=await result.json();
  assert.equal(data.state,"OBSERVED_UNVERIFIED");
  assert.equal(data.bank_verified,false);
  assert.equal(data.payment_marked_paid,false);
  assert.equal(data.fulfilment_triggered,false);
  assert.equal(statements.some(x=>/UPDATE\\s+(payment_attempts|orders|transactions)|INSERT\\s+INTO\\s+ledger/i.test(x.sql)),false);
});

test("LocalProof rejects an invalid device signature without writing an observation", async () => {
  const pair=await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},true,["sign","verify"]);
  const jwk=await crypto.subtle.exportKey("jwk",pair.publicKey);
  const deviceId="123e4567-e89b-42d3-a456-426614174000";
  const body=JSON.stringify({event_uuid:"123e4567-e89b-42d3-a456-426614174002",source_package:"com.example.upi",parser_version:"1",amount_minor:100,currency:"INR",direction:"credit",observed_at:new Date().toISOString()});
  let writes=0;
  const db={prepare(sql){return {bind(){return this;},async first(){return {id:deviceId,merchant_id:"merchant-A",public_key_jwk:JSON.stringify(jwk),status:"active"};}};},async batch(){writes++;return [];}};
  const request=new Request("https://paynex.example/api/v1/localproof/events",{method:"POST",headers:{
    "x-localproof-device":deviceId,"x-localproof-timestamp":String(Date.now()),
    "x-localproof-nonce":"0123456789abcdef0123456789abcdef",
    "x-localproof-signature":Buffer.alloc(64).toString("base64url")
  },body});
  const result=await handleLocalProofRequest(request,{DB:db},"*",async()=>null,json);
  assert.equal(result.status,401);
  assert.equal(writes,0);
});

test("LocalProof event reads remain scoped to the authenticated merchant", async () => {
  let boundMerchant=null;
  const db={prepare(){return {bind(id,limit){boundMerchant=id;return this;},async all(){return {results:[]};}};}};
  const request=new Request("https://paynex.example/api/v1/localproof/events?limit=20");
  const result=await handleLocalProofRequest(request,{DB:db},"*",async()=> "merchant-A",json);
  assert.equal(result.status,200);
  assert.equal(boundMerchant,"merchant-A");
  assert.deepEqual((await result.json()).observations,[]);
});


test("LocalProof rejects stale signed requests before device lookup", async () => {
  const oldTimestamp=String(Date.now()-6*60*1000);
  let dbCalls=0;
  const request=new Request("https://paynex.example/api/v1/localproof/events",{method:"POST",
    headers:{"x-localproof-device":"123e4567-e89b-42d3-a456-426614174000","x-localproof-timestamp":oldTimestamp,
      "x-localproof-nonce":"0123456789abcdef0123456789abcdef","x-localproof-signature":"AA"},
    body:JSON.stringify({event_uuid:"123e4567-e89b-42d3-a456-426614174001"})});
  const result=await handleLocalProofRequest(request,{DB:{prepare(){dbCalls++;throw new Error("DB must not be reached");}}},"*",async()=>null,json);
  assert.equal(result.status,401);
  assert.equal(dbCalls,0);
});

test("LocalProof rejects a revoked device before signature verification or writes", async () => {
  let writes=0;
  const request=new Request("https://paynex.example/api/v1/localproof/events",{method:"POST",
    headers:{"x-localproof-device":"123e4567-e89b-42d3-a456-426614174000","x-localproof-timestamp":String(Date.now()),
      "x-localproof-nonce":"0123456789abcdef0123456789abcdef","x-localproof-signature":"AA"},
    body:JSON.stringify({event_uuid:"123e4567-e89b-42d3-a456-426614174001"})});
  const db={prepare(sql){return {bind(){return this;},async first(){return {id:"123e4567-e89b-42d3-a456-426614174000",merchant_id:"merchant-A",public_key_jwk:"{}",status:"revoked"};},async run(){writes++;}};}};
  const result=await handleLocalProofRequest(request,{DB:db},"*",async()=>null,json);
  assert.equal(result.status,401);
  assert.equal(writes,0);
});

test("LocalProof refuses to bind a device key already owned by another merchant", async () => {
  const pair=await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},true,["sign","verify"]);
  const jwk=await crypto.subtle.exportKey("jwk",pair.publicKey);
  let inserted=false;
  const db={prepare(sql){return {bind(){return this;},async first(){
    if(sql.includes("FROM localproof_devices WHERE key_thumbprint")) return {id:"123e4567-e89b-42d3-a456-426614174000",merchant_id:"merchant-B",status:"active"};
    return null;
  },async batch(){inserted=true;return [];}};}};
  const request=new Request("https://paynex.example/api/v1/localproof/devices",{method:"POST",
    headers:{"content-type":"application/json"},body:JSON.stringify({label:"Test device",public_key_jwk:jwk})});
  const result=await handleLocalProofRequest(request,{DB:db},"*",async()=> "merchant-A",json);
  assert.equal(result.status,409);
  assert.equal(inserted,false);
  assert.match((await result.json()).error,/another merchant/);
});
