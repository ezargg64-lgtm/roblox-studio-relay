#!/usr/bin/env node
// Reassembles ROBLOX_IMAGE_CHUNK progress events from a MuseOS task JSON
// (the object returned by museos_get_task / agent_get_task) into image files.
//
// Usage: node tools/reassemble-image.mjs <task.json> [output-dir]
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [input, outDir = "."] = process.argv.slice(2);
if (!input) {
  console.error("Usage: node tools/reassemble-image.mjs <task.json> [output-dir]");
  process.exit(1);
}
const doc = JSON.parse(readFileSync(input, "utf8"));
const events = doc.events ?? doc.task?.events ?? [];
const groups = new Map();
for (const event of events) {
  const message = event.message ?? "";
  const nl = message.indexOf("\n");
  if (nl === -1) continue;
  const header = message.slice(0, nl);
  if (!header.startsWith("ROBLOX_IMAGE_CHUNK v1 ")) continue;
  const fields = Object.fromEntries(
    header.split(" ").slice(2).map((kv) => kv.split("=")),
  );
  const key = `${fields.step}-${fields.image}-${fields.sha256}`;
  if (!groups.has(key)) groups.set(key, { fields, parts: new Map() });
  const [part] = fields.part.split("/").map(Number);
  groups.get(key).parts.set(part, message.slice(nl + 1).trim());
}
if (groups.size === 0) {
  console.error("No ROBLOX_IMAGE_CHUNK events found.");
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });
const ext = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" };
for (const { fields, parts } of groups.values()) {
  const total = Number(fields.part.split("/")[1]);
  const ordered = [];
  for (let i = 1; i <= total; i++) {
    if (!parts.has(i)) throw new Error(`Missing chunk ${i}/${total} for image ${fields.image}`);
    ordered.push(parts.get(i));
  }
  const bytes = Buffer.from(ordered.join(""), "base64");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (sha256 !== fields.sha256) throw new Error(`sha256 mismatch: ${sha256} != ${fields.sha256}`);
  if (bytes.length !== Number(fields.bytes)) throw new Error("byte length mismatch");
  const name = `roblox-step${fields.step}-image${fields.image}.${ext[fields.mime] ?? "bin"}`;
  writeFileSync(join(outDir, name), bytes);
  console.log(`${name} ${bytes.length} bytes sha256=${sha256} OK`);
}
