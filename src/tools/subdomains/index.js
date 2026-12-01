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
export function collectCt(rows,domain){
 const found=new Map(), wildcards=new Set();
 for(const row of rows){
  for(const item of String(row?.name_value||"").split(/\r?\n/)){
   const raw=item.trim().toLowerCase().replace(/\.$/,"");
   if(raw.startsWith("*.")){
    const base=raw.slice(2);
    if(base===domain||scopedName(base,domain))wildcards.add("*."+base);
    continue;
   }
   const name=scopedName(raw,domain);if(!name)continue;
   const old=found.get(name)||{name,sources:["Certificate Transparency"],lastCertificate:null};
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
  const res=await fetcher(url.toString(),{headers:{Accept:url.hostname==="cloudflare-dns.com"?"application/dns-json":"application/json"},signal:controller.signal,redirect:"error"});
  if(!res.ok)throw Error("upstream "+res.status);
  if(Number(res.headers.get("content-length"))>limit)throw Error("response limit");
  if(!res.body)throw Error("empty response");
  const reader=res.body.getReader(),decoder=new TextDecoder();let text="",bytes=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>limit)throw Error("response limit");text+=decoder.decode(value,{stream:true});}text+=decoder.decode();}
  catch(e){await reader.cancel().catch(()=>{});throw e;}
  return JSON.parse(text);
 }finally{clearTimeout(timer);}
}
const TYPES={A:1,AAAA:28,CNAME:5,NS:2,MX:15};
async function doh(name,type,fetcher){
 const url=new URL("https://cloudflare-dns.com/dns-query");url.searchParams.set("name",name);url.searchParams.set("type",String(TYPES[type]));
 try{
  const j=await jsonLimited(url,fetcher,128*1024,6000);
  if(![0,3].includes(j.Status))return {state:"error",values:[]};
  const records=(Array.isArray(j.Answer)?j.Answer:[]).filter(a=>a.type===TYPES[type]&&typeof a.data==="string").map(a=>a.data.replace(/\.$/,""));
  return {state:j.Status===3?"nxdomain":"ok",values:[...new Set(records)].slice(0,16)};
 }catch{return {state:"error",values:[]};}
}
export async function discoverSubdomains(input,fetcher=fetch){
 const domain=domainInput(input);
 const url=new URL("https://crt.sh/");url.searchParams.set("q","%."+domain);url.searchParams.set("output","json");
 const [ct,...dns]=await Promise.allSettled([jsonLimited(url,fetcher,MAX_CT_BYTES,14000),...["NS","MX","CNAME"].map(t=>doh(domain,t,fetcher))]);
 const sources=[];let found=new Map(),wildcards=[];
 if(ct.status==="fulfilled"&&Array.isArray(ct.value)){
  ({found,wildcards}=collectCt(ct.value,domain));sources.push({name:"Certificate Transparency (crt.sh)",status:"ok"});
 }else sources.push({name:"Certificate Transparency (crt.sh)",status:"unavailable",note:"Provider unavailable or response exceeded the size limit."});
 const types=["NS","MX","CNAME"];
 for(let i=0;i<types.length;i++){
  const t=types[i],r=dns[i];
  sources.push({name:"Apex DNS "+t,status:r.status==="fulfilled"&&r.value.state!=="error"?"ok":"unavailable"});
  if(r.status!=="fulfilled")continue;
  for(const record of r.value.values){
   const candidate=scopedName(t==="MX"?record.split(/\s+/).at(-1):record,domain);
   if(!candidate)continue;
   const row=found.get(candidate)||{name:candidate,sources:[],lastCertificate:null};
   if(!row.sources.includes("Apex DNS "+t))row.sources.push("Apex DNS "+t);
   found.set(candidate,row);
  }
 }
 const ordered=[...found.values()].sort((a,b)=>a.name.localeCompare(b.name));
 return {domain,names:ordered.slice(0,MAX_NAMES),discovered:ordered.length,truncated:ordered.length>MAX_NAMES,wildcards,sources,note:"Public records only. Private DNS, unlogged hosts and wildcard-covered names cannot be enumerated completely. Certificate evidence may be historical."};
}
export async function verifySubdomains(input,rawNames,fetcher=fetch){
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
