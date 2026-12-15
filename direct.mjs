#!/usr/bin/env node
// Direct Muse -> Roblox Studio MCP relay (no MuseOS).
// Binds localhost only; expose it through ONE stable authenticated tunnel
// (Cloudflare Tunnel subdomain or ngrok static domain). Bearer key required
// on /mcp. Write/risky tools are denied unless DIRECT_ALLOW_WRITE=true, in
// which case Muse must still ask Ahmad in chat before calling them.
import { createServer } from "node:http";
import { timingSafeEqual, randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";
import { McpClient, classifyTool, loadConfig, loadEnvFile, safeText, VERSION } from "./relay.mjs";

const MAX_BODY = 1024 * 1024;
function eq(a, b) {
  const x = Buffer.from(String(a || "")), y = Buffer.from(String(b || ""));
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}
export function createDirectServer({ mcp, apiKey, allowWrite = false, allowScreenCapture = true, log = console }) {
  if (!apiKey || apiKey.length < 24) throw new Error("DIRECT_API_KEY must be at least 24 chars. Generate: node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\"");
  const send = (res, status, obj) => { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(obj)); };
  const rpcError = (res, id, code, message) => send(res, 200, { jsonrpc: "2.0", id: id ?? null, error: { code, message: safeText(message, 2000) } });
  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://localhost");
      if (req.method === "GET" && url.pathname === "/health") return send(res, 200, { ok: true, service: "roblox-studio-direct", version: VERSION, writeEnabled: !!allowWrite });
      if (url.pathname !== "/mcp") return send(res, 404, { error: "not found" });
      if (req.method !== "POST") return send(res, 405, { error: "POST only" });
      const auth = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || "")?.[1];
      if (!eq(auth, apiKey)) return send(res, 401, { error: "unauthorized" });
      let body = "", size = 0;
      for await (const chunk of req) { size += chunk.length; if (size > MAX_BODY) return send(res, 413, { error: "body too large" }); body += chunk; }
      let msg; try { msg = JSON.parse(body); } catch { return rpcError(res, null, -32700, "parse error"); }
      const { id, method, params } = msg || {};
      if (method === "initialize") return send(res, 200, { jsonrpc: "2.0", id, result: { protocolVersion: params?.protocolVersion || "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "roblox-studio-direct", version: VERSION } } });
      if (typeof method === "string" && method.startsWith("notifications/")) { res.writeHead(202); return res.end(); }
      if (method === "ping") return send(res, 200, { jsonrpc: "2.0", id, result: {} });
      if (method === "tools/list") {
        const tools = (await mcp.listTools()).filter(t => classifyTool(t.name) !== "denied" && (allowScreenCapture || t.name !== "screen_capture") && (allowWrite || classifyTool(t.name) === "read"));
        return send(res, 200, { jsonrpc: "2.0", id, result: { tools } });
      }
      if (method === "tools/call") {
        const name = params?.name, args = params?.arguments ?? {};
        const cls = classifyTool(name);
        if (cls === "denied") return rpcError(res, id, -32602, `Tool "${name}" is not on the allowlist and was denied.`);
        if (name === "screen_capture" && !allowScreenCapture) return rpcError(res, id, -32602, "screen_capture is switched off on this PC (ALLOW_SCREEN_CAPTURE=false).");
        if (cls === "approval" && !allowWrite) return rpcError(res, id, -32602, `Write tool "${name}" is disabled. Set DIRECT_ALLOW_WRITE=true on the PC only after Ahmad approves in chat.`);
        if (!args || typeof args !== "object" || Array.isArray(args)) return rpcError(res, id, -32602, "arguments must be an object");
        log.log(`[direct] tools/call ${name} (${cls})`);
        const result = await mcp.callTool(name, args);
        return send(res, 200, { jsonrpc: "2.0", id, result });
      }
      return rpcError(res, id, -32601, `Method not supported: ${method}`);
    } catch (err) { log.error(`[direct] ${safeText(err?.message || err, 500)}`); if (!res.headersSent) send(res, 500, { error: safeText(err?.message || "internal error", 500) }); }
  });
}
export async function runDirect(env = process.env, log = console) {
  loadEnvFile(undefined, env);
  const cfg = loadConfig(env);
  const mcp = new McpClient({ command: cfg.studioCommand, args: cfg.studioArgs, toolTimeoutMs: cfg.toolTimeoutMs, log });
  const port = Number.parseInt(env.DIRECT_PORT || "8766", 10);
  const server = createDirectServer({ mcp, apiKey: env.DIRECT_API_KEY, allowWrite: /^true$/i.test(env.DIRECT_ALLOW_WRITE || ""), allowScreenCapture: cfg.allowScreenCapture, log });
  await new Promise(r => server.listen(port, "127.0.0.1", r));
  log.log(`Roblox Studio direct relay: http://127.0.0.1:${port}/mcp (localhost only; put your tunnel in front)`);
  log.log(`Write tools: ${/^true$/i.test(env.DIRECT_ALLOW_WRITE || "") ? "ENABLED (Muse must ask in chat first)" : "disabled"}`);
  return { server, mcp };
}
if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  if (process.argv.includes("--gen-key")) { console.log(randomBytes(32).toString("hex")); process.exit(0); }
  runDirect().catch(e => { console.error(safeText(e.message, 1000)); process.exit(1); });
}
