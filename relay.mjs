#!/usr/bin/env node
// MuseOS -> Roblox Studio MCP relay.
//
// Runs on the same PC as Roblox Studio. It claims MuseOS tasks whose
// instructions are JSON describing one Studio MCP tool call (or a batch),
// executes them against Studio's built-in MCP server over stdio, and reports
// the result back to MuseOS. Write/risky tools require a MuseOS approval
// first unless ALLOW_WRITE_WITHOUT_APPROVAL=true.
//
// Zero dependencies. Node >= 18 (global fetch).

import { spawn } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { hostname, platform } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const VERSION = "0.1.0";
const HERE = dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------------------
// Tool classification (allowlist). Anything not listed here is denied.
// ---------------------------------------------------------------------------

export const READ_TOOLS = new Set([
  "list_roblox_studios",
  "search_game_tree",
  "inspect_instance",
  "script_search",
  "script_grep",
  "script_read",
  "get_studio_state",
  "get_console_output",
  "search_asset",
  "list_skills",
]);

// Write / risky tools. screen_capture is read-only technically, but it can
// leak whatever is on screen, so it goes through approval for privacy.
export const APPROVAL_TOOLS = new Set([
  "execute_luau",
  "multi_edit",
  "insert_asset",
  "generate_mesh",
  "generate_material",
  "generate_procedural_model",
  "start_stop_play",
  "user_keyboard_input",
  "user_mouse_input",
  "character_navigation",
  "screen_capture",
  "save_place",
  "subagent",
  "open_cloud_invoke",
  "create_skill",
]);

/** Returns "read" | "approval" | "denied". */
export function classifyTool(tool) {
  if (READ_TOOLS.has(tool)) return "read";
  if (APPROVAL_TOOLS.has(tool)) return "approval";
  return "denied";
}

// ---------------------------------------------------------------------------
// Redaction / truncation
// ---------------------------------------------------------------------------

