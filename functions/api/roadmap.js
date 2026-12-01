import { runRoadmap } from "../../src/tools/roadmap/index.js";
import { success,error,corsPreflight,methodNotAllowed } from "../../src/utils/response.js";
import { getRequestId,guardRequestSize } from "../../src/utils/request.js";
export async function onRequest({request}){
 const options={request,requestId:getRequestId(request)};
 if(request.method==="OPTIONS")return corsPreflight(request);
 if(request.method!=="GET")return methodNotAllowed(["GET","OPTIONS"],options);
 const g=guardRequestSize(request);if(!g.ok)return error(g.code,g.message,400,options);
 const u=new URL(request.url);
 try{return success(await runRoadmap(u.searchParams.get("mode"),u.searchParams.get("query")),200,{...options,cacheControl:"no-store"});}
 catch(e){return error(e.code||"INTERNAL_ERROR",e.code?e.message:"Unable to complete the check.",e.httpStatus||(e.code==="DNS_RESOLVER_ERROR"?502:e.code?400:500),options);}
}
