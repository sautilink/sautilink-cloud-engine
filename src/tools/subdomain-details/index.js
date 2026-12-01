import {domainInput,scopedName} from "../subdomains/index.js";
import {preparePublicIp,reverseDnsLookup} from "../infrastructure/ip.js";
import {networkLookup} from "../roadmap/index.js";
import {assertPublicDns,checkHostnameBlocked} from "../http-status/ssrf.js";
import {parseIPv4,parseIPv6} from "../../utils/ip.js";
const fail=(code,message,httpStatus=400)=>{throw {code,message,httpStatus};};
const safeText=(v)=>typeof v==="string"?v.slice(0,500):null;
async function getJson(url,fetcher=(url,init)=>globalThis.fetch(url,init),headers={}){
 const c=new AbortController(),t=setTimeout(()=>c.abort(),9000);
 try{
  const r=await fetcher(url.toString(),{signal:c.signal,redirect:"manual",headers:{Accept:"application/rdap+json, application/json",...headers}});
  if(r.status===404){await r.body?.cancel().catch(()=>{});return null;}
  if(!r.ok){await r.body?.cancel().catch(()=>{});throw Error("Provider unavailable");}
  if(!r.body)throw Error("Empty response");
  const reader=r.body.getReader(),dec=new TextDecoder();let size=0,out="";
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>2*1024*1024)throw Error("Response too large");out+=dec.decode(value,{stream:true});}return JSON.parse(out+dec.decode());}
  catch(e){await reader.cancel().catch(()=>{});throw e;}
 }finally{clearTimeout(t);}
}
function ipNumber(ip,version){
 if(version===4){const v=parseIPv4(ip);return v===null?null:BigInt(v);}
 const v=parseIPv6(ip);return v?v.reduce((a,b)=>(a<<16n)|BigInt(b),0n):null;
}
export function selectRdapService(services,target,version=0){
 let best=null,score=-1;
 for(const [keys,urls] of services||[]){
  const base=(urls||[]).find(u=>typeof u==="string"&&u.startsWith("https://"));
  if(!base)continue;
  for(const key of keys||[]){
   let rank=-1;
   if(!version){const suffix=String(key).toLowerCase();if(target===suffix||target.endsWith("."+suffix))rank=suffix.length;}
   else{
    const [prefix,bits]=String(key).split("/"),p=Number(bits),width=version===4?32:128;
    const a=ipNumber(target,version),b=ipNumber(prefix,version);
    if(a!==null&&b!==null&&Number.isInteger(p)&&p>=0&&p<=width&&a>>BigInt(width-p)===b>>BigInt(width-p))rank=p;
   }
   if(rank>score){best=base;score=rank;}
  }
 }
 return best;
}
export function summarizeRdap(data,source){
 const registrar=(data.entities||[]).find(e=>e.roles?.includes("registrar"));
 const registrarName=registrar?.vcardArray?.[1]?.find(x=>x[0]==="fn")?.[3];
 return {source,handle:safeText(data.handle),name:safeText(data.ldhName||data.name),type:safeText(data.type),country:safeText(data.country),startAddress:safeText(data.startAddress),endAddress:safeText(data.endAddress),registrar:safeText(registrarName)||safeText(registrar?.handle),registrationStatuses:(data.status||[]).filter(x=>typeof x==="string").slice(0,20),events:(data.events||[]).slice(0,20).map(e=>({action:safeText(e.eventAction),date:safeText(e.eventDate)})),nameservers:(data.nameservers||[]).slice(0,20).map(n=>safeText(n.ldhName)).filter(Boolean),dnssec:typeof data.secureDNS?.delegationSigned==="boolean"?data.secureDNS.delegationSigned:null};
}
export async function registrationLookup(target,kind,fetcher=(url,init)=>globalThis.fetch(url,init)){
 let version=0,query;
 if(kind==="ip"){const ip=preparePublicIp(target);if(ip.error)fail(ip.error.code,ip.error.message);query=ip.ip;version=ip.version;}
 else query=domainInput(target);
 const bootstrap=await getJson("https://data.iana.org/rdap/"+(version===4?"ipv4":version===6?"ipv6":"dns")+".json",fetcher);
 const base=selectRdapService(bootstrap?.services,query,version);
 if(!base)return {query,status:"unsupported",note:"No HTTPS RDAP service found in the IANA bootstrap registry."};
 const url=new URL((version?"ip/":"domain/")+encodeURIComponent(query),base.endsWith("/")?base:base+"/");
 if(url.protocol!=="https:"||url.username||url.password||url.port)fail("INVALID_PROVIDER","Invalid RDAP provider.",502);
 const data=await getJson(url,fetcher);
 if(!data)return {query,status:"not-found",note:"No RDAP object returned for this exact target. A subdomain usually has no separate domain registration."};
 return {query,status:"found",...summarizeRdap(data,url.hostname)};
}
export async function checkSubdomain(domainInputValue,raw,options={}){
 const domain=domainInput(domainInputValue),name=scopedName(raw,domain);
 if(!name)fail("OUT_OF_SCOPE","Select a hostname under the discovered domain.");
 const block=checkHostnameBlocked(name);if(block.blocked)fail(block.code,block.message,403);
 const dns=await (options.resolve||assertPublicDns)(name);
 if(!dns.ok||!dns.addresses?.length||dns.addresses.some(ip=>preparePublicIp(ip).error))fail("DNS_NOT_PUBLIC","The hostname has no verified public DNS address.",403);
 const fetcher=options.fetcher||((url,init)=>globalThis.fetch(url,init));
 async function once(scheme){
  const url=scheme+"://"+name+"/",c=new AbortController(),timer=setTimeout(()=>c.abort(),8000);const start=performance.now();
  try{
   let method="HEAD",res=await fetcher(url,{method,redirect:"manual",signal:c.signal,headers:{Accept:"*/*"}});
   if([405,501].includes(res.status)){await res.body?.cancel();method="GET";res=await fetcher(url,{method,redirect:"manual",signal:c.signal,headers:{Accept:"*/*"}});}
   const result={scheme,status:res.status,method,location:safeText(res.headers.get("location")),ms:Math.round(performance.now()-start)};
   await res.body?.cancel().catch(()=>{});return result;
  }catch(e){return {scheme,status:null,error:e.name==="AbortError"?"Timeout":"Connection failed"};}
  finally{clearTimeout(timer);}
 }
 return {name,responses:await Promise.all(["https","http"].map(once)),note:"First response only; redirects are not followed. HEAD may differ from GET."};
}
export async function ipDetails(raw,env={},deps={}){
 const ip=preparePublicIp(raw);if(ip.error)fail(ip.error.code,ip.error.message);
 const fetcher=deps.fetcher||((url,init)=>globalThis.fetch(url,init));
 const geo=async()=>{
  if(!env.IPINFO_TOKEN)return {status:"not-configured"};
  const data=await getJson("https://api.ipinfo.io/lite/"+encodeURIComponent(ip.ip),fetcher,{Authorization:"Bearer "+env.IPINFO_TOKEN});
  return {status:data?.country?"available":"unavailable",country:safeText(data?.country),continent:safeText(data?.continent),asn:safeText(data?.asn),operator:safeText(data?.as_name),source:"IPinfo Lite"};
 };
 const [network,reverse,registration,location]=await Promise.allSettled([(deps.network||networkLookup)(ip.ip),(deps.reverse||reverseDnsLookup)(ip.ip),registrationLookup(ip.ip,"ip",fetcher),geo()]);
 const val=(r)=>r.status==="fulfilled"?r.value:null;
 return {ip:ip.ip,version:ip.version,networks:val(network)?.networks||[],ptr:val(reverse)?.hostnames||[],registration:val(registration),location:val(location),sources:{network:network.status,reverse:reverse.status,registration:registration.status,location:location.status},note:"Registry country is an allocation attribute, not physical IP location. CDN and anycast IPs may serve many locations."};
}
