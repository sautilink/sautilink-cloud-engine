const $=id=>document.getElementById(id);
const form=$("subdomain-form"),target=$("subdomain-input"),submit=$("subdomain-submit"),cancel=$("subdomain-cancel"),status=$("subdomain-status"),error=$("subdomain-error"),results=$("subdomain-results"),filter=$("subdomain-filter"),kind=$("subdomain-kind"),table=$("subdomain-rows"),more=$("subdomain-more"),exportBtn=$("subdomain-export");
let report=null,controller=null,rows=[],running=false;
function el(tag,text,cls){const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;}
function message(e){error.textContent=e;error.hidden=!e;}
function busy(value){running=value;submit.disabled=value;cancel.hidden=!value;more.disabled=value;}
function progress(text){status.textContent=text;status.hidden=false;}
async function request(params,signal){
 const response=await fetch("/api/subdomains?"+params,{signal,cache:"no-store"});
 const body=await response.json();
 if(!response.ok||!body.success)throw Error(body.error?.message||"Lookup failed.");
 return body.data;
}
const labels={pending:"Not verified",resolved:"DNS resolved",nxdomain:"NXDOMAIN","no-public-record":"No public record",inconclusive:"Inconclusive"};
function render(){
 const verified=rows.filter(r=>r.status!=="pending").length;
 $("subdomain-count").textContent=report.discovered;
 $("subdomain-verified").textContent=verified+" / "+rows.length;
 $("subdomain-resolved").textContent=rows.filter(r=>r.status==="resolved").length;
 $("subdomain-wildcards-count").textContent=report.wildcards.length;
 $("subdomain-note").textContent=report.note+(report.incomplete?" Some discovery sources were unavailable or incomplete.":"")+(report.wildcardDns?" Wildcard DNS was observed.":"")+(report.truncated?" Showing the first "+rows.length+" of "+report.discovered+" discovered names.":"");
 const sourceList=$("subdomain-sources");sourceList.replaceChildren(...report.sources.map(s=>el("li",s.name+" — "+(s.status==="ok"?"Queried":s.status==="partial"?"Partial":"Unavailable")+(typeof s.count==="number"?" · "+s.count+" names":"")+(s.note?" · "+s.note:""))));
 const wild=$("subdomain-wildcards");wild.replaceChildren(...report.wildcards.map(n=>el("li",n)));$("subdomain-wildcard-section").hidden=!report.wildcards.length;
 const q=filter.value.toLowerCase().trim(),state=kind.value;
 const selected=rows.filter(r=>r.name.includes(q)&&(state==="all"||r.status===state));
 table.replaceChildren(...selected.map(r=>{
  const tr=el("tr"),nameCell=el("td",r.name),httpCell=el("td"),ipCell=el("td"),whoisCell=el("td");
  const check=action("Check",()=>checkHttp(r.name,report.domain));check.setAttribute("aria-label","Check HTTP for "+r.name);
  httpCell.append(check);
  if(r.http?.responses){const wrap=el("div",null,"subdomain-http-summary");for(const h of r.http.responses){const tag=el("span",h.scheme.toUpperCase()+" "+(h.status??"—"),"subdomain-http-code");tag.dataset.range=h.status?String(Math.floor(h.status/100)):"unknown";wrap.append(tag);}httpCell.append(wrap);}
  const ips=[...new Set([...(r.ipv4||[]),...(r.ipv6||[])])];
  if(!ips.length)ipCell.textContent="—";
  for(const ip of ips){const b=action(ip,()=>showDetails("ip",ip),"subdomain-ip-link");b.setAttribute("aria-label","IP details for "+ip);ipCell.append(b);}
  whoisCell.append(action("WHOIS",()=>showDetails("whois",r.name)));
  tr.append(nameCell,httpCell,el("td",(labels[r.status]||r.status)+(r.partial?" · partial":"")),ipCell,el("td",(r.cname||[]).join(", ")||"—"),el("td",r.sources.join(", ")),el("td",r.lastCertificate||"—"),whoisCell);
  return tr;
 }));
 $("subdomain-empty").hidden=selected.length>0;
 more.hidden=!rows.some(r=>r.status==="pending");
 exportBtn.disabled=rows.length===0;
 clearInventoryComparison();
}
async function verify(limit){
 if(!report||running)return;
 const queue=rows.filter(r=>r.status==="pending").slice(0,limit);if(!queue.length)return;
 controller=new AbortController();busy(true);message("");
 try{
  for(let i=0;i<queue.length;i+=6){
   progress("Verifying DNS records "+Math.min(i+6,queue.length)+" of "+queue.length+"…");
   const params=new URLSearchParams({mode:"verify",domain:report.domain});
   for(const r of queue.slice(i,i+6))params.append("name",r.name);
   const data=await request(params,controller.signal);
   const byName=new Map(data.records.map(r=>[r.name,r]));
   rows=rows.map(r=>byName.has(r.name)?{...r,...byName.get(r.name)}:r);render();
  }
  progress("DNS verification complete for this batch.");
 }catch(e){progress(e.name==="AbortError"?"Verification stopped. Partial results retained.":"Verification incomplete.");if(e.name!=="AbortError")message(e.message);}
 finally{busy(false);render();}
}
form.addEventListener("submit",async e=>{
 e.preventDefault();if(running)return;
 const domain=target.value.trim().toLowerCase();if(!domain){message("Enter a domain.");return;}
 busy(true);message("");results.hidden=true;controller=new AbortController();
 let loaded=false;
 try{
  progress("Searching public certificate and DNS records…");
  report=await request(new URLSearchParams({domain}),controller.signal);
  rows=report.names.map(r=>({...r,status:"pending"}));filter.value="";kind.value="all";results.hidden=false;render();
  progress((report.incomplete?"Partial discovery. ":"Discovery finished. ")+report.discovered+" distinct names found."+(report.incomplete?" Some sources could not complete.":""));if(report.discovered===0&&report.incomplete)message("Discovery incomplete. Sources failed or returned insufficient evidence. Retry later; zero results does not establish that this domain has no subdomains.");
  loaded=true;
 }catch(e){progress(e.name==="AbortError"?"Lookup stopped.":"Lookup incomplete.");if(e.name!=="AbortError")message(e.message);}
 finally{busy(false);}
 if(loaded&&rows.length)await verify(24);
});
cancel.addEventListener("click",()=>controller?.abort());
more.addEventListener("click",()=>verify(24));
filter.addEventListener("input",render);kind.addEventListener("change",render);
exportBtn.addEventListener("click",()=>{
 if(!report)return;
 const quote=value=>'"'+String(value??"").replace(/"/g,'""')+'"';
 const csv=[["Subdomain","DNS status","IPv4","IPv6","CNAME","Sources","Last certificate","HTTPS status","HTTP status"],...rows.map(r=>[r.name,r.status,(r.ipv4||[]).join(" "),(r.ipv6||[]).join(" "),(r.cname||[]).join(" "),r.sources.join("; "),r.lastCertificate||"",r.http?.responses?.find(h=>h.scheme==="https")?.status??"",r.http?.responses?.find(h=>h.scheme==="http")?.status??""])].map(r=>r.map(quote).join(",")).join("\r\n");
 const url=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));const a=el("a");a.href=url;a.download=report.domain+"-subdomains.csv";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
});
const initial=new URLSearchParams(location.search).get("domain");if(initial)target.value=initial;

