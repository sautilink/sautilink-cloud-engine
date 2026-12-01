import test from "node:test";
import assert from "node:assert/strict";
import {handleNetworkCommand,formatNetworkResult,NETWORK_COMMANDS} from "../src/telegram/network_commands.js";
import {getCommandMeta,formatHelpFromRegistry} from "../src/telegram/registry.js";
import {infrastructureMenuKeyboard,toolPrompt} from "../src/telegram/menu.js";
import {parseCallbackAction} from "../src/telegram/normalize.js";
import {isExpensiveCommand} from "../src/telegram/cooldown.js";
test("network tools registered in menus, help, and usage guards",()=>{
 for(const n of NETWORK_COMMANDS){
  assert.equal(getCommandMeta(n).cost,"expensive");
  assert.ok(isExpensiveCommand(n));assert.ok(toolPrompt(n,"sw"));
  assert.equal(parseCallbackAction("tool:"+n),"tool:"+n);
  assert.ok(infrastructureMenuKeyboard("en").inline_keyboard.flat().some(b=>b.callback_data==="tool:"+n));
  assert.ok(formatHelpFromRegistry("en").includes("/"+n));
 }
});
test("subdomains uses shared API, shows partial results and web link",async()=>{
 const saved=globalThis.fetch;
 globalThis.fetch=async url=>{assert.match(url,/\/api\/subdomains\?domain=example.com/);return Response.json({success:true,data:{domain:"example.com",discovered:1,names:[{name:"www.example.com"}],incomplete:true}});};
 try{const r=await handleNetworkCommand("subdomains","example.com","https://engine.example","en");assert.match(r.text,/www.example.com/);assert.match(r.text,/Partial coverage/);assert.match(r.reply_markup.inline_keyboard[0][0].url,/tools\/subdomains\?domain=example.com/);}
 finally{globalThis.fetch=saved;}
});
test("HTTP status preserves initial redirect and IP geography caveat",()=>{
 assert.match(formatNetworkResult("subcheck",{name:"a.example.com",responses:[{scheme:"https",status:204},{scheme:"http",status:301}]}),/HTTP · 301/);
 assert.match(formatNetworkResult("ipinfo",{ip:"8.8.8.8",location:{status:"not-configured"}}),/not physical location/);
});
test("subcheck refuses unrelated hostname and private IP info is rejected",async()=>{
 const a=await handleNetworkCommand("subcheck","example.com other.net","https://engine.example","en");
 assert.match(a.text,/Usage/);
 const b=await handleNetworkCommand("ipinfo","127.0.0.1","https://engine.example","en");assert.match(b.text,/Usage/);
});
