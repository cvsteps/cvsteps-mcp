#!/usr/bin/env node
// CV Steps local connector: lets your own AI assistant read your CV Steps application list and mark statuses.
//
// What it is: one file, no dependencies, Node.js 20 or newer. It runs on your computer as a local MCP server over
// stdio (newline-delimited JSON-RPC on stdin and stdout; logs go to stderr only). Download it from
// https://cvsteps.com/downloads/cvsteps-mcp.mjs
//
// How to run it: turn on Sync in the CV Steps app (applications screen) and copy the sync code (it starts with
// cvs1-). Then add this to your assistant's MCP settings (Claude Desktop, Cursor and others use this format):
//
//   { "mcpServers": { "cvsteps": {
//       "command": "node",
//       "args": ["/path/to/cvsteps-mcp.mjs"],
//       "env": { "CVSTEPS_SYNC_CODE": "cvs1-..." } } } }
//
// Environment: CVSTEPS_SYNC_CODE (required, the sync code), CVSTEPS_URL (optional, default https://cvsteps.com).
//
// Privacy: the sync code is the key. Your browser encrypted the application list with it (AES-256-CBC plus an
// HMAC-SHA-256 check) before it left the browser; CV Steps stores only the encrypted blob and cannot read it. This
// program derives the same keys from the code on your computer, downloads the blob, checks the tag and decrypts it
// here. The code and the readable list are never sent to CV Steps. The AI assistant you connect this to does see
// whatever the two tools return, so connect it only to an assistant you trust with your application list.
// The code is never printed or logged.
//
// Tools: list_applications { status? } and set_application_status { companyId, status }.
// Statuses only move forward (sent, replied, interview, offer); "rejected" wins over everything. The CV Steps app
// shows what you set the next time it opens.
//
// Protocol: answers MCP revision 2026-07-28 (server/discover, no handshake) and the older initialize handshake
// (2025-03-26, 2025-06-18, 2025-11-25).
import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createInterface } from "node:readline";

if (Number(process.versions.node.split(".")[0]) < 20) {
  console.error("cvsteps-mcp needs Node.js 20 or newer.");
  process.exit(1);
}

const VERSION = "1.0.0";
const MODERN = "2026-07-28";
const LEGACY = ["2025-11-25", "2025-06-18", "2025-03-26"];
const BASE = (process.env.CVSTEPS_URL || "https://cvsteps.com").replace(/\/+$/, "");
const RANK = { draft: 0, ready: 1, sent: 2, replied: 3, interview: 4, offer: 5, rejected: 6 };
const SETTABLE = ["replied", "interview", "offer", "rejected"];

/** A failure whose text is safe and useful to show to the person (never contains the code or a key). */
class Problem extends Error {}

// ---------------------------------------------------------------------------------------------------------------
// Crypto: the contract of the CV Steps sync (cvs1 code, id and two keys by HMAC-SHA-256, CBC + HMAC blob)

function keysFromCode(code) {
  const m = /^cvs1-([A-Za-z0-9_-]{43})$/.exec((code || "").trim());
  if (!m) throw new Problem("The sync code is not valid. It starts with cvs1- and is copied whole from the Sync screen in the CV Steps app.");
  const k = Buffer.from(m[1], "base64url");
  if (k.length !== 32) throw new Problem("The sync code is not valid (wrong length).");
  const h = (label) => createHmac("sha256", k).update(label).digest();
  return { id: h("cvsteps-sync-id").toString("hex").slice(0, 32), encKey: h("cvsteps-sync-enc"), macKey: h("cvsteps-sync-mac") };
}

/** base64( 0x01 | iv(16) | AES-256-CBC ciphertext | tag(32) ), tag = HMAC-SHA-256(macKey, 0x01 | iv | ciphertext). */
function seal(keys, obj) {
  const iv = randomBytes(16);
  const c = createCipheriv("aes-256-cbc", keys.encKey, iv);
  const ct = Buffer.concat([c.update(JSON.stringify(obj), "utf8"), c.final()]);
  const body = Buffer.concat([Buffer.from([1]), iv, ct]);
  return Buffer.concat([body, createHmac("sha256", keys.macKey).update(body).digest()]).toString("base64");
}

