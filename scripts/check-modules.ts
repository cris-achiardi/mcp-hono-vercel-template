/**
 * Module exposure checker.
 *
 * Asks the app for tools/list under different env configurations and compares
 * the answer with what each one is meant to expose. Runs the app in-process: no
 * server, no database, no network.
 *
 *   npm run check:modules
 */

import app from "../src/index.js";

const BASE = ["echo", "convert-length"];
const WITH_DB = [...BASE, "search-items", "get-item"];

const url = { SUPABASE_URL: "http://127.0.0.1:1" };
const anon = { ...url, SUPABASE_ANON_KEY: "test-anon-key" };
const service = { ...url, SUPABASE_SERVICE_KEY: "test-service-key" };
const auth = {
  JWT_SECRET: "test-secret",
  OAUTH_CLIENT_ID: "test-client",
  OAUTH_CLIENT_SECRET: "test-client-secret",
};
const open = { DATABASE_PUBLIC_ACCESS: "true" };

const CASES: { name: string; vars: Record<string, string>; expected: string[] }[] = [
  { name: "no configuration", vars: {}, expected: BASE },
  { name: "service key only", vars: service, expected: BASE },
  { name: "service key + auth", vars: { ...service, ...auth }, expected: BASE },
  { name: "service key + public access", vars: { ...service, ...open }, expected: BASE },
  { name: "anon key, no auth", vars: anon, expected: BASE },
  { name: "anon key, public access = false", vars: { ...anon, DATABASE_PUBLIC_ACCESS: "false" }, expected: BASE },
  { name: "anon key + auth", vars: { ...anon, ...auth }, expected: WITH_DB },
  { name: "anon key + public access", vars: { ...anon, ...open }, expected: WITH_DB },
];

const VARS = Object.keys({ ...anon, ...service, ...auth, ...open });

/** Config is read at call time, so setting process.env between calls is enough. */
function configure(vars: Record<string, string>) {
  for (const key of VARS) delete process.env[key];
  Object.assign(process.env, vars);
}

async function getToken(): Promise<string> {
  const res = await app.request("/oauth/token", {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: auth.OAUTH_CLIENT_ID,
      client_secret: auth.OAUTH_CLIENT_SECRET,
    }),
  });
  return (await res.json()).access_token;
}

async function listTools(token?: string): Promise<string[]> {
  const res = await app.request("/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
  });
  if (!res.ok) throw new Error(`tools/list → HTTP ${res.status}`);
  const raw = await res.text();
  const data = raw.split("\n").find((l) => l.startsWith("data:"));
  return JSON.parse(data ? data.slice(5) : raw).result.tools.map((t: { name: string }) => t.name);
}

let failed = 0;
for (const { name, vars, expected } of CASES) {
  configure(vars);
  const listed = await listTools(vars.JWT_SECRET ? await getToken() : undefined);
  const landing = (await (await app.request("/")).json()).tools;
  // The landing page keeps its own list by hand, so check that it agrees.
  const pass = [listed, landing].every((got) => String(got) === String(expected));
  if (!pass) failed++;
  console.log(`${pass ? "✓" : "✗"}  ${name}: ${listed.join(", ")}`);
}

console.log(failed ? `\n${failed} of ${CASES.length} failed.\n` : `\nAll ${CASES.length} checks passed.\n`);
// Exit explicitly: mcp-handler keeps a cleanup timer running.
process.exit(failed ? 1 : 0);
