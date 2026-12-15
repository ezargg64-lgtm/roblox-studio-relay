#!/usr/bin/env node
// Mock Roblox Studio MCP stdio server for tests. No network, no Studio.
import { createInterface } from "node:readline";

const TOOLS = [
  { name: "list_roblox_studios", description: "List open Studio instances", inputSchema: { type: "object" } },
  { name: "search_game_tree", description: "Search the game tree", inputSchema: { type: "object" } },
  { name: "execute_luau", description: "Run Luau code", inputSchema: { type: "object" } },
  { name: "screen_capture", description: "Capture the Studio viewport", inputSchema: { type: "object" } },
  { name: "save_place", description: "Save the place", inputSchema: { type: "object" } },
  { name: "open_cloud_invoke", description: "Open Cloud call", inputSchema: { type: "object" } },
  { name: "create_skill", description: "Create a skill", inputSchema: { type: "object" } },
  { name: "start_stop_play", description: "Start or stop play", inputSchema: { type: "object" } },
  { name: "user_keyboard_input", description: "Keyboard input", inputSchema: { type: "object" } },
];

const send = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`);
process.stderr.write("mock-mcp ready\n");

const rl = createInterface({ input: process.stdin });
rl.on("line", (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  // Replies to our server->client requests (e.g. method-not-found): ignore.
  if (msg.id === "srv-1") return;
  if (msg.method === "initialize") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "mock-studio-mcp", version: "0.0.0" },
      },
    });
    // Exercise client handling of notifications + unknown server requests.
    send({ jsonrpc: "2.0", method: "notifications/message", params: { level: "info", data: "hello" } });
    send({ jsonrpc: "2.0", id: "srv-1", method: "roots/list", params: {} });
  } else if (msg.method === "tools/list") {
    send({ jsonrpc: "2.0", id: msg.id, result: { tools: TOOLS } });
  } else if (msg.method === "tools/call") {
    const { name, arguments: args } = msg.params ?? {};
    if (!TOOLS.some((t) => t.name === name)) {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: { isError: true, content: [{ type: "text", text: `unknown tool ${name}` }] },
      });
      return;
    }
    if (name === "screen_capture") {
      // Deterministic 20000-byte payload: base64 is ~26668 chars, so the
      // relay must split it into several ROBLOX_IMAGE_CHUNK events.
      const bytes = Buffer.alloc(20000);
      for (let i = 0; i < bytes.length; i++) bytes[i] = i % 251;
      send({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          content: [
            { type: "text", text: "mock capture" },
            { type: "image", mimeType: "image/png", data: bytes.toString("base64") },
          ],
        },
      });
      return;
    }
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: {
        content: [
          {
            type: "text",
            text: `mock result for ${name} args=${JSON.stringify(args ?? {})}`,
          },
        ],
      },
    });
  } else if (msg.id !== undefined && msg.method) {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      error: { code: -32601, message: `unknown method ${msg.method}` },
    });
  }
  // notifications/initialized etc.: no reply.
});
