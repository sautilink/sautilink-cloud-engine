import test from "node:test";
import assert from "node:assert/strict";
import {deliverySignals,wafSignals,originQuery,parseOrigin,networkLookup} from "../src/tools/roadmap/index.js";
import {TOOL_CATEGORIES} from "../src/config/tools.js";
import {readFileSync} from "node:fs";
test("passive detection distinguishes WAF from CDN",()=>{
 assert.equal(deliverySignals({"cf-ray":"abc"})[0].provider,"Cloudflare");
 assert.equal(deliverySignals({"x-amz-cf-id":"abc"})[0].provider,"Amazon CloudFront");
 assert.deepEqual(deliverySignals({server:"nginx","x-cache":"HIT"}),[]);
 assert.deepEqual(wafSignals({"cf-ray":"abc"}),[]);
 assert.equal(wafSignals({"cf-mitigated":"challenge"})[0].provider,"Cloudflare");
});
test("BGP mapping handles public IPv4 IPv6 and multi-origin",()=>{
 assert.equal(originQuery("8.8.4.4"),"4.4.8.8.origin.asn.cymru.com");
 assert.match(originQuery("2001:4860::8888"),/\.origin6\.asn\.cymru\.com$/);
 assert.throws(()=>originQuery("127.0.0.1"));
 assert.equal(parseOrigin("15169 12345 | 8.8.8.0/24 | US | arin | 1992-12-01").length,2);
 assert.deepEqual(parseOrigin("NA | NA"),[]);
});
test("ASN resolver returns operator and rejects private IP",async()=>{
 const dns=async name=>({records:{TXT:[name.startsWith("AS")?"15169 | US | arin | 2000-01-01 | GOOGLE":"15169 | 8.8.8.0/24 | US | arin | 2000-01-01"]}});
 assert.equal((await networkLookup("8.8.8.8",dns)).networks[0].name,"GOOGLE");
 await assert.rejects(()=>networkLookup("127.0.0.1",dns));
});
test("new tools have actual pages and registry entries",()=>{
 const app=readFileSync("public/app.js","utf8");
 for(const id of ["cloudflare","cdn","waf","asn","hosting"]){
  assert.equal(TOOL_CATEGORIES.flatMap(c=>c.tools).find(t=>t.id===id).status,"available");
  assert.match(readFileSync("public/tools/"+id+".html","utf8"),/roadmap\.js\?v=1/);
  assert.ok(app.includes('route: "/tools/'+id+'", status: "available"'));
 }
});