const SECRET_PATTERNS = [
  // MuseOS agent / OAuth tokens
  /\bmuseos_[A-Za-z0-9_-]+/g,
  /\bmoat_[A-Za-z0-9_-]+/g,
  // Bearer tokens
  /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi,
  // key=value / "key": "value" style secrets
  /\b(api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|token|secret|password|passwd|authorization)\b("?\s*[:=]\s*"?)([^\s"',}]+)/gi,
  // Long opaque hex/base64 blobs that look like credentials (40+ chars)
  /\b[A-Za-z0-9+/=_-]{40,}\b/g,
];

export function redact(value) {
  let text = typeof value === "string" ? value : String(value ?? "");
  for (const pattern of SECRET_PATTERNS) {
    text = text.replace(pattern, (...args) => {
      // The key=value pattern has 3 capture groups (args: match, key, sep,
      // value, offset, string); the others have none.
      if (args.length === 6) return `${args[1]}${args[2]}[redacted]`;
      return "[redacted]";
    });
  }
  return text;
}

export function truncate(text, max = 9000) {
  const str = String(text ?? "");
  if (str.length <= max) return str;
  const note = `\n…[truncated: ${str.length - max} more chars omitted]`;
  return str.slice(0, Math.max(0, max - note.length)) + note;
}

/** Redact + truncate for anything sent back to MuseOS. */
export function safeText(value, max = 9000) {
  return truncate(redact(value), max);
}

// ---------------------------------------------------------------------------
// .env loading (manual, no dependencies)
// ---------------------------------------------------------------------------

export function parseEnv(content) {
  const out = {};
  for (const rawLine of String(content).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (key) out[key] = value;
  }
  return out;
}

export function loadEnvFile(path = join(HERE, ".env"), target = process.env) {
  if (!existsSync(path)) return {};
  const parsed = parseEnv(readFileSync(path, "utf8"));
  for (const [key, value] of Object.entries(parsed)) {
    // Real environment variables win over .env.
    if (target[key] === undefined) target[key] = value;
  }
  return parsed;
}

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

function intFromEnv(env, key, fallback) {
  const n = Number.parseInt(env[key] ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function expandEnvVars(value, env) {
  return String(value).replace(/%([^%]+)%/g, (_, name) => env[name] ?? `%${name}%`);
}

export function defaultStudioCommand(env = process.env, os = platform()) {
  if (os === "win32") {
    const localAppData = env.LOCALAPPDATA || join(env.USERPROFILE || "", "AppData", "Local");
    return { command: "cmd.exe", args: ["/c", join(localAppData, "Roblox", "mcp.bat")] };
  }
  if (os === "darwin") {
    return { command: "/Applications/RobloxStudio.app/Contents/MacOS/StudioMCP", args: [] };
  }
  return null;
}

export function loadConfig(env = process.env) {
  const defaults = defaultStudioCommand(env);
  let args = defaults?.args ?? [];
  if (env.STUDIO_MCP_ARGS_JSON) {
    try {
      const parsed = JSON.parse(env.STUDIO_MCP_ARGS_JSON);
      if (!Array.isArray(parsed) || parsed.some((a) => typeof a !== "string")) {
        throw new Error("must be a JSON array of strings");
      }
      args = parsed;
    } catch (err) {
      throw new Error(`STUDIO_MCP_ARGS_JSON is invalid: ${err.message}`);
    }
  }
  return {
    museosUrl: (env.MUSEOS_URL || "https://museos-ezar.vercel.app").replace(/\/+$/, ""),
    token: env.MUSEOS_AGENT_TOKEN || "",
    studioCommand: env.STUDIO_MCP_COMMAND
      ? expandEnvVars(env.STUDIO_MCP_COMMAND, env)
      : defaults?.command || "",
    studioArgs: args.map((a) => expandEnvVars(a, env)),
    pollMs: intFromEnv(env, "POLL_MS", 5000),
    approvalTimeoutMs: intFromEnv(env, "APPROVAL_TIMEOUT_MS", 10 * 60 * 1000),
    approvalPollMs: intFromEnv(env, "APPROVAL_POLL_MS", 3000),
    toolTimeoutMs: intFromEnv(env, "TOOL_TIMEOUT_MS", 120 * 1000),
    allowWriteWithoutApproval: /^true$/i.test(env.ALLOW_WRITE_WITHOUT_APPROVAL || ""),
    machineLabel: env.MACHINE_LABEL || hostname(),
  };
}

// ---------------------------------------------------------------------------
// Task parsing
// ---------------------------------------------------------------------------

export const MAX_BATCH_STEPS = 20;

function normalizeStep(step, index) {
  if (!step || typeof step !== "object" || Array.isArray(step)) {
    throw new Error(`Step ${index} must be an object like {"tool":"...","arguments":{}}.`);
  }
  if (typeof step.tool !== "string" || !step.tool.trim()) {
    throw new Error(`Step ${index} is missing a "tool" string.`);
  }
  const args = step.arguments ?? {};
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    throw new Error(`Step ${index} "arguments" must be an object.`);
  }
  return { tool: step.tool.trim(), arguments: args };
}

/**
 * Parses task instructions JSON into { steps: [{tool, arguments}] }.
 * Throws with a clear message on invalid format.
 */
export function parseTaskInstructions(instructions) {
  if (typeof instructions !== "string" || !instructions.trim()) {
    throw new Error(
      'Task instructions must be JSON: {"type":"roblox_mcp","tool":"list_roblox_studios","arguments":{}}',
    );
  }
  let parsed;
  try {
    parsed = JSON.parse(instructions);
  } catch {
    throw new Error(
      'Task instructions are not valid JSON. Expected {"type":"roblox_mcp","tool":"...","arguments":{}} ' +
        'or {"type":"roblox_mcp_batch","steps":[...]}.',
    );
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Task instructions JSON must be an object.");
  }
  if (parsed.type === "roblox_mcp") {
    return { steps: [normalizeStep(parsed, 0)] };
  }
  if (parsed.type === "roblox_mcp_batch") {
    if (!Array.isArray(parsed.steps) || parsed.steps.length === 0) {
      throw new Error('"steps" must be a non-empty array.');
    }
    if (parsed.steps.length > MAX_BATCH_STEPS) {
      throw new Error(`Batch too large: ${parsed.steps.length} steps (max ${MAX_BATCH_STEPS}).`);
    }
    return { steps: parsed.steps.map((s, i) => normalizeStep(s, i)) };
  }
  throw new Error(
    `Unknown task type ${JSON.stringify(parsed.type)}. Expected "roblox_mcp" or "roblox_mcp_batch".`,
  );
}

// ---------------------------------------------------------------------------
// Studio MCP stdio client (newline-delimited JSON-RPC)
// ---------------------------------------------------------------------------

export class McpClient {
  constructor({ command, args = [], toolTimeoutMs = 120000, log = console }) {
    this.command = command;
    this.args = args;
    this.toolTimeoutMs = toolTimeoutMs;
    this.log = log;
    this.child = null;
    this.nextId = 1;
    this.pending = new Map();
    this.buffer = "";
    this.ready = null; // Promise for spawn+initialize
  }

  async connect() {
    if (this.ready) return this.ready;
    this.ready = this.#start().catch((err) => {
      this.ready = null;
      throw err;
    });
    return this.ready;
  }

  async #start() {
    if (!this.command) {
      throw new Error(
        "No Studio MCP command configured. Set STUDIO_MCP_COMMAND (and STUDIO_MCP_ARGS_JSON) in .env.",
      );
    }
    const child = spawn(this.command, this.args, {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    this.child = child;
    this.buffer = "";

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => this.#onData(chunk));
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      for (const line of String(chunk).split(/\r?\n/)) {
        if (line.trim()) this.log.error(`[studio-mcp] ${redact(line)}`);
      }
    });
    child.on("error", (err) => this.#onChildGone(new Error(`Studio MCP failed to start: ${err.message}`)));
    child.on("exit", (code, signal) => {
      if (this.child === child) {
        this.#onChildGone(
          new Error(`Studio MCP exited (code ${code ?? "?"}, signal ${signal ?? "none"}). Is Studio open with MCP enabled?`),
        );
      }
    });

    await this.#request(
      "initialize",
      {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "roblox-studio-relay", version: VERSION },
      },
      Math.min(this.toolTimeoutMs, 30000),
    );
    this.#notify("notifications/initialized", {});
  }

  #onChildGone(err) {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(err);
    }
    this.pending.clear();
    this.child = null;
    this.ready = null;
  }

  #onData(chunk) {
    this.buffer += chunk;
    let idx;
    while ((idx = this.buffer.indexOf("\n")) !== -1) {
      const line = this.buffer.slice(0, idx).trim();
      this.buffer = this.buffer.slice(idx + 1);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        this.log.error(`[studio-mcp] non-JSON line ignored: ${redact(line).slice(0, 200)}`);
        continue;
      }
      this.#onMessage(msg);
    }
  }

  #onMessage(msg) {
    // Response to one of our requests.
    if (msg.id !== undefined && (msg.result !== undefined || msg.error !== undefined)) {
      const pending = this.pending.get(msg.id);
      if (!pending) return;
      this.pending.delete(msg.id);
      clearTimeout(pending.timer);
      if (msg.error) {
        pending.reject(
          new Error(`Studio MCP error ${msg.error.code ?? ""}: ${msg.error.message ?? "unknown"}`.trim()),
        );
      } else {
        pending.resolve(msg.result);
      }
      return;
    }
    // Server -> client request: we implement none of them.
    if (msg.id !== undefined && typeof msg.method === "string") {
      this.#send({
        jsonrpc: "2.0",
        id: msg.id,
        error: { code: -32601, message: `Method not supported by relay: ${msg.method}` },
      });
      return;
    }
    // Notification: ignore (progress, logging, list-changed, ...).
  }

  #send(obj) {
    if (!this.child?.stdin?.writable) throw new Error("Studio MCP is not running.");
    this.child.stdin.write(`${JSON.stringify(obj)}\n`);
  }

  #notify(method, params) {
    this.#send({ jsonrpc: "2.0", method, params });
  }

  #request(method, params, timeoutMs = this.toolTimeoutMs) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        // A hung server is worse than a dead one: kill it so the next
        // call respawns a fresh StudioMCP process.
        this.#killChild();
        reject(new Error(`Studio MCP request "${method}" timed out after ${timeoutMs}ms; server restarted.`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.#send({ jsonrpc: "2.0", id, method, params });
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  #killChild() {
    const child = this.child;
    this.child = null;
    this.ready = null;
    if (child) {
      try {
        child.kill();
      } catch {
        /* already gone */
      }
    }
  }

  async listTools() {
    await this.connect();
    const tools = [];
    let cursor;
    do {
      const result = await this.#request("tools/list", cursor ? { cursor } : {});
      tools.push(...(result?.tools ?? []));
      cursor = result?.nextCursor;
    } while (cursor);
    return tools;
  }

  async callTool(name, args = {}) {
    await this.connect();
    return this.#request("tools/call", { name, arguments: args });
  }

  close() {
    this.#killChild();
  }
}

