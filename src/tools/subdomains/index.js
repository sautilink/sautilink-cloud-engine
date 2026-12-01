import { prepareDomain } from "../dns/index.js";
import { checkHostnameBlocked } from "../http-status/ssrf.js";
import { preparePublicIp } from "../infrastructure/ip.js";

export const MAX_NAMES=250, BATCH_SIZE=6;
const MAX_CT_BYTES=4*1024*1024;
const fail=(code,message,httpStatus=400)=>{throw {code,message,httpStatus};};
export function domainInput(value){
 const raw=String(value||"").trim();
 if(!raw||raw.length>253||!/^[a-z0-9.-]+$/i.test(raw))fail("INVALID_DOMAIN","Enter a public domain name, without a URL or path.");
 const p=prepareDomain(raw);if(p.error)fail(p.error.code,p.error.message);
 const blocked=checkHostnameBlocked(p.domain);
 if(blocked.blocked)fail(blocked.code,blocked.message,403);
 return p.domain;
}
export function scopedName(value,domain){
 const name=String(value||"").trim().toLowerCase().replace(/\.$/,"");
 if(name.length>253||!name.endsWith("."+domain))return null;
 if(!name.split(".").every(l=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(l)))return null;
 return name;
}
export function collectCt(rows,domain,source="Certificate Transparency"){
 const found=new Map(), wildcards=new Set();
 for(const row of rows){
  for(const item of (Array.isArray(row?.dns_names)?row.dns_names:String(row?.name_value||"").split(/\r?\n/))){
   if(typeof item!=="string")continue;
   const raw=item.trim().toLowerCase().replace(/\.$/,"");
   if(raw.startsWith("*.")){
    const base=raw.slice(2);
    if(base===domain||scopedName(base,domain))wildcards.add("*."+base);
    continue;
   }
   const name=scopedName(raw,domain);if(!name)continue;
   const old=found.get(name)||{name,sources:[source],lastCertificate:null};
   const date=String(row?.not_before||"");
   if(/^\d{4}-\d{2}-\d{2}/.test(date)&&(!old.lastCertificate||date>old.lastCertificate))old.lastCertificate=date.slice(0,10);
   found.set(name,old);
  }
 }
 return {found,wildcards:[...wildcards].sort().slice(0,MAX_NAMES)};
}
async function jsonLimited(url,fetcher,limit,ms){
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),ms);
 try{
  const res=await fetcher(url.toString(),{headers:{Accept:url.hostname==="cloudflare-dns.com"?"application/dns-json":"application/json"},signal:controller.signal,redirect:"manual"});
  if(!res.ok){await res.body?.cancel().catch(()=>{});throw Error("upstream HTTP "+res.status);}
  if(Number(res.headers.get("content-length"))>limit)throw Error("response limit");
  if(!res.body)throw Error("empty response");
  const reader=res.body.getReader(),decoder=new TextDecoder();let text="",bytes=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>limit)throw Error("response limit");text+=decoder.decode(value,{stream:true});}text+=decoder.decode();}
  catch(e){await reader.cancel().catch(()=>{});throw e;}
  return JSON.parse(text);
 }finally{clearTimeout(timer);}
}
const providerIssue=e=>e?.name==="AbortError"?"Request timed out":/^upstream HTTP \d{3}$/.test(e?.message||"")?e.message:e?.message==="response limit"?"Response size limit":e instanceof SyntaxError?"Invalid JSON":e instanceof TypeError?"Network or runtime request error":"Provider request failed";
const TYPES={A:1,AAAA:28,CNAME:5,NS:2,MX:15};
async function doh(name,type,fetcher){
 const failures=[];
 for(const endpoint of ["https://cloudflare-dns.com/dns-query","https://dns.google/resolve"]){
  const url=new URL(endpoint);url.searchParams.set("name",name);url.searchParams.set("type",String(TYPES[type]));
  try{
   const j=await jsonLimited(url,fetcher,128*1024,4500);
   if(![0,3].includes(j.Status)){failures.push(url.hostname+": DNS status "+String(j.Status).slice(0,20));continue;}
   const records=(Array.isArray(j.Answer)?j.Answer:[]).filter(a=>a.type===TYPES[type]&&typeof a.data==="string").map(a=>a.data.replace(/\.$/,""));
   return {state:j.Status===3?"nxdomain":"ok",values:[...new Set(records)].slice(0,16),resolver:url.hostname};
  }catch(e){failures.push(url.hostname+": "+providerIssue(e));}
 }
 return {state:"error",values:[],failure:failures.join("; ")};
}
const COMMON=["www","mail","api","app","blog","shop","docs","support","status","cdn"];
// Public SautiLink service names are candidate hints, not pre-filled results.
// Each name must be independently resolved before inclusion.
const FIRST_PARTY=["www","app","blog","business","cloudengine","developers","music","pilot","router","stickers"];
async function limitedMap(items,fn,concurrency=5){
 const out=[];
 for(let i=0;i<items.length;i+=concurrency)out.push(...await Promise.all(items.slice(i,i+concurrency).map(fn)));
 return out;
}
function merge(found,row){
 const prev=found.get(row.name);
 if(!prev){found.set(row.name,row);return;}
 prev.sources=[...new Set([...prev.sources,...row.sources])];
 if(row.lastCertificate&&(!prev.lastCertificate||row.lastCertificate>prev.lastCertificate))prev.lastCertificate=row.lastCertificate;
}

