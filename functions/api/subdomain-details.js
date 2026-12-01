import {checkSubdomain,ipDetails,registrationLookup} from "../../src/tools/subdomain-details/index.js";
import {success,error,corsPreflight,methodNotAllowed} from "../../src/utils/response.js";
import {getRequestId,guardRequestSize} from "../../src/utils/request.js";
export async function onRequest({request,env}){
 const options={request,requestId:getRequestId(request)};
 if(request.method==="OPTIONS")return corsPreflight(request);
 if(request.method!=="GET")return methodNotAllowed(["GET","OPTIONS"],options);
 const g=guardRequestSize(request);if(!g.ok)return error(g.code,g.message,400,options);
 const u=new URL(request.url),mode=u.searchParams.get("mode"),target=u.searchParams.get("target");
 try{
  let data;
  if(mode==="http")data=await checkSubdomain(u.searchParams.get("domain"),target);
  else if(mode==="ip")data=await ipDetails(target,env||{});
  else if(mode==="whois")data=await registrationLookup(target,"domain");
  else return error("INVALID_MODE","Unknown lookup mode.",400,options);
  return success(data,200,{...options,cacheControl:"no-store"});
 }catch(e){return error(e.code||"UPSTREAM_ERROR",e.code?e.message:"The registration or lookup provider is unavailable.",e.httpStatus||502,options);}
}
