import test from "node:test";
import assert from "node:assert/strict";
import {onRequest} from "../functions/api/account/[[path]].js";
const root="https://cloudengine.sautilink.com";
const user={id:"12345678-1234-4234-8234-123456789012",email:"member@example.com",email_confirmed_at:"2026-01-01"};
const session={access_token:"test-access",refresh_token:"test-refresh",expires_in:3600,user};
function context(route,method="GET",body,cookie){
 return {request:new Request(root+"/api/account/"+route,{method,headers:{Origin:root,...(cookie?{Cookie:cookie}:{}),...(body?{"Content-Type":"application/json"}:{})},body:body?JSON.stringify(body):undefined}),params:{path:route.split("/")},env:{}};
}
test("shared identity gates login, sessions and registration endpoints",async()=>{
 const original=globalThis.fetch;
 let member=true,anonymous=false,calls=[],mismatch=false;
 globalThis.fetch=async(url,init={})=>{
  const u=new URL(url);calls.push(u.pathname+u.search);
  if(u.pathname.endsWith("/token"))return Response.json(session);
  if(u.pathname.endsWith("/sautilink-username-login"))return Response.json({ok:true,data:{session}});
  if(u.pathname.endsWith("/user"))return Response.json({...user,is_anonymous:anonymous});
  if(u.pathname.endsWith("/account_profiles"))return Response.json([{id:user.id,username:"old",full_name:"Old name"}]);
  if(u.pathname.endsWith("/social_profiles"))return Response.json(member?[{id:mismatch?"different":user.id,username:"member",display_name:"Platform name"}]:[]);
  if(u.pathname.endsWith("/logout"))return new Response(null,{status:204});
  throw Error("Unexpected request");
 };
 try{
  let r=await onRequest(context("login","POST",{identifier:"member@example.com",password:"test-password"}));
  assert.equal(r.status,200);assert.match(r.headers.get("set-cookie"),/HttpOnly; Secure; SameSite=Lax/);
  r=await onRequest(context("login","POST",{identifier:"@member",password:"test-password"}));assert.equal(r.status,200);
  assert.ok(calls.some(x=>x.includes("sautilink-username-login")));
  r=await onRequest(context("profile","GET",undefined,"sl_ce_access=test-access"));
  assert.equal((await r.json()).data.profile.full_name,"Platform name");
  r=await onRequest(context("profile","PATCH",{username:"different"},"sl_ce_access=test-access"));assert.equal(r.status,400);
  member=false;
  r=await onRequest(context("login","POST",{identifier:"member@example.com",password:"test-password"}));assert.equal(r.status,403);assert.equal(r.headers.has("set-cookie"),false);
  r=await onRequest(context("me","GET",undefined,"sl_ce_access=test-access"));assert.equal(r.status,403);
  member=true;
  r=await onRequest(context("me","GET",undefined,"sl_ce_refresh=test-refresh"));
  assert.equal(r.status,200);assert.match(r.headers.get("set-cookie"),/sl_ce_access/);
  mismatch=true;
  r=await onRequest(context("login","POST",{identifier:"member@example.com",password:"test-password"}));assert.equal(r.status,403);
  mismatch=false;anonymous=true;
  r=await onRequest(context("login","POST",{identifier:"member@example.com",password:"test-password"}));assert.equal(r.status,401);
  for(const route of ["signup","verify","resend","profile/setup"]){r=await onRequest(context(route,"POST",{}));assert.equal(r.status,410);}
  assert.ok(calls.some(x=>x.endsWith("/logout?scope=local")));
 }finally{globalThis.fetch=original;}
});