/** The tag is checked, in constant time, before anything is decrypted. */
function open(keys, blob) {
  const bad = new Problem("The data on the server failed its integrity check (tag). It was changed, or this sync code does not belong to it. Nothing was read.");
  const buf = Buffer.from(String(blob), "base64");
  if (buf.length < 1 + 16 + 16 + 32 || buf[0] !== 1 || (buf.length - 49) % 16 !== 0) throw bad;
  const body = buf.subarray(0, buf.length - 32);
  const tag = buf.subarray(buf.length - 32);
  const want = createHmac("sha256", keys.macKey).update(body).digest();
  if (!timingSafeEqual(tag, want)) throw bad;
  try {
    const d = createDecipheriv("aes-256-cbc", keys.encKey, body.subarray(1, 17));
    return JSON.parse(Buffer.concat([d.update(body.subarray(17)), d.final()]).toString("utf8"));
  } catch {
    throw bad;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Server API: GET /api/sync/?id&slot, PUT /api/sync/ {id, slot, blob, rev}

async function api(method, path, body) {
  let res;
  try {
    res = await fetch(`${BASE}${path}`, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) });
  } catch {
    throw new Problem(`Could not reach ${BASE}. Check the internet connection and try again.`);
  }
  if (res.status === 429) throw new Problem("CV Steps says the daily limit for this sync was reached (60 writes and 600 reads a day). Try again tomorrow.");
  let json = null;
  try { json = await res.json(); } catch { /* not JSON */ }
  return { status: res.status, json };
}

/** Returns { rev, payload } or null when the slot does not exist. */
async function read(keys, slot) {
  const r = await api("GET", `/api/sync/?id=${keys.id}&slot=${slot}`);
  if (r.status === 404) return null;
  if (r.status !== 200 || typeof r.json?.blob !== "string") throw new Problem(`CV Steps answered ${r.status} when reading the ${slot} copy.`);
  return { rev: Number(r.json.rev) || 0, payload: open(keys, r.json.blob) };
}

function setup() {
  if (!process.env.CVSTEPS_SYNC_CODE) throw new Problem("CVSTEPS_SYNC_CODE is not set. Turn on Sync in the CV Steps app, copy the sync code (cvs1-...) and put it in this server's env settings.");
  return keysFromCode(process.env.CVSTEPS_SYNC_CODE);
}

const OFF = new Problem("There is no synced application list. Sync is turned off, or the app has not pushed a list yet. Turn on Sync in the CV Steps app and open the applications screen once.");

// ---------------------------------------------------------------------------------------------------------------
// Merge rules (the same as the app): forward only, rejected wins, equal status keeps the later statusAt

const rank = (s) => RANK[s] ?? -1;
function better(a, b) {
  if (!a) return b;
  if (!b) return a;
  if (rank(a.status) !== rank(b.status)) return rank(a.status) > rank(b.status) ? a : b;
  return (b.statusAt || "") > (a.statusAt || "") ? b : a;
}

// ---------------------------------------------------------------------------------------------------------------
// Tools

