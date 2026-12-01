const form=document.getElementById("infra-form"), input=document.getElementById("infra-input"), button=document.getElementById("infra-submit"), status=document.getElementById("infra-status"), error=document.getElementById("infra-error"), results=document.getElementById("infra-results"), mode=document.body.dataset.roadmapMode;
function el(tag,text,cls){const e=document.createElement(tag);if(text!=null)e.textContent=text;if(cls)e.className=cls;return e;}
function card(title,rows){const a=el("article",null,"infra-card");a.append(el("h2",title));const dl=el("dl",null,"roadmap-grid");for(const [k,v] of rows){dl.append(el("dt",k),el("dd",v==null||v===""?"Not observed":String(v)));}a.append(dl);return a;}
function render(data){
 results.replaceChildren(card("Check summary",[["Target",data.query],["Final URL",data.finalUrl],["HTTP status",data.status],["Source",data.source]].filter(([k,v])=>v!=null)));
 if(Array.isArray(data.providers)){
  if(!data.providers.length)results.append(card("No recognizable signals",[["Result","Inconclusive — absence is not proof."]]));
  for(const p of data.providers)results.append(card(p.provider,[["Observed signals",p.evidence.join(", ")]]));
 }else{
  if(!data.networks?.length)results.append(card("No BGP mapping returned",[["Public addresses",(data.addresses||[]).join(", ")||"None returned"]]));
  for(const n of data.networks||[])results.append(card(n.asn,[["Network operator",n.name||"Not observed"],["IP",n.ip],["BGP prefix",n.prefix],["Registry country",n.country],["Registry",n.registry],["Allocation date",n.allocated]].filter(([k,v])=>v!=null)));
 }
 if(data.note)results.append(el("p",data.note,"field-hint"));results.hidden=false;
}
form.addEventListener("submit",async e=>{
 e.preventDefault();const query=input.value.trim();if(!query){error.textContent="Enter a target.";error.hidden=false;return;}
 button.disabled=true;error.hidden=true;results.hidden=true;status.hidden=false;status.textContent="Checking public records…";
 const controller=new AbortController(), timeout=setTimeout(()=>controller.abort(),35000);
 try{const res=await fetch("/api/roadmap?"+new URLSearchParams({mode,query}),{signal:controller.signal});const body=await res.json();if(!res.ok||!body.success)throw new Error(body.error?.message||"Check failed.");render(body.data);status.textContent="Check complete.";}
 catch(e){error.textContent=e.name==="AbortError"?"The check timed out. Try again.":e.message;error.hidden=false;status.hidden=true;}
 finally{clearTimeout(timeout);button.disabled=false;}
});
const initial=new URLSearchParams(location.search).get("query");if(initial)input.value=initial;
