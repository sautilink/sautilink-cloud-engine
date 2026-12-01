import { discoverSubdomains } from "../src/tools/subdomains/index.js";
const domain="sautilink.com";
async function observe(label,url,accept){
 try{
  const r=await fetch(url,{headers:{Accept:accept},signal:AbortSignal.timeout(15000)});
  const data=await r.json();
  const out={http:r.status, dnsStatus:data.Status, answerCount:data.Answer?.length, ctRecords:Array.isArray(data)?data.length:undefined, discovery:data.data?{count:data.data.discovered,sources:data.data.sources}:undefined};
  console.log(label,JSON.stringify(out));
 }catch(e){console.log(label,e.name,e.message);}
}
await Promise.all([
 observe("Cloudflare DNS", "https://cloudflare-dns.com/dns-query?name=app.sautilink.com&type=1","application/dns-json"),
 observe("Google DNS", "https://dns.google/resolve?name=app.sautilink.com&type=1","application/json"),
 observe("Wildcard baseline", "https://dns.google/resolve?name=ce-smoke-"+crypto.randomUUID()+".sautilink.com&type=1","application/json"),
 observe("crt.sh", "https://crt.sh/?q=%25.sautilink.com&output=json","application/json"),
 observe("Cert Spotter", "https://api.certspotter.com/v1/issuances?domain=sautilink.com&include_subdomains=true&expand=dns_names","application/json"),
 observe("Production API", "https://cloudengine.sautilink.com/api/subdomains?domain=sautilink.com&smoke="+Date.now(),"application/json")
]);
const r=await discoverSubdomains(domain);
console.log("Source module live",JSON.stringify({discovered:r.discovered,sources:r.sources,wildcardDns:r.wildcardDns}));
if(!r.discovered)throw Error("No names discovered in live smoke test");

for(let i=0;i<8;i++){
 try{
  const response=await fetch("https://cloudengine.sautilink.com/api/subdomains?domain=sautilink.com&smoke="+Date.now(),{signal:AbortSignal.timeout(50000)});
  const body=await response.json();
  const data=body.data;
  console.log("Production verification",JSON.stringify({revision:data?.revision,count:data?.discovered,sources:data?.sources}));
  if(data?.revision==="subdomain-runtime-v5"&&data.discovered>0){console.log("Production lookup verified");process.exit(0);}
 }catch(e){console.log("Production verification attempt",e.name);}
 if(i<7)await new Promise(resolve=>setTimeout(resolve,7000));
}
throw Error("Production fix not verified");
