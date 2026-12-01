import test from "node:test";
import assert from "node:assert/strict";
import {checkSubdomain,selectRdapService,summarizeRdap,registrationLookup,ipDetails} from "../src/tools/subdomain-details/index.js";
test("first response status preserves 301 and 204 without following redirects",async()=>{
 const calls=[];
 const r=await checkSubdomain("example.com","a.example.com",{resolve:async()=>({ok:true,addresses:["8.8.8.8"]}),fetcher:async(url,opts)=>{calls.push(opts);return new Response(null,{status:url.startsWith("https:")?204:301,headers:{location:"https://a.example.com/"}});}});
 assert.deepEqual(r.responses.map(x=>x.status),[204,301]);assert.ok(calls.every(x=>x.redirect==="manual"));
 await assert.rejects(()=>checkSubdomain("example.com","evil.net"));
 await assert.rejects(()=>checkSubdomain("example.com","a.example.com",{resolve:async()=>({ok:true,addresses:["127.0.0.1"]})}));
});
test("RDAP longest prefix matching and domain suffix matching",()=>{
 assert.equal(selectRdapService([[["com"],["https://a.test/"]],[["example.com"],["https://b.test/"]]],"x.example.com"),"https://b.test/");
 assert.equal(selectRdapService([[["8.0.0.0/8"],["https://a.test/"]],[["8.8.8.0/24"],["https://b.test/"]]],"8.8.8.8",4),"https://b.test/");
 assert.equal(selectRdapService([[["2001:4860::/32"],["https://a.test/"]]],"2001:4860::8888",6),"https://a.test/");
});
test("RDAP exposes registration metadata, not personal contact records",async()=>{
 const r=summarizeRdap({ldhName:"EXAMPLE.COM",entities:[{roles:["registrant"],vcardArray:["vcard",[["email",{},"text","person@example.com"]]]}],events:[{eventAction:"registration",eventDate:"2000-01-01"}]},"registry");
 assert.equal(r.name,"EXAMPLE.COM");assert.deepEqual(r.registrationStatuses,[]);assert.doesNotMatch(JSON.stringify(r),/person@example/);
 const fetcher=async url=>url.includes("data.iana.org")?Response.json({services:[[["com"],["https://registry.example/"]]]}):Response.json({ldhName:"EXAMPLE.COM"});
 assert.equal((await registrationLookup("example.com","domain",fetcher)).status,"found");
 await assert.rejects(()=>registrationLookup("127.0.0.1","ip",fetcher));
});
test("IP details retain partial results and distinguish unavailable geolocation",async()=>{
 const r=await ipDetails("8.8.8.8",{}, {network:async()=>({networks:[{asn:"AS15169"}]}),reverse:async()=>({hostnames:["dns.google"]}),fetcher:async()=>{throw Error("offline");}});
 assert.equal(r.networks[0].asn,"AS15169");assert.equal(r.location.status,"not-configured");assert.equal(r.registration,null);
});

test("RDAP uses legacy-runtime-compatible manual redirect rejection",async()=>{
 const fetcher=async(url,init)=>{
  assert.equal(init.redirect,"manual");
  if(url.includes("data.iana.org"))return Response.json({services:[[["com"],["https://registry.example/"]]]});
  return new Response(null,{status:302,headers:{location:"https://other.example/"}});
 };
 await assert.rejects(()=>registrationLookup("example.com","domain",fetcher));
});