const TOOLS = [
  {
    name: "list_applications",
    title: "List my CV Steps applications",
    description: "Lists the person's own CV Steps applications that were sent: company, job title, link to the job post, status (sent, replied, interview, offer, rejected), dates and the id of the CV version used. Statuses set earlier with set_application_status are included. Read-only. Use it to answer which applications have had no reply, or what is in progress.",
    inputSchema: { type: "object", properties: { status: { type: "string", enum: Object.keys(RANK), description: "Only applications with this status." } }, additionalProperties: false },
    annotations: { title: "List my CV Steps applications", readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "set_application_status",
    title: "Set the status of one application",
    description: "Marks one application as replied, interview, offer or rejected, by its companyId from list_applications. Statuses only move forward; rejected also takes the company out of the plan. The CV Steps app shows the change the next time it opens. Only call it when the person said what happened.",
    inputSchema: { type: "object", properties: { companyId: { type: "string", minLength: 1, maxLength: 200, description: "The companyId of an application from list_applications." }, status: { type: "string", enum: SETTABLE } }, required: ["companyId", "status"], additionalProperties: false },
    annotations: { title: "Set the status of one application", readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
];

async function listApplications(args) {
  if (args.status !== undefined && !(args.status in RANK)) throw new Problem(`status must be one of: ${Object.keys(RANK).join(", ")}.`);
  const keys = setup();
  const up = await read(keys, "up");
  if (!up) throw OFF;
  const down = await read(keys, "down");
  const items = new Map((down?.payload?.items ?? []).map((i) => [i.companyId, i]));
  let apps = (up.payload.applications ?? []).map((a) => {
    const best = better({ status: a.status, statusAt: a.statusAt }, items.get(a.companyId));
    return { companyId: a.companyId, company: a.company, title: a.title, postUrl: a.postUrl, source: a.source, status: best.status, sentAt: a.sentAt, statusAt: best.statusAt ?? a.statusAt, cvId: a.cvId };
  });
  if (args.status) apps = apps.filter((a) => a.status === args.status);
  return { exported_at: up.payload.exported_at ?? null, count: apps.length, applications: apps, excludedCompanies: (up.payload.excluded ?? []).length };
}

async function setStatus(args) {
  const status = args.status;
  if (typeof args.companyId !== "string" || !args.companyId) throw new Problem("companyId is required (take it from list_applications).");
  if (!SETTABLE.includes(status)) throw new Problem(`status must be one of: ${SETTABLE.join(", ")}.`);
  const keys = setup();
  const up = await read(keys, "up");
  if (!up) throw OFF;
  const app = (up.payload.applications ?? []).find((a) => a.companyId === args.companyId);
  if (!app) throw new Problem("No application in the synced list has that companyId. Call list_applications and use one of its companyId values.");
  for (let attempt = 0; attempt < 3; attempt++) {
    const down = await read(keys, "down");
    const items = down?.payload?.items ?? [];
    const old = items.find((i) => i.companyId === args.companyId);
    const mine = { companyId: args.companyId, status, statusAt: new Date().toISOString() };
    const win = better(old, mine);
    // Nothing to write when the stored status is already this one or further on.
    if (old && (win === old || old.status === status)) return { companyId: args.companyId, status: better(old, { status: app.status, statusAt: app.statusAt }).status, written: false, note: `Already ${old.status}; statuses only move forward.` };
    const next = { schema: "workfind.status.v1", updated_at: mine.statusAt, items: [...items.filter((i) => i.companyId !== args.companyId), mine] };
    const r = await api("PUT", "/api/sync/", { id: keys.id, slot: "down", blob: seal(keys, next), rev: down?.rev ?? 0 });
    if (r.status === 200) return { companyId: args.companyId, company: app.company, status, written: true, note: "Saved. The CV Steps app shows it the next time it opens." };
    if (r.status !== 409) throw new Problem(`CV Steps answered ${r.status} when saving the status.`);
  }
  throw new Problem("The status could not be saved: the list kept changing during three tries. Try again.");
}

async function callTool(name, args) {
  try {
    const out = name === "list_applications" ? await listApplications(args) : await setStatus(args);
    return { content: [{ type: "text", text: JSON.stringify(out) }], structuredContent: out, isError: false };
  } catch (e) {
    if (e instanceof Problem) return { content: [{ type: "text", text: e.message }], isError: true };
    console.error("cvsteps-mcp: unexpected error", e?.name);
    return { content: [{ type: "text", text: "Unexpected error. Nothing was changed." }], isError: true };
  }
}

// ---------------------------------------------------------------------------------------------------------------
// MCP over stdio. Modern requests carry _meta["io.modelcontextprotocol/protocolVersion"]; anything else is legacy.

const SERVER_INFO = { name: "cvsteps-local", title: "CV Steps applications (local)", version: VERSION };
const META = "io.modelcontextprotocol/";
const send = (m) => process.stdout.write(JSON.stringify(m) + "\n");
const rpcError = (id, code, message, data) => send({ jsonrpc: "2.0", id, error: { code, message, ...(data ? { data } : {}) } });

async function handle(msg) {
  if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return rpcError(msg?.id ?? null, -32600, "Invalid request");
  if (!("id" in msg)) return; // notification: nothing to answer
  const { id, method } = msg;
  const params = msg.params && typeof msg.params === "object" ? msg.params : {};
  const asked = params._meta?.[`${META}protocolVersion`];
  const modern = asked !== undefined;
  if (modern && asked !== MODERN) return rpcError(id, -32022, "Unsupported protocol version", { supported: [MODERN, ...LEGACY], requested: asked });
  const done = modern ? { resultType: "complete" } : {};
  const info = modern ? { _meta: { [`${META}serverInfo`]: SERVER_INFO } } : {};
  switch (method) {
    case "initialize":
      return send({ jsonrpc: "2.0", id, result: { protocolVersion: LEGACY.includes(params.protocolVersion) ? params.protocolVersion : LEGACY[0], capabilities: { tools: { listChanged: false } }, serverInfo: SERVER_INFO } });
    case "server/discover":
      return send({ jsonrpc: "2.0", id, result: { ...done, supportedVersions: [MODERN, ...LEGACY], capabilities: { tools: {} }, ...info, ttlMs: 3600000, cacheScope: "public" } });
    case "ping":
      return modern ? rpcError(id, -32601, "Method not found: ping") : send({ jsonrpc: "2.0", id, result: {} });
    case "tools/list":
      return send({ jsonrpc: "2.0", id, result: { ...done, tools: TOOLS, ...info, ...(modern ? { ttlMs: 3600000, cacheScope: "public" } : {}) } });
    case "tools/call": {
      if (!TOOLS.some((t) => t.name === params.name)) return rpcError(id, -32602, `Unknown tool: ${params.name}`);
      const args = params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments) ? params.arguments : {};
      return send({ jsonrpc: "2.0", id, result: { ...done, ...(await callTool(params.name, args)), ...info } });
    }
    default:
      return rpcError(id, -32601, `Method not found: ${method}`);
  }
}

// One request at a time, so two status changes cannot race each other on the same list.
let queue = Promise.resolve();
const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch { return rpcError(null, -32700, "Parse error"); }
  queue = queue.then(() => handle(msg)).catch((e) => { console.error("cvsteps-mcp: internal error", e?.name); });
});
rl.on("close", () => { queue.then(() => process.exit(0)); });
console.error(`cvsteps-mcp ${VERSION} ready (server ${BASE}, sync code ${process.env.CVSTEPS_SYNC_CODE ? "set" : "not set"})`);
