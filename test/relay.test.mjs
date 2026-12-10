import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import {
  classifyTool,
  parseEnv,
  parseTaskInstructions,
  redact,
  runRelay,
  truncate,
} from "../relay.mjs";

const execFileAsync = promisify(execFile);
const HERE = dirname(fileURLToPath(import.meta.url));
const RELAY = join(HERE, "..", "relay.mjs");
const MOCK_MCP = join(HERE, "..", "fixtures", "mock-mcp.mjs");
const quiet = { log() {}, error() {} };

test("classifyTool: read / approval / denied", () => {
  assert.equal(classifyTool("list_roblox_studios"), "read");
  assert.equal(classifyTool("script_read"), "read");
  assert.equal(classifyTool("execute_luau"), "approval");
  assert.equal(classifyTool("save_place"), "approval");
  // Privacy: screenshots need approval even though they don't write.
  assert.equal(classifyTool("screen_capture"), "approval");
  assert.equal(classifyTool("delete_everything"), "denied");
  assert.equal(classifyTool(""), "denied");
});

test("parseTaskInstructions: single + batch", () => {
  assert.deepEqual(
    parseTaskInstructions('{"type":"roblox_mcp","tool":"list_roblox_studios"}'),
    { steps: [{ tool: "list_roblox_studios", arguments: {} }] },
  );
  const batch = parseTaskInstructions(
    JSON.stringify({
      type: "roblox_mcp_batch",
      steps: [
        { tool: "list_roblox_studios", arguments: {} },
        { tool: "search_game_tree", arguments: { studio_id: "s1", path: "Workspace" } },
      ],
    }),
  );
  assert.equal(batch.steps.length, 2);
  assert.equal(batch.steps[1].arguments.studio_id, "s1");
});

test("parseTaskInstructions: invalid formats throw clear errors", () => {
  assert.throws(() => parseTaskInstructions(""), /must be JSON/);
  assert.throws(() => parseTaskInstructions("do the thing"), /not valid JSON/);
  assert.throws(() => parseTaskInstructions('{"type":"nope"}'), /Unknown task type/);
  assert.throws(() => parseTaskInstructions('{"type":"roblox_mcp"}'), /missing a "tool"/);
  assert.throws(
    () => parseTaskInstructions('{"type":"roblox_mcp","tool":"x","arguments":[1]}'),
    /"arguments" must be an object/,
  );
  assert.throws(
    () =>
      parseTaskInstructions(
        JSON.stringify({
          type: "roblox_mcp_batch",
          steps: Array.from({ length: 21 }, () => ({ tool: "list_roblox_studios" })),
        }),
      ),
    /max 20/,
  );
});

test("redact removes token-like strings", () => {
  const out = redact(
    'token museos_abc123XYZ and Bearer abc.def-123 and api_key=supersecretvalue ' +
      'and "password": "hunter2hunter2" and blob ' +
      "A".repeat(48),
  );
  assert.ok(!out.includes("museos_abc123XYZ"));
  assert.ok(!out.includes("abc.def-123"));
  assert.ok(!out.includes("supersecretvalue"));
  assert.ok(!out.includes("hunter2hunter2"));
  assert.ok(!out.includes("A".repeat(48)));
  assert.ok(out.includes("[redacted]"));
});

test("truncate caps length and notes omission", () => {
  assert.equal(truncate("short", 9000), "short");
  const out = truncate("x".repeat(20000), 9000);
  assert.ok(out.length <= 9000);
  assert.match(out, /truncated/);
});

test("parseEnv handles quotes, comments, blanks", () => {
  const env = parseEnv('# comment\nA=1\nB="two words"\n\nC=three # not a comment\nBADLINE\n');
  assert.equal(env.A, "1");
  assert.equal(env.B, "two words");
  assert.equal(env.C, "three # not a comment");
  assert.equal(env.BADLINE, undefined);
});

