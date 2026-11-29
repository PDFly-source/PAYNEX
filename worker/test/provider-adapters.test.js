import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createProviderAdapterRegistry, validateProviderAdapter, PROVIDER_ADAPTERS } from "../src/provider-adapters.js";

const adapter={
  providerCode:"test_bank",
  railTypes:["upi_api"],
  async createPayment(){return {status:"pending"};},
  async fetchStatus(){return {status:"pending"};},
  async verifyWebhook(){return {valid:false};},
  async refund(){return {status:"unsupported"};}
};

test("provider adapter contract requires all server-side payment lifecycle methods",()=>{
  assert.equal(validateProviderAdapter(adapter).valid,true);
  assert.equal(validateProviderAdapter({...adapter,verifyWebhook:null}).valid,false);
  assert.equal(validateProviderAdapter({...adapter,providerCode:"Invalid Provider"}).valid,false);
  assert.equal(validateProviderAdapter({...adapter,railTypes:["direct_upi"]}).valid,false);
});
test("provider adapter registry is keyed by provider and rail and rejects duplicates",()=>{
  const registry=createProviderAdapterRegistry([adapter]);
  assert.equal(registry.has("test_bank","upi_api"),true);
  assert.equal(registry.get("test_bank","upi_api"),adapter);
  assert.equal(registry.get("test_bank","gateway"),null);
  assert.throws(()=>createProviderAdapterRegistry([adapter,adapter]),/Duplicate provider adapter/);
});
test("no external provider is live until an implementation is explicitly registered",()=>{
  assert.deepEqual(PROVIDER_ADAPTERS.list(),[]);
});
test("payment routing ignores manually activated provider rows without a registered adapter",async()=>{
  const source=await readFile(new URL("../src/index.js",import.meta.url),"utf8");
  assert.match(source,/filter\(x=>PROVIDER_ADAPTERS\.has\(x\.provider_code,x\.rail_type\)\)/);
  assert.match(source,/const available=\[\.\.\.new Set\(eligibleConnections\.map\(x=>x\.rail_type\)\)\]/);
});
