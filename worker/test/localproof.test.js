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
