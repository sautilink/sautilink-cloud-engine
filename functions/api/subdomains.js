import {discoverSubdomains,verifySubdomains} from "../../src/tools/subdomains/index.js";
import {success,error,corsPreflight,methodNotAllowed} from "../../src/utils/response.js";
import {getRequestId,guardRequestSize} from "../../src/utils/request.js";
export async function onRequest({request}){
 const options={request,requestId:getRequestId(request)};
 if(request.method==="OPTIONS")return corsPreflight(request);
 if(request.method!=="GET")return methodNotAllowed(["GET","OPTIONS"],options);
 const g=guardRequestSize(request);if(!g.ok)return error(g.code,g.message,400,options);
 const u=new URL(request.url),domain=u.searchParams.get("domain"),mode=u.searchParams.get("mode")||"discover";
 try{
  if(!["discover","verify"].includes(mode))return error("INVALID_MODE","Unknown lookup mode.",400,options);
  const data=mode==="verify"?{records:await verifySubdomains(domain,u.searchParams.getAll("name"))}:await discoverSubdomains(domain);
  return success(data,200,{...options,cacheControl:mode==="discover"&&!data.incomplete&&data.discovered>0?"public, max-age=120":"no-store"});
 }catch(e){return error(e.code||"INTERNAL_ERROR",e.code?e.message:"Unable to complete the lookup.",e.httpStatus||500,options);}
}
