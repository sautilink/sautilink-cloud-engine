import {callCloudEngine} from "./engine.js";
import {formatEngineError,truncate} from "./format.js";
import {normalizeUrlArg} from "./normalize.js";
import {preparePublicIp} from "../tools/infrastructure/ip.js";
import {domainInput,scopedName} from "../tools/subdomains/index.js";
import {getCommandMeta} from "./registry.js";

export const NETWORK_COMMANDS=new Set(["subdomains","subcheck","ipinfo","whois","asn","hosting","cloudflare","cdn","waf"]);
const clean=v=>String(v??"").replace(/[\r\n\x00-\x1f]/g," ").slice(0,300);
const tr=(locale,en,sw)=>locale==="sw"?sw:en;
function field(lines,k,v){if(v!==null&&v!==undefined&&v!=="")lines.push(k+": "+clean(Array.isArray(v)?v.join(", "):v));}
function fields(lines,items){for(const [k,v] of items)field(lines,k,v);}
function registration(lines,d,locale){
 if(!d||d.status!=="found"){lines.push(tr(locale,"Registration unavailable or not found.","Taarifa za usajili hazikupatikana."));return;}
 fields(lines,[["Registry",d.source],["Name",d.name],["Handle",d.handle],["Registrar",d.registrar],["Registry country",d.country],["Start IP",d.startAddress],["End IP",d.endAddress],["Status",d.registrationStatuses],["Nameservers",d.nameservers]]);
 if(typeof d.dnssec==="boolean")field(lines,"DNSSEC",d.dnssec?"Signed":"Not signed");
 for(const e of (d.events||[]).slice(0,8))field(lines,clean(e.action),e.date);
}
export function formatNetworkResult(command,data,locale="en",presentation={}){
 const lines=["SautiLink Cloud Engine",""];
 if(command==="subdomains"){
  lines.push(tr(locale,"Subdomain Finder","Utafutaji wa subdomains"),clean(data.domain),"");
  field(lines,tr(locale,"Discovered","Zilizogunduliwa"),data.discovered);
  field(lines,"Wildcard patterns",(data.wildcards||[]).length);
  if(data.incomplete)lines.push(tr(locale,"Partial coverage: some sources could not complete.","Matokeo ya sehemu: baadhi ya vyanzo havikukamilika."));
  const names=Array.isArray(data.names)?data.names:[];
  const max=presentation.reportDetail==="detailed"?50:24;
  for(const r of names.slice(0,max))lines.push("• "+clean(r.name)+(r.ipv4?.length?" · "+clean(r.ipv4.join(", ")):""));
  if(names.length>max||data.truncated)lines.push(tr(locale,"Open the web tool for more results.","Fungua web tool kwa matokeo zaidi."));
  if(!names.length)lines.push(tr(locale,"No names returned. This does not prove there are no subdomains.","Hakuna majina yaliyorudishwa. Haimaanishi hakuna subdomains."));
  lines.push("",tr(locale,"Discovery sources","Vyanzo"));
  for(const s of (data.sources||[]).slice(0,8))lines.push(clean(s.name)+": "+clean(s.status)+(typeof s.count==="number"?" ("+s.count+")":""));
  lines.push("",tr(locale,"Certificates may be historical. Use /subcheck domain hostname, /ipinfo IP or /whois domain.","Certificates zinaweza kuwa za zamani. Tumia /subcheck domain hostname, /ipinfo IP au /whois domain."));
 }else if(command==="subcheck"){
  lines.push("HTTP / HTTPS",clean(data.name),"");
  for(const r of data.responses||[]){
   lines.push(clean(r.scheme).toUpperCase()+" · "+(r.status??tr(locale,"No response","Hakuna response")));
   fields(lines,[["Method",r.method],["Redirect",r.location],["Response time",r.ms==null?null:r.ms+" ms"],["Error",r.error]]);
  }
  lines.push("",tr(locale,"First response; redirects are not followed.","Response ya kwanza; redirects hazifuatwi."));
 }else if(command==="whois"){
  lines.push("WHOIS / RDAP",clean(data.query),"");registration(lines,data,locale);
  lines.push("",tr(locale,"Subdomains usually share their parent domain registration.","Subdomains kwa kawaida hutumia usajili wa domain kuu."));
 }else if(command==="ipinfo"){
  lines.push("IP Information",clean(data.ip),"");fields(lines,[["Version",data.version],["Reverse DNS",data.ptr]]);
  for(const n of data.networks||[]){lines.push("",clean(n.asn));fields(lines,[["Operator",n.name],["BGP prefix",n.prefix],["Registry country",n.country],["Registry",n.registry]]);}
  if(data.location?.status==="available"){fields(lines,[["Approximate country",data.location.country],["Continent",data.location.continent]]);lines.push("Geolocation: IPinfo");}
  else lines.push(tr(locale,"IP geolocation unavailable; registry country is not physical location.","Geolocation haipatikani; nchi ya usajili si location halisi."));
  registration(lines,data.registration,locale);
 }else if(command==="asn"||command==="hosting"){
  lines.push(command==="asn"?"ASN Lookup":"Hosting Provider Detector",clean(data.query),"");
  for(const n of (data.networks||[]).slice(0,12)){lines.push(clean(n.asn));fields(lines,[["Operator",n.name],["IP",n.ip],["BGP prefix",n.prefix],["Registry country",n.country],["Registry",n.registry],["Allocation",n.allocated]]);}
  if(!data.networks?.length)lines.push(tr(locale,"No BGP mapping returned.","Hakuna BGP mapping iliyorudishwa."));
  lines.push("",tr(locale,"Visible operator may be a CDN or transit provider, not the origin host.","Network operator anaweza kuwa CDN au transit provider, si hosting halisi."));
 }else{
  lines.push(command==="cloudflare"?"Cloudflare Detector":command.toUpperCase()+" Detector",clean(data.query),"");fields(lines,[["HTTP status",data.status],["Final URL",data.finalUrl]]);
  for(const r of data.providers||[])lines.push("• "+clean(r.provider)+" — "+clean((r.evidence||[]).join(", ")));
  if(!data.providers?.length)lines.push(tr(locale,"No recognizable signals; result is inconclusive.","Hakuna dalili zinazotambulika; matokeo hayatoshi kuthibitisha."));
  lines.push("",tr(locale,"Passive evidence is indicative, not proof of a configuration.","Dalili za response ni ushahidi wa awali, si uthibitisho wa configuration."));
 }
 return truncate(lines.join("\n"),3800);
}
export async function handleNetworkCommand(command,arg,base,locale,presentation={}){
 const usage=tr(locale,"Usage","Matumizi")+": "+(getCommandMeta(command)?.usage||"/"+command);
 const raw=String(arg||"").trim();if(!raw)return {text:usage};
 let path,query,route=command,webQuery={query:raw};
 try{
  if(command==="subdomains"||command==="whois"){
   const domain=domainInput(raw);
   path=command==="subdomains"?"/api/subdomains":"/api/subdomain-details";
   query=command==="subdomains"?{domain}:{mode:"whois",target:domain};
   route="subdomains";webQuery={domain};
  }else if(command==="subcheck"){
   const parts=raw.split(/\s+/);if(parts.length!==2)throw Error("Invalid hostname");
   const domain=domainInput(parts[0]),name=scopedName(parts[1],domain);if(!name)throw Error("Invalid hostname");
   path="/api/subdomain-details";query={mode:"http",domain,target:name};route="subdomains";webQuery={domain};
  }else if(command==="ipinfo"){
   const ip=preparePublicIp(raw);if(ip.error)throw Error("Invalid IP");
   path="/api/subdomain-details";query={mode:"ip",target:ip.ip};route="ip";webQuery={query:ip.ip};
  }else{
   path="/api/roadmap";
   if(["cdn","waf","cloudflare"].includes(command)){const n=normalizeUrlArg(raw);if(!n.ok)throw Error("Invalid URL");query={mode:command,query:n.url};}
   else query={mode:command,query:raw};
  }
 }catch{return {text:usage};}
 const result=await callCloudEngine(base,path,query,{timeoutMs:command==="subdomains"?65000:30000});
 const url=new URL("/tools/"+route,"https://cloudengine.sautilink.com");for(const [k,v] of Object.entries(webQuery))url.searchParams.set(k,v);
 const reply_markup={inline_keyboard:[[{text:tr(locale,"Open web tool","Fungua web tool"),url:url.toString()}],[{text:tr(locale,"More tools","Zana zaidi"),callback_data:"menu:infrastructure"}]]};
 if(!result.ok)return {text:formatEngineError(result.error,locale),reply_markup};
 return {text:formatNetworkResult(command,result.data||{},locale,presentation),slow:true,reply_markup};
}
