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
