import { lookupDns, prepareDomain } from "../dns/index.js";
import { preparePublicIp, reverseDnsName } from "../infrastructure/ip.js";
import { prepareUrl } from "../http-status/url.js";
import { checkHostnameBlocked } from "../http-status/ssrf.js";
import { probeHttpStatus } from "../http-status/fetch.js";

const fail=(code,message,httpStatus=400)=>{throw {code,message,httpStatus};};
export const MODES=["cloudflare","cdn","waf","asn","hosting"];
const rules=[
 ["Cloudflare",["cf-ray","cf-cache-status"],/cloudflare/i],
 ["Amazon CloudFront",["x-amz-cf-id","x-amz-cf-pop"],/cloudfront/i],
 ["Fastly",["fastly-debug-digest","fastly-restarts"],/fastly/i],
 ["Akamai",["akamai-grn","x-akamai-transformed"],/akamai/i],
 ["Vercel",["x-vercel-id","x-vercel-cache"],/vercel/i],
 ["Netlify",["x-nf-request-id"],/netlify/i],
 ["Bunny CDN",["cdn-pullzone","cdn-requestid"],/bunnycdn/i],
 ["Azure Front Door",["x-azure-ref"],/azurefrontdoor/i]
];
const normalized=h=>Object.fromEntries(Object.entries(h||{}).map(([k,v])=>[k.toLowerCase(),String(v)]));
export function deliverySignals(headers){
 const h=normalized(headers);
 return rules.flatMap(([provider,keys,server])=>{
  const evidence=keys.filter(k=>h[k]);
  if(server.test(h.server||""))evidence.push("server");
  if(provider==="Amazon CloudFront"&&/cloudfront/i.test(h.via||""))evidence.push("via");
  return evidence.length?[{provider,evidence}]:[];
 });
}
export function wafSignals(headers,cookies=[]){
 const h=normalized(headers), names=cookies.map(c=>String(c.name||"")), out=[];
 if(h["cf-mitigated"]==="challenge")out.push({provider:"Cloudflare",evidence:["cf-mitigated: challenge"]});
 if(h["x-sucuri-id"]||h["x-sucuri-block"])out.push({provider:"Sucuri",evidence:["Sucuri response header"]});
 if(h["x-iinfo"]||names.some(n=>/^(visid_incap_|incap_ses_)/i.test(n)))out.push({provider:"Imperva",evidence:["Imperva-associated header or cookie name"]});
 if(names.some(n=>/^aws-waf-token$/i.test(n)))out.push({provider:"AWS WAF",evidence:["aws-waf-token cookie name"]});
 if(names.some(n=>/^(__cf_bm|cf_clearance)$/i.test(n)))out.push({provider:"Cloudflare security services",evidence:["Security-associated cookie name"]});
 return out;
}
export function originQuery(ip){
 const r=reverseDnsName(ip);if(r.error)fail(r.error.code,r.error.message);
 return r.reverseName.replace(/\.in-addr\.arpa$/,".origin.asn.cymru.com").replace(/\.ip6\.arpa$/,".origin6.asn.cymru.com");
}
export function parseOrigin(txt){
 const [numbers,prefix,country,registry,allocated]=String(txt).split("|").map(s=>s.trim());
 return (numbers||"").split(/\s+/).filter(n=>/^\d{1,10}$/.test(n)&&Number(n)>0&&Number(n)<=4294967295).map(n=>({asn:"AS"+n,prefix:prefix||null,country:country||null,registry:registry||null,allocated:allocated||null}));
}
async function asDetails(asn,dns){
 const records=(await dns(asn+".asn.cymru.com",["TXT"])).records.TXT||[];
 const [number,country,registry,allocated,...name]=String(records[0]||"").split("|").map(s=>s.trim());
 return number&&/^\d+$/.test(number)?{asn,name:name.join(" | ")||null,country:country||null,registry:registry||null,allocated:allocated||null}:null;
}
export async function networkLookup(query,dns=lookupDns,directAsn=true){
 const raw=String(query||"").trim();if(!raw||raw.length>253)fail("INVALID_QUERY","Enter a public domain, IP address or ASN.");
 const as=raw.match(/^AS(\d{1,10})$/i);
 if(as&&directAsn){
  if(Number(as[1])<1||Number(as[1])>4294967295)fail("INVALID_ASN","Enter a valid ASN.");
  const d=await asDetails("AS"+Number(as[1]),dns);
  return {query:raw,networks:d?[d]:[],source:"Team Cymru BGP DNS",note:"Registry country is not IP geolocation."};
 }
 const direct=preparePublicIp(raw);let ips=[];
 if(!direct.error)ips=[direct.ip];
 else{
  if(/^\d+(?:\.\d+){3}$/.test(raw)||raw.includes(":"))fail(direct.error.code,direct.error.message);
  const domain=prepareDomain(raw);if(domain.error)fail(domain.error.code,domain.error.message);
  const blocked=checkHostnameBlocked(domain.domain);if(blocked.blocked)fail(blocked.code,blocked.message,403);
  const {records}=await dns(domain.domain,["A","AAAA"]);
  ips=[...new Set([...(records.A||[]),...(records.AAAA||[])])].filter(ip=>!preparePublicIp(ip).error).slice(0,4);
 }
 const origins=await Promise.all(ips.map(async ip=>({ip,origins:((await dns(originQuery(ip),["TXT"])).records.TXT||[]).flatMap(parseOrigin).slice(0,4)})));
 const unique=[...new Set(origins.flatMap(x=>x.origins.map(o=>o.asn)))].slice(0,8);
 const details=await Promise.all(unique.map(async asn=>{try{return await asDetails(asn,dns);}catch{return null;}}));
 const names=new Map(details.filter(Boolean).map(d=>[d.asn,d.name]));
 return {query:raw,addresses:ips,networks:origins.flatMap(x=>x.origins.map(o=>({...o,ip:x.ip,name:names.get(o.asn)||null}))),source:"Team Cymru BGP DNS",note:"Up to four public addresses. Visible BGP operator may be a CDN or transit network, not the origin hosting provider. Registry country is not geolocation."};
}
export async function runRoadmap(mode,query){
 if(!MODES.includes(mode))fail("INVALID_TOOL","Unknown tool.");
 if(mode==="asn"||mode==="hosting")return networkLookup(query,lookupDns,mode==="asn");
 const p=prepareUrl(query);if(p.error)fail(p.error.code,p.error.message);
 if(p.url.port&&!["80","443"].includes(p.url.port))fail("INVALID_PORT","Only standard web ports are allowed.");
 if(p.url.search||p.url.hash)fail("INVALID_URL","Use a URL without query parameters or fragments.");
 const probe=await probeHttpStatus(p.url,{fullHeaders:true});
 let providers=mode==="waf"?wafSignals(probe.headers,probe.cookies):deliverySignals(probe.headers);
 if(mode==="cloudflare")providers=providers.filter(x=>x.provider==="Cloudflare");
 return {query,finalUrl:probe.finalUrl,status:probe.status,providers,source:"Passive HTTP response metadata",note:mode==="waf"?"Security signals are not proof of active WAF rules; missing signals do not prove absence. No attack payloads are sent.":"Headers may be hidden, rewritten or spoofed. Detection is indicative, not proof of the origin host."};
}