const dialog=$("subdomain-dialog"),dialogBody=$("subdomain-dialog-body"),dialogTitle=$("subdomain-dialog-title");
let detailController=null;
function action(label,handler,cls="subdomain-small-action"){const b=el("button",label,cls);b.type="button";b.addEventListener("click",handler);return b;}
function section(title,items){
 const a=el("section",null,"subdomain-detail-card");a.append(el("h3",title));const dl=el("dl",null,"subdomain-detail-grid");
 for(const [key,value] of items){if(value===undefined||value===null||value==="")continue;dl.append(el("dt",key),el("dd",Array.isArray(value)?value.join(", ")||"Not returned":String(value)));}
 if(!dl.children.length)a.append(el("p","No data returned.","subdomain-note"));else a.append(dl);dialogBody.append(a);
}
function note(text){dialogBody.append(el("p",text,"subdomain-note"));}
function registration(data){
 if(!data){note("Registration lookup unavailable.");return;}
 if(data.status!=="found"){note(data.note||"No registration data returned.");return;}
 section("Registration data",[
  ["Registry source",data.source],["Registered name / network",data.name],["Handle",data.handle],["Type",data.type],["Registry country",data.country],["Registrar",data.registrar],["IP range",data.startAddress&&data.endAddress?data.startAddress+" – "+data.endAddress:null],["Status",data.registrationStatuses],["DNSSEC",typeof data.dnssec==="boolean"?(data.dnssec?"Signed":"Not signed"):null],["Nameservers",data.nameservers],...(data.events||[]).map(e=>[e.action,e.date])
 ]);
}
async function detailsRequest(mode,target,domain,signal){
 const params=new URLSearchParams({mode,target});if(domain)params.set("domain",domain);
 const r=await fetch("/api/subdomain-details?"+params,{signal});const b=await r.json();if(!r.ok||!b.success)throw Error(b.error?.message||"Lookup failed.");return b.data;
}
function openDetails(title){
 detailController?.abort();detailController=new AbortController();dialogTitle.textContent=title;dialogBody.replaceChildren(el("p","Loading public information…","subdomain-note"));if(!dialog.open)dialog.showModal();return detailController;
}
async function checkHttp(name,domain){
 const c=openDetails(name+" · HTTP");
 try{
  const data=await detailsRequest("http",name,domain,c.signal);if(c.signal.aborted)return;
  if(report?.domain===domain){rows=rows.map(r=>r.name===name?{...r,http:data}:r);render();}
  dialogBody.replaceChildren();
  for(const h of data.responses)section(h.scheme.toUpperCase(),[["Response status",h.status??"No response"],["Method",h.method],["Redirect location",h.location],["Response time",h.ms==null?null:h.ms+" ms"],["Error",h.error]]);
  note(data.note);
 }catch(e){if(!c.signal.aborted){dialogBody.replaceChildren();note(e.message);}}
}
async function showDetails(mode,target){
 const c=openDetails(target+(mode==="ip"?" · IP details":" · WHOIS / RDAP"));
 try{
  const data=await detailsRequest(mode,target,null,c.signal);if(c.signal.aborted)return;dialogBody.replaceChildren();
  if(mode==="ip"){
   section("IP information",[["Address",data.ip],["Version","IPv"+data.version],["Reverse DNS",data.ptr]]);
   for(const n of data.networks||[])section(n.asn,[["Network operator",n.name],["BGP prefix",n.prefix],["Registry country",n.country],["Registry",n.registry],["Allocation date",n.allocated]]);
   if(!data.networks?.length)note("BGP origin information was not returned.");
   if(data.location?.status==="available"){section("Approximate IP location",[["Country",data.location.country],["Continent",data.location.continent],["ASN",data.location.asn],["Operator",data.location.operator]]);const a=el("a","Geolocation data by IPinfo");a.href="https://ipinfo.io";a.target="_blank";a.rel="noopener noreferrer";dialogBody.append(a);}
   else note("IP geolocation unavailable. Registry country below is not the physical location.");
   registration(data.registration);note(data.note);
  }else{
   registration(data);
   if(data.status!=="found"&&report?.domain&&target!==report.domain){const root=report.domain;note("Subdomains normally share the parent domain registration.");dialogBody.append(action("Check "+root+" registration",()=>showDetails("whois",root)));}
  }
 }catch(e){if(!c.signal.aborted){dialogBody.replaceChildren();note(e.message);}}
}
$("subdomain-whois").addEventListener("click",()=>{if(report)showDetails("whois",report.domain);});
$("subdomain-dialog-close").addEventListener("click",()=>dialog.close());
dialog.addEventListener("close",()=>detailController?.abort());

