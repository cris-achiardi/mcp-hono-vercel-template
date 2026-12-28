/**
 * MCP handshake checker.
 *
 * Speaks the real protocol against a running server and prints what a client
 * would see: initialize → tools/list → tools/call. Use it to prove a change
 * works before you deploy, and to prove a deploy works before you connect
 * Claude to it.
 *
 *   npm run check                                  # local (localhost:3000)
 *   npm run check -- https://your-app.vercel.app   # deployed
 *   npm run check -- https://your-app.vercel.app <token>   # with OAuth on
 */

import { MAX_BODY_BYTES, MAX_TOOL_INPUT_ELEMENTS } from "../src/lib/limits.js";

const baseUrl = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");
const token = process.argv[3] ?? process.env.MCP_TOKEN ?? "";
const endpoint = `${baseUrl}/mcp`;

let sessionId = "";

/**
 * Send one JSON-RPC message.
 *
 * The Accept header must list BOTH json and event-stream — a Streamable-HTTP
 * server is free to answer either way, and omitting one is the most common
 * reason a hand-rolled client gets a 406.
 */
async function rpc(method: string, params: Record<string, unknown> = {}, id?: number) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (sessionId) headers["mcp-session-id"] = sessionId;

  const res = await fetch(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", method, params, ...(id !== undefined && { id }) }),
  });

  // The server assigns a session on initialize; every later call must echo it back.
  const assigned = res.headers.get("mcp-session-id");
  if (assigned) sessionId = assigned;

  if (!res.ok) {
    throw new Error(`${method} → HTTP ${res.status} ${res.statusText}\n${await res.text()}`);
  }
  if (id === undefined) return null; // notification: no response body expected

  const raw = await res.text();
  const payload = res.headers.get("content-type")?.includes("text/event-stream")
    ? parseSse(raw)
    : JSON.parse(raw);

  if (payload?.error) {
    throw new Error(`${method} → JSON-RPC error ${payload.error.code}: ${payload.error.message}`);
  }
  return payload?.result;
}

/** Pull the JSON out of an SSE frame: lines look like `data: {...}`. */
function parseSse(raw: string) {
  const line = raw
    .split("\n")
    .find((l) => l.startsWith("data:"));
  return line ? JSON.parse(line.slice(5).trim()) : null;
}

/** POST a raw JSON body and return the status with the response text. */
async function post(body: unknown): Promise<{ status: number; text: string }> {
  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...(token && { Authorization: `Bearer ${token}` }),
      ...(sessionId && { "mcp-session-id": sessionId }),
    },
    body: JSON.stringify(body),
  });
  return { status: res.status, text: await res.text() };
}

const echoCall = (id: number, args: Record<string, unknown>) => ({
  jsonrpc: "2.0",
  id,
  method: "tools/call",
  params: { name: "echo", arguments: args },
});

/** Requests over the limits in src/lib/limits.ts must be refused before a tool runs. */
async function checkLimits() {
  const extraKeys = Object.fromEntries(
    Array.from({ length: MAX_TOOL_INPUT_ELEMENTS + 1 }, (_, i) => [`k${i}`, 0])
  );
  const body = await post(echoCall(4, { message: "x".repeat(MAX_BODY_BYTES) }));
  const batch = await post(Array.from({ length: 101 }, (_, i) => echoCall(i, { message: "x" })));
  const elements = await post(echoCall(5, { message: "x", ...extraKeys }));

  const results: [string, boolean][] = [
    ["oversized body → 413", body.status === 413],
    ["batch of 101 → 400", batch.status === 400],
    ["too many tool input elements → tool error", elements.text.includes("more than the maximum")],
  ];
  for (const [name, pass] of results) console.log(`limits        ${pass ? "✓" : "✗"}  ${name}`);
  if (results.some(([, pass]) => !pass)) throw new Error("A request over the limits was accepted");
}

async function main() {
  console.log(`\nChecking ${endpoint}${token ? " (authenticated)" : ""}\n`);

  const init = await rpc(
    "initialize",
    {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "template-check", version: "1.0.0" },
    },
    1
  );
  console.log(`initialize    ✓  ${init.serverInfo?.name} v${init.serverInfo?.version}`);
  if (init.instructions) {
    console.log(`instructions  ✓  ${init.instructions.split("\n")[0]} …`);
  }

  // Required by the spec: tells the server the client is ready.
  await rpc("notifications/initialized");

  const list = await rpc("tools/list", {}, 2);
  console.log(`tools/list    ✓  ${list.tools.length} tool(s)`);
  for (const t of list.tools) {
    console.log(`                 • ${t.name} — ${t.description.slice(0, 68)}…`);
  }

  const call = await rpc(
    "tools/call",
    { name: "echo", arguments: { message: "hello from check", times: 2 } },
    3
  );
  console.log(`tools/call    ✓  echo returned:`);
  console.log(
    call.content[0].text
      .split("\n")
      .map((l: string) => `                 ${l}`)
      .join("\n")
  );

  await checkLimits();

  console.log(`\nAll checks passed.\n`);
}

main().catch((e) => {
  console.error(`\n✗ ${e.message}\n`);
  console.error(`Is the server running?  npm run dev\n`);
  process.exit(1);
});
