import test from "node:test";
import assert from "node:assert/strict";
import { handleCustomerUtrRequest } from "../src/customer-utr.js";

test("customer UTR submission stays pending and never marks payment verified",async()=>{
 const calls=[];
 const db={prepare(sql){return{bind(...args){return{run:async()=>{calls.push({sql,args});return{meta:{changes:1}}},first:async()=>sql.includes("SELECT id,merchant_id,amount_minor")?{id:"00000000-0000-4000-8000-000000000001",merchant_id:"m",amount_minor:12500,currency:"INR",status:"pending",method:"upi_intent"}:null,all:async()=>({results:[]})}}}}},batch:async()=>[{meta:{changes:1}},{meta:{changes:1}},{meta:{changes:1}}]};
 const req=new Request("https://api.example/api/pay/utr/00000000-0000-4000-8000-000000000001",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({utr:"123456789012",note:"Paid"})});
 const res=await handleCustomerUtrRequest(req,{DB:db},"*",async()=>null,(d,s)=>new Response(JSON.stringify(d),{status:s}),()=> "submission",async()=> "hash");
 const body=await res.json();
 assert.equal(res.status,202);assert.equal(body.status,"pending_review");assert.equal(body.verified,false);assert.equal(body.fulfillment_triggered,false);
 assert.ok(!calls.some(x=>x.sql.includes("status='verified'")));
});