function clearInventoryComparison(){
 $("subdomain-inventory-summary").replaceChildren();
 $("subdomain-inventory-missing").replaceChildren();
}
$("subdomain-compare").addEventListener("click",()=>{
 clearInventoryComparison();
 const summary=$("subdomain-inventory-summary");
 if(!report){summary.textContent="Run a public lookup first.";return;}
 const domain=report.domain;
 const raw=$("subdomain-inventory").value.split(/\r?\n/).map(s=>s.trim().toLowerCase().replace(/\.$/,"")).filter(Boolean);
 const valid=n=>n.length<=253&&n.endsWith("."+domain)&&n.split(".").every(l=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(l));
 const owned=[...new Set(raw.filter(valid))].sort();
 if(!owned.length){summary.textContent="Enter full, in-scope hostnames, one per line.";return;}
 const discovered=new Set(rows.map(r=>r.name));
 const missing=owned.filter(n=>!discovered.has(n));
 summary.textContent=owned.length+" distinct inventory names; "+(owned.length-missing.length)+" matched the displayed public results; "+missing.length+" not in the displayed results. "+raw.filter(n=>!valid(n)).length+" invalid or out-of-scope lines ignored.";
 const ul=$("subdomain-inventory-missing");for(const name of missing)ul.append(el("li",name));
});
$("subdomain-inventory-clear").addEventListener("click",()=>{$("subdomain-inventory").value="";clearInventoryComparison();});
$("subdomain-inventory").addEventListener("input",clearInventoryComparison);
