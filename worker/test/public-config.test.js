import test from "node:test";
import assert from "node:assert/strict";
import { redactPublicConfig } from "../src/public-config.js";

test("redacts nested credential-like provider config keys",()=>{
  const value=redactPublicConfig({merchant_id:"MID123",display_name:"Gateway",api_key:"secret",nested:{client_secret:"hidden",supports_refunds:true},headers:{authorization:"Bearer secret",region:"IN"}});
  assert.deepEqual(value,{merchant_id:"MID123",display_name:"Gateway",nested:{supports_refunds:true},headers:{region:"IN"}});
});
test("bounds strings, arrays, object keys and recursion depth",()=>{
  const value=redactPublicConfig({label:"x".repeat(600),items:Array.from({length:60},(_,i)=>i),deep:{a:{b:{c:{d:{e:"hidden"}}}}}});
  assert.equal(value.label.length,500);
  assert.equal(value.items.length,50);
  assert.equal(value.deep.a.b.c.d,null);
});
