const $=id=>document.getElementById(id);
const form=$("subdomain-form"),target=$("subdomain-input"),submit=$("subdomain-submit"),cancel=$("subdomain-cancel"),status=$("subdomain-status"),error=$("subdomain-error"),results=$("subdomain-results"),filter=$("subdomain-filter"),kind=$("subdomain-kind"),table=$("subdomain-rows"),more=$("subdomain-more"),exportBtn=$("subdomain-export");
let report=null,controller=null,rows=[],running=false;
function el(tag,text,cls){const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;}
function message(e){error.textContent=e;error.hidden=!e;}
function busy(value){running=value;submit.disabled=value;cancel.hidden=!value;more.disabled=value;}
function progress(text){status.textContent=text;status.hidden=false;}
async function request(params,signal){
 const response=await fetch("/api/subdomains?"+params,{signal});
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
 $("subdomain-note").textContent=report.note+(report.truncated?" Showing the first "+rows.length+" of "+report.discovered+" discovered names.":"");
 const sourceList=$("subdomain-sources");sourceList.replaceChildren(...report.sources.map(s=>el("li",s.name+" — "+(s.status==="ok"?"Queried":"Unavailable")+(s.note?" · "+s.note:""))));
 const wild=$("subdomain-wildcards");wild.replaceChildren(...report.wildcards.map(n=>el("li",n)));$("subdomain-wildcard-section").hidden=!report.wildcards.length;
 const q=filter.value.toLowerCase().trim(),state=kind.value;
 const selected=rows.filter(r=>r.name.includes(q)&&(state==="all"||r.status===state));
 table.replaceChildren(...selected.map(r=>{
  const tr=el("tr");
  for(const v of [r.name,(labels[r.status]||r.status)+(r.partial?" · partial":""),[...(r.ipv4||[]),...(r.ipv6||[])].join(", ")||"—",(r.cname||[]).join(", ")||"—",r.sources.join(", "),r.lastCertificate||"—"])tr.append(el("td",v));
  return tr;
 }));
 $("subdomain-empty").hidden=selected.length>0;
 more.hidden=!rows.some(r=>r.status==="pending");
 exportBtn.disabled=rows.length===0;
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
  progress("Discovery complete. "+report.discovered+" distinct names found.");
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
 const csv=[["Subdomain","DNS status","IPv4","IPv6","CNAME","Sources","Last certificate"],...rows.map(r=>[r.name,r.status,(r.ipv4||[]).join(" "),(r.ipv6||[]).join(" "),(r.cname||[]).join(" "),r.sources.join("; "),r.lastCertificate||""])].map(r=>r.map(quote).join(",")).join("\r\n");
 const url=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));const a=el("a");a.href=url;a.download=report.domain+"-subdomains.csv";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
});
const initial=new URLSearchParams(location.search).get("domain");if(initial)target.value=initial;