// ---------------------------------------------------------------------------
// MuseOS Agent API client
// ---------------------------------------------------------------------------

export class MuseOSClient {
  constructor({ museosUrl, token, fetchImpl = fetch }) {
    this.base = museosUrl;
    this.token = token;
    this.fetch = fetchImpl;
  }

  async #call(method, path, body) {
    const res = await this.fetch(`${this.base}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      /* non-JSON body handled below */
    }
    if (!res.ok) {
      throw new Error(
        `MuseOS ${method} ${path} failed (${res.status}): ${safeText(text, 500)}`,
      );
    }
    return json;
  }

  heartbeat(runtimeStatus, machineLabel) {
    return this.#call("POST", "/api/agent/heartbeat", {
      runtime_status: runtimeStatus,
      machine_label: machineLabel,
      version: `roblox-relay/${VERSION}`,
    });
  }

  async claimNext() {
    const data = await this.#call("POST", "/api/agent/tasks/claim-next", {});
    return data?.task ?? null;
  }

  progress(taskId, message) {
    return this.#call("POST", `/api/agent/tasks/${taskId}/progress`, {
      message: safeText(message, 2000),
    });
  }

  complete(taskId, result) {
    return this.#call("POST", `/api/agent/tasks/${taskId}/complete`, {
      result: safeText(result, 9000),
    });
  }

  fail(taskId, error) {
    return this.#call("POST", `/api/agent/tasks/${taskId}/fail`, {
      error: safeText(error, 9000),
    });
  }

  async createApproval(body) {
    const data = await this.#call("POST", "/api/agent/approvals", body);
    return data?.approval ?? data;
  }

  async getApproval(id) {
    const data = await this.#call("GET", `/api/agent/approvals/${id}`);
    return data?.approval ?? data;
  }
}

// ---------------------------------------------------------------------------
// Task execution
// ---------------------------------------------------------------------------

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function formatToolResult(tool, result) {
  const parts = [];
  if (Array.isArray(result?.content)) {
    for (const item of result.content) {
      if (item?.type === "text" && typeof item.text === "string") parts.push(item.text);
      else if (item?.type === "image") parts.push("[image content omitted]");
      else parts.push(JSON.stringify(item));
    }
  }
  if (result?.structuredContent !== undefined) {
    parts.push(JSON.stringify(result.structuredContent));
  }
  if (parts.length === 0) parts.push(JSON.stringify(result ?? null));
  const body = parts.join("\n");
  return result?.isError ? `[tool error] ${tool}:\n${body}` : `${tool}:\n${body}`;
}

async function waitForApproval({ museos, task, steps, config, log }) {
  const tools = steps.map((s) => s.tool);
  const approval = await museos.createApproval({
    task_id: task.id,
    action_type: "roblox_mcp_write",
    summary: `Roblox Studio: ${tools.join(", ")}`,
    details: safeText(
      `Task "${task.title ?? task.id}" wants to run Studio MCP tool(s): ${tools.join(", ")}.\n\n` +
        `Steps:\n${JSON.stringify(steps, null, 2)}`,
      4000,
    ),
    target: "Roblox Studio (local PC)",
    risk_level: tools.some((t) => ["execute_luau", "save_place", "open_cloud_invoke"].includes(t))
      ? "high"
      : "medium",
  });
  const approvalId = approval?.id;
  if (!approvalId) throw new Error("MuseOS did not return an approval id.");
  log.log(`[relay] approval ${approvalId} requested for: ${tools.join(", ")}`);

  const deadline = Date.now() + config.approvalTimeoutMs;
  while (Date.now() < deadline) {
    await sleep(Math.min(config.approvalPollMs ?? 3000, Math.max(10, deadline - Date.now())));
    const current = await museos.getApproval(approvalId);
    if (current?.status === "approved") return;
    if (current?.status === "rejected") throw new Error("Approval rejected by owner; tool not executed.");
    if (current?.status === "expired") throw new Error("Approval expired; tool not executed.");
  }
  throw new Error(
    `Approval timed out after ${config.approvalTimeoutMs}ms; tool not executed.`,
  );
}

/**
 * Executes one claimed task end to end. Never throws: failures are reported
 * to MuseOS via /fail (best effort) so one bad task cannot kill the loop.
 */
export async function executeTask({ task, museos, mcp, config, log = console }) {
  try {
    const { steps } = parseTaskInstructions(task.instructions);

    for (const step of steps) {
      if (classifyTool(step.tool) === "denied") {
        throw new Error(
          `Tool "${step.tool}" is not on the relay allowlist and was denied. ` +
            `Allowed read tools: ${[...READ_TOOLS].join(", ")}. ` +
            `Approval tools: ${[...APPROVAL_TOOLS].join(", ")}.`,
        );
      }
    }

    const needsApproval = steps.some((s) => classifyTool(s.tool) === "approval");
    if (needsApproval && !config.allowWriteWithoutApproval) {
      await museos
        .progress(task.id, `Menunggu approval untuk tool: ${steps.map((s) => s.tool).join(", ")}`)
        .catch(() => {});
      await waitForApproval({ museos, task, steps, config, log });
      await museos.progress(task.id, "Approval diberikan, menjalankan tool…").catch(() => {});
    }

    const outputs = [];
    for (const [index, step] of steps.entries()) {
      log.log(`[relay] task ${task.id} step ${index + 1}/${steps.length}: ${step.tool}`);
      const result = await mcp.callTool(step.tool, step.arguments);
      outputs.push(formatToolResult(step.tool, result));
      if (result?.isError) {
        throw new Error(safeText(outputs.join("\n\n"), 9000));
      }
    }

    await museos.complete(task.id, safeText(outputs.join("\n\n"), 9000));
    log.log(`[relay] task ${task.id} completed`);
  } catch (err) {
    const message = safeText(err?.message ?? String(err), 9000);
    log.error(`[relay] task ${task.id} failed: ${message.slice(0, 500)}`);
    await museos.fail(task.id, message).catch((failErr) => {
      log.error(`[relay] could not report failure for task ${task.id}: ${safeText(failErr.message, 300)}`);
    });
  }
}

// ---------------------------------------------------------------------------
// Main loop / CLI
// ---------------------------------------------------------------------------

export async function runCheck(config, log = console) {
  const mcp = new McpClient({
    command: config.studioCommand,
    args: config.studioArgs,
    toolTimeoutMs: config.toolTimeoutMs,
    log,
  });
  try {
    const tools = await mcp.listTools();
    log.log(`Studio MCP OK — ${tools.length} tool(s):`);
    for (const tool of tools) {
      log.log(`  - ${tool.name} [${classifyTool(tool.name)}]`);
    }
    return tools;
  } finally {
    mcp.close();
  }
}

export async function runRelay(config, { once = false, log = console, signal } = {}) {
  if (!config.token) {
    throw new Error(
      "MUSEOS_AGENT_TOKEN is required. Create a MuseOS agent, copy its token into .env (see README-museos.md).",
    );
  }
  const museos = new MuseOSClient({ museosUrl: config.museosUrl, token: config.token });
  const mcp = new McpClient({
    command: config.studioCommand,
    args: config.studioArgs,
    toolTimeoutMs: config.toolTimeoutMs,
    log,
  });

  let busy = false;
  let stopped = false;
  const stop = () => {
    stopped = true;
    mcp.close();
  };
  signal?.addEventListener("abort", stop, { once: true });

  const heartbeat = async () => {
    try {
      await museos.heartbeat(busy ? "busy" : "idle", config.machineLabel);
    } catch (err) {
      log.error(`[relay] heartbeat failed: ${safeText(err.message, 300)}`);
    }
  };
  await heartbeat();
  const heartbeatTimer = setInterval(heartbeat, 30000);
  heartbeatTimer.unref?.();

  log.log(
    `[relay] connected to MuseOS at ${config.museosUrl}; polling every ${config.pollMs}ms` +
      (config.allowWriteWithoutApproval ? " (WARNING: write tools run WITHOUT approval)" : ""),
  );

  let backoffMs = config.pollMs;
  try {
    while (!stopped) {
      let task = null;
      try {
        task = await museos.claimNext();
        backoffMs = config.pollMs;
      } catch (err) {
        log.error(`[relay] claim-next failed: ${safeText(err.message, 300)}`);
        if (once) throw err;
        await sleep(backoffMs);
        backoffMs = Math.min(backoffMs * 2, 60000);
        continue;
      }

      if (!task) {
        if (once) {
          log.log("[relay] --once: no queued task.");
          break;
        }
        await sleep(config.pollMs);
        continue;
      }

      busy = true;
      try {
        await executeTask({ task, museos, mcp, config, log });
      } finally {
        busy = false;
      }
      if (once) break;
    }
  } finally {
    clearInterval(heartbeatTimer);
    mcp.close();
    signal?.removeEventListener("abort", stop);
  }
}

async function main(argv = process.argv.slice(2)) {
  loadEnvFile();
  const config = loadConfig();

  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(
      [
        "Usage: node relay.mjs [--check | --once]",
        "  --check  Connect to Studio MCP, list tools, exit (no MuseOS token needed).",
        "  --once   Claim and run at most one MuseOS task, then exit.",
        "  (none)   Loop forever: heartbeat + claim + execute.",
      ].join("\n"),
    );
    return;
  }

  if (argv.includes("--check")) {
    await runCheck(config);
    return;
  }

  const controller = new AbortController();
  const onSignal = (name) => {
    console.log(`\n[relay] ${name} received, shutting down…`);
    controller.abort();
    // Give the loop a moment to notice; force-exit if a task is hung.
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.once("SIGINT", () => onSignal("SIGINT"));
  process.once("SIGTERM", () => onSignal("SIGTERM"));

  await runRelay(config, { once: argv.includes("--once"), signal: controller.signal });
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  main().catch((err) => {
    console.error(`[relay] fatal: ${safeText(err?.message ?? String(err), 1000)}`);
    process.exit(1);
  });
}
