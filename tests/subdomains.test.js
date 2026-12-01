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
 assert.ok(r.sources.every(s=>s.status==="unavailable"));
 const v=await verifySubdomains("example.com",["www.example.com"],async()=>{throw Error("offline");});
 assert.equal(v[0].status,"inconclusive");
});
test("subdomain tool is registered and wired",()=>{
 assert.equal(TOOL_CATEGORIES.flatMap(x=>x.tools).find(t=>t.id==="subdomains").status,"available");
 assert.match(readFileSync("public/tools/subdomains.html","utf8"),/subdomains\.js\?v=1/);
});
