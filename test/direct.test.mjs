import test from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { McpClient } from "../relay.mjs";
import { createDirectServer } from "../direct.mjs";
const HERE = dirname(fileURLToPath(import.meta.url));
const KEY = "test-key-at-least-24-characters-long";
async function setup(allowWrite=false){
  const mcp = new McpClient({command: process.execPath, args:[join(HERE,"..","fixtures","mock-mcp.mjs")], log:{log(){},error(){}}});
  const server = createDirectServer({mcp, apiKey:KEY, allowWrite, log:{log(){},error(){}}});
  await new Promise(r=>server.listen(0,"127.0.0.1",r));
  return {mcp, server, base:`http://127.0.0.1:${server.address().port}`};
}
async function rpc(base, method, params, key=KEY){
  const r = await fetch(base+"/mcp",{method:"POST",headers:{"content-type":"application/json",authorization:`Bearer ${key}`},body:JSON.stringify({jsonrpc:"2.0",id:1,method,params})});
  return {status:r.status, body: await r.json().catch(()=>null)};
}
test("direct: health, auth, read-only list/call, write denied", async () => {
  const {mcp,server,base}=await setup(false);
  try{
    assert.equal((await fetch(base+"/health")).status,200);
    assert.equal((await rpc(base,"tools/list",{},"wrong")).status,401);
    const list=await rpc(base,"tools/list",{});
    assert.deepEqual(list.body.result.tools.map(t=>t.name),["list_roblox_studios","search_game_tree","screen_capture"]);
    const call=await rpc(base,"tools/call",{name:"list_roblox_studios",arguments:{}});
    assert.match(call.body.result.content[0].text,/mock result/);
    const write=await rpc(base,"tools/call",{name:"execute_luau",arguments:{code:"print(1)"}});
    assert.match(write.body.error.message,/disabled/);
    const denied=await rpc(base,"tools/call",{name:"evil_tool",arguments:{}});
    assert.match(denied.body.error.message,/allowlist/);
  } finally { server.close(); mcp.close(); }
});
test("direct: write allowed only when explicitly enabled", async () => {
  const {mcp,server,base}=await setup(true);
  try{
    const list=await rpc(base,"tools/list",{});
    assert.ok(list.body.result.tools.some(t=>t.name==="execute_luau"));
    const write=await rpc(base,"tools/call",{name:"execute_luau",arguments:{code:"print(1)"}});
    assert.match(write.body.result.content[0].text,/mock result for execute_luau/);
  } finally { server.close(); mcp.close(); }
});
