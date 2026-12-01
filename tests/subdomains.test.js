import test from "node:test";
import assert from "node:assert/strict";
import {collectCt,domainInput,scopedName,discoverSubdomains,verifySubdomains} from "../src/tools/subdomains/index.js";
import {TOOL_CATEGORIES} from "../src/config/tools.js";
import {readFileSync} from "node:fs";
test("CT deduplicates nested names, rejects suffix tricks and distinguishes wildcards",()=>{
 const {found,wildcards}=collectCt([{name_value:"a.example.com\nA.example.com\nx.a.example.com\n*.example.com\n*.a.example.com\nbadexample.com\nexample.com\nx.example.com.evil.net",not_before:"2025-01-01"}],"example.com");
 assert.deepEqual([...found.keys()],["a.example.com","x.a.example.com"]);
 assert.deepEqual(wildcards,["*.a.example.com","*.example.com"]);
 assert.equal(scopedName("a.example.com.evil.net","example.com"),null);
 assert.throws(()=>domainInput("https://example.com/a"));
 assert.throws(()=>domainInput("localhost"));
});
const mock=async url=>{
 const u=new URL(url);
 if(u.hostname==="crt.sh")return Response.json([{name_value:"www.example.com\nx.a.example.com\n*.example.com"}]);
 const type=u.searchParams.get("type"),name=u.searchParams.get("name");
 if(type==="15"&&name==="example.com")return Response.json({Status:0,Answer:[{type:15,data:"10 mail.example.com."}]});
 if(type==="1"&&name==="www.example.com")return Response.json({Status:0,Answer:[{type:1,data:"8.8.8.8"}]});
 return Response.json({Status:0});
};
test("discovery merges CT and scoped apex DNS, verifies public DNS separately",async()=>{
 const r=await discoverSubdomains("example.com",mock);
 assert.equal(r.names.length,3);
 assert.equal(r.names.find(x=>x.name==="mail.example.com").sources[0],"Apex DNS MX");
 const v=await verifySubdomains("example.com",["www.example.com","x.a.example.com"],mock);
 assert.equal(v[0].status,"resolved");
 assert.equal(v[1].status,"no-public-record");
 await assert.rejects(()=>verifySubdomains("example.com",["other.net"],mock));
});
test("upstream outage is distinguished from no discoveries",async()=>{
 const r=await discoverSubdomains("example.com",async()=>{throw Error("offline");});
 assert.equal(r.names.length,0);
 assert.ok(r.sources.every(s=>s.status==="unavailable"));assert.equal(r.incomplete,true);
 const v=await verifySubdomains("example.com",["www.example.com"],async()=>{throw Error("offline");});
 assert.equal(v[0].status,"inconclusive");
});
test("subdomain tool is registered and wired",()=>{
 assert.equal(TOOL_CATEGORIES.flatMap(x=>x.tools).find(t=>t.id==="subdomains").status,"available");
 assert.match(readFileSync("public/tools/subdomains.html","utf8"),/subdomains\.js\?v=4/);
});

test("Cert Spotter fallback recovers when crt.sh is down",async()=>{
 const fetcher=async url=>{
  const u=new URL(url);
  if(u.hostname==="crt.sh")throw Error("offline");
  if(u.hostname==="api.certspotter.com")return Response.json([{dns_names:["app.example.com","*.example.com","elsewhere.net"],not_before:"2026-01-01"}]);
  return Response.json({Status:0});
 };
 const r=await discoverSubdomains("example.com",fetcher);
 assert.equal(r.names[0].name,"app.example.com");
 assert.deepEqual(r.names[0].sources,["Cert Spotter"]);
 assert.equal(r.incomplete,true);
});
test("DNS fallback returns independently resolved names when both CT providers fail",async()=>{
 const fetcher=async url=>{
  const u=new URL(url);
  if(u.hostname!=="dns.google")throw Error("offline");
  if(u.searchParams.get("name")==="www.example.com"&&u.searchParams.get("type")==="1")return Response.json({Status:0,Answer:[{type:1,data:"8.8.8.8"}]});
  return Response.json({Status:0});
 };
 const r=await discoverSubdomains("example.com",fetcher);
 assert.equal(r.names.length,1);assert.equal(r.names[0].name,"www.example.com");
 assert.deepEqual(r.names[0].ipv4,["8.8.8.8"]);assert.equal(r.incomplete,true);
});
test("wildcard DNS does not create fictitious candidate hosts",async()=>{
 const fetcher=async url=>{
  const u=new URL(url);
  if(u.hostname==="crt.sh"||u.hostname==="api.certspotter.com")return Response.json([]);
  return Response.json({Status:0,Answer:u.searchParams.get("type")==="1"?[{type:1,data:"8.8.8.8"}]:[]});
 };
 const r=await discoverSubdomains("example.com",fetcher);
 assert.equal(r.discovered,0);assert.equal(r.wildcardDns,true);assert.equal(r.incomplete,true);
});

test("legacy Cloudflare runtime accepts manual redirects and bound global fetch",async()=>{
 const original=globalThis.fetch;
 globalThis.fetch=async function(url,init){
  assert.equal(this,globalThis);
  assert.equal(init.redirect,"manual");
  return mock(url);
 };
 try{
  const r=await discoverSubdomains("example.com");
  assert.equal(r.discovered,3);
  assert.equal(r.revision,"subdomain-runtime-v5");
  const v=await verifySubdomains("example.com",["www.example.com"]);
  assert.equal(v[0].status,"resolved");
 }finally{globalThis.fetch=original;}
});
test("provider redirects are rejected without following",async()=>{
 const r=await discoverSubdomains("example.com",async(url,init)=>{
  assert.equal(init.redirect,"manual");
  return new Response(null,{status:302,headers:{location:"https://other.example/"}});
 });
 assert.equal(r.discovered,0);
 assert.ok(r.sources.some(s=>s.note?.includes("HTTP 302")));
});

test("Cert Spotter cursor finds names beyond page one and preserves source coverage",async()=>{
 const mock=async url=>{
  const u=new URL(url);
  if(u.hostname==="crt.sh")throw Error("offline");
  if(u.hostname==="api.certspotter.com"){
   const after=u.searchParams.get("after");
   return Response.json(!after?[{id:"100",dns_names:["a.example.com"]}]:after==="100"?[{id:"200",dns_names:["b.example.com","a.example.com"]}]:[]);
  }
  return Response.json({Status:0});
 };
 const r=await discoverSubdomains("example.com",mock);
 assert.deepEqual(r.names.map(n=>n.name),["a.example.com","b.example.com"]);
 const source=r.sources.find(s=>s.name.startsWith("Cert Spotter"));
 assert.equal(source.status,"ok");assert.match(source.note,/3 page/);
});
test("certificate pages retained when later cursor is rate limited",async()=>{
 const mock=async url=>{
  const u=new URL(url);
  if(u.hostname==="crt.sh")return Response.json([]);
  if(u.hostname==="api.certspotter.com")return u.searchParams.has("after")?new Response(null,{status:429}):Response.json([{id:"100",dns_names:["a.example.com"]}]);
  return Response.json({Status:0});
 };
 const r=await discoverSubdomains("example.com",mock);
 assert.equal(r.names.length,1);assert.equal(r.incomplete,true);
 assert.match(r.sources.find(s=>s.name.startsWith("Cert Spotter")).note,/429/);
});