// Follow the documented certificate issuance cursor, with explicit coverage limits.
export async function collectSpotPages(first,url,fetcher,maxPages=5){
 const rows=[...first], seen=new Set();let pages=1,complete=first.length===0,issue=null;
 let batch=first;
 while(batch.length&&pages<maxPages){
  const id=String(batch.at(-1)?.id||"");
  if(!/^\d{1,30}$/.test(id)||seen.has(id)){issue="Provider did not return a usable next-page cursor.";break;}
  seen.add(id);
  const next=new URL(url);next.searchParams.set("after",id);
  try{
   batch=await jsonLimited(next,fetcher,MAX_CT_BYTES,6000);
   if(!Array.isArray(batch)){issue="Unexpected certificate page.";break;}
   pages++;
   if(!batch.length){complete=true;break;}
   rows.push(...batch);
  }catch(e){issue=providerIssue(e);break;}
 }
 return {rows,pages,complete,issue:complete?null:issue||"Page limit reached; more records may exist."};
}

export async function discoverSubdomains(input,fetcher=(url,init)=>globalThis.fetch(url,init)){
 const domain=domainInput(input),sources=[],found=new Map(),wildcards=new Set();
 const crt=new URL("https://crt.sh/");crt.searchParams.set("q","%."+domain);crt.searchParams.set("output","json");
 const spot=new URL("https://api.certspotter.com/v1/issuances");spot.searchParams.set("domain",domain);spot.searchParams.set("include_subdomains","true");spot.searchParams.set("expand","dns_names");
 const ctSources=[["Certificate Transparency (crt.sh)",crt],["Cert Spotter (current certificates)",spot]];
 // 2 CT requests plus up to 6 DNS requests; use bounded independent resolver fallbacks.
 const [cts,apex]=await Promise.all([
  Promise.allSettled(ctSources.map(([,url])=>jsonLimited(url,fetcher,MAX_CT_BYTES,12000))),
  limitedMap(["NS","MX","CNAME"],async t=>({type:t,...await doh(domain,t,fetcher)}),3)
 ]);
 for(let i=0;i<cts.length;i++){
  const r=cts[i],name=ctSources[i][0];
  if(r.status==="fulfilled"&&Array.isArray(r.value)){
   const coverage=i===1?await collectSpotPages(r.value,spot,fetcher):null;
   const parsed=collectCt(coverage?coverage.rows:r.value,domain,i===0?"Certificate Transparency":"Cert Spotter");
   for(const row of parsed.found.values())merge(found,row);
   for(const wildcard of parsed.wildcards)wildcards.add(wildcard);
   sources.push({name,status:coverage&&!coverage.complete?"partial":"ok",count:parsed.found.size,note:coverage?coverage.pages+" page(s) queried. "+(coverage.complete?"Provider cursor exhausted.":coverage.issue):null});
  }else sources.push({name,status:"unavailable",note:r.status==="rejected"?providerIssue(r.reason):"Unexpected provider response"});
 }
 for(const r of apex){
  sources.push({name:"Apex DNS "+r.type,status:r.state==="error"?"unavailable":"ok",note:r.resolver||r.failure||null});
  for(const record of r.values){
   const name=scopedName(r.type==="MX"?record.split(/\s+/).at(-1):record,domain);
   if(name)merge(found,{name,sources:["Apex DNS "+r.type],lastCertificate:null});
  }
 }
 // Independent bounded DNS fallback, including a random label to avoid reporting
 // arbitrary wildcard-resolved labels as discovered hosts.
 const baseline=await doh("ce-"+crypto.randomUUID().replace(/-/g,"").slice(0,20)+"."+domain,"A",fetcher);
 const wildcardDns=baseline.state==="ok"&&baseline.values.length>0;
 const candidates=(domain==="sautilink.com"?FIRST_PARTY:COMMON).map(l=>l+"."+domain).filter(n=>!found.has(n));
 let checked=0,errors=0,added=0;
 if(!wildcardDns&&baseline.state!=="error"){
  const probes=await limitedMap(candidates,async name=>({name,...await doh(name,"A",fetcher)}));
  for(const r of probes){checked++;if(r.state==="error"){errors++;continue;}
   const ipv4=r.values.filter(ip=>{const p=preparePublicIp(ip);return !p.error&&p.version===4;});
   if(!ipv4.length)continue;
   merge(found,{name:r.name,sources:["Public DNS candidate check"],lastCertificate:null,ipv4});added++;
  }
 }
 sources.push({name:"Public DNS candidate check",status:baseline.state==="error"||errors===checked&&checked>0?"unavailable":wildcardDns||errors?"partial":"ok",count:added,note:wildcardDns?"Wildcard DNS detected; candidate-only names suppressed.":baseline.state==="error"?"Wildcard baseline could not be verified. "+(baseline.failure||""):checked+" candidates checked; "+errors+" resolver failures."});
 const ordered=[...found.values()].sort((a,b)=>a.name.localeCompare(b.name));
 const incomplete=sources.some(s=>s.status!=="ok");
 return {revision:"subdomain-runtime-v5",domain,names:ordered.slice(0,MAX_NAMES),discovered:ordered.length,truncated:ordered.length>MAX_NAMES,wildcards:[...wildcards].sort().slice(0,MAX_NAMES),sources,incomplete,wildcardDns,note:"Public records only. Certificate results can be historical and provider coverage is incomplete. Private DNS and unlogged hosts cannot be fully enumerated."};
}
export async function verifySubdomains(input,rawNames,fetcher=(url,init)=>globalThis.fetch(url,init)){
 const domain=domainInput(input);
 if(!Array.isArray(rawNames)||!rawNames.length||rawNames.length>BATCH_SIZE)fail("INVALID_BATCH","Provide one to six discovered names.");
 const names=[...new Set(rawNames.map(n=>scopedName(n,domain)))];
 if(names.includes(null))fail("OUT_OF_SCOPE","Every name must be a valid subdomain of the selected domain.");
 return Promise.all(names.map(async name=>{
  const [a,aaaa,cname]=await Promise.all(["A","AAAA","CNAME"].map(t=>doh(name,t,fetcher)));
  const ipv4=a.values.filter(ip=>!preparePublicIp(ip).error&&preparePublicIp(ip).version===4);
  const ipv6=aaaa.values.filter(ip=>!preparePublicIp(ip).error&&preparePublicIp(ip).version===6);
  const aliases=cname.values.filter(n=>/^[a-z0-9.-]+$/i.test(n));
  const states=[a.state,aaaa.state,cname.state];
  const status=ipv4.length||ipv6.length||aliases.length?"resolved":states.includes("error")?"inconclusive":states.every(s=>s==="nxdomain")?"nxdomain":"no-public-record";
  return {name,status,ipv4,ipv6,cname:aliases,partial:states.includes("error")};
 }));
}