test("--check against mock MCP lists tools without a MuseOS token", async () => {
  const { stdout } = await execFileAsync(process.execPath, [RELAY, "--check"], {
    env: {
      ...process.env,
      MUSEOS_AGENT_TOKEN: "",
      STUDIO_MCP_COMMAND: process.execPath,
      STUDIO_MCP_ARGS_JSON: JSON.stringify([MOCK_MCP]),
    },
    timeout: 15000,
  });
  assert.match(stdout, /Studio MCP OK — 4 tool\(s\)/);
  assert.match(stdout, /list_roblox_studios \[read\]/);
  assert.match(stdout, /execute_luau \[approval\]/);
});

// --- End-to-end: mock MuseOS HTTP server + mock Studio MCP ----------------

function startMockMuseOS(tasks) {
  const state = { queue: [...tasks], completed: new Map(), failed: new Map(), approvals: [] };
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
    const json = (obj) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(obj));
    };
    if (req.headers.authorization !== "Bearer test-token") {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "unauthorized" }));
      return;
    }
    const url = req.url;
    if (url === "/api/agent/heartbeat") return json({ ok: true });
    if (url === "/api/agent/tasks/claim-next") {
      return json({ task: state.queue.shift() ?? null });
    }
    let m = url.match(/^\/api\/agent\/tasks\/([^/]+)\/(progress|complete|fail)$/);
    if (m) {
      if (m[2] === "complete") state.completed.set(m[1], body.result);
      if (m[2] === "fail") state.failed.set(m[1], body.error);
      return json({ ok: true });
    }
    if (url === "/api/agent/approvals" && req.method === "POST") {
      const approval = { id: `appr-${state.approvals.length + 1}`, status: "pending", ...body };
      state.approvals.push(approval);
      return json({ approval });
    }
    m = url.match(/^\/api\/agent\/approvals\/([^/]+)$/);
    if (m) {
      // Owner approves immediately on first poll.
      return json({ approval: { id: m[1], status: "approved" } });
    }
    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "not found" }));
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () =>
      resolve({ server, state, url: `http://127.0.0.1:${server.address().port}` }),
    );
  });
}

test("e2e: read task completes, write task waits for approval, unknown tool fails", async () => {
  const tasks = [
    {
      id: "task-read",
      title: "list studios",
      instructions: '{"type":"roblox_mcp","tool":"list_roblox_studios","arguments":{}}',
    },
    {
      id: "task-write",
      title: "run luau",
      instructions:
        '{"type":"roblox_mcp","tool":"execute_luau","arguments":{"studio_id":"s1","code":"print(1)"}}',
    },
    {
      id: "task-unknown",
      title: "evil",
      instructions: '{"type":"roblox_mcp","tool":"delete_everything","arguments":{}}',
    },
  ];
  const { server, state, url } = await startMockMuseOS(tasks);
  const config = {
    museosUrl: url,
    token: "test-token",
    studioCommand: process.execPath,
    studioArgs: [MOCK_MCP],
    pollMs: 50,
    approvalTimeoutMs: 5000,
    approvalPollMs: 25,
    toolTimeoutMs: 5000,
    allowWriteWithoutApproval: false,
    machineLabel: "test-pc",
  };
  try {
    for (let i = 0; i < tasks.length; i++) {
      await runRelay(config, { once: true, log: quiet });
    }
  } finally {
    server.close();
    server.closeAllConnections?.();
  }

  assert.match(state.completed.get("task-read") ?? "", /mock result for list_roblox_studios/);
  assert.match(state.completed.get("task-write") ?? "", /mock result for execute_luau/);
  assert.equal(state.approvals.length, 1, "exactly one approval for the write task");
  assert.match(state.approvals[0].summary, /execute_luau/);
  assert.match(state.failed.get("task-unknown") ?? "", /not on the relay allowlist/);
  assert.equal(state.completed.has("task-unknown"), false);
});
