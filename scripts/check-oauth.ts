/**
 * OAuth flow checker.
 *
 * Walks the authorization-code and client-credentials flows, including the
 * requests that must be refused. Runs the app in-process: no server, no network.
 *
 *   npm run check:oauth
 */

import { createHash } from "node:crypto";
import app from "../src/index.js";

const CLAUDE = "https://claude.ai/api/mcp/auth_callback";
const ID = "test-client";
const SECRET = "test-client-secret";
const VERIFIER = "test-verifier-test-verifier-test-verifier-0123";
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");

type Fields = Record<string, string | undefined>;

function params(fields: Fields): URLSearchParams {
  const set = Object.entries(fields).filter((e): e is [string, string] => e[1] !== undefined);
  return new URLSearchParams(set);
}

function configure(redirectUris?: string, secret = SECRET) {
  Object.assign(process.env, { JWT_SECRET: "test-secret", OAUTH_CLIENT_ID: ID, OAUTH_CLIENT_SECRET: secret });
  delete process.env.OAUTH_REDIRECT_URIS;
  if (redirectUris !== undefined) process.env.OAUTH_REDIRECT_URIS = redirectUris;
}

async function authorize(changes: Fields = {}) {
  const query = params({
    response_type: "code",
    client_id: ID,
    redirect_uri: CLAUDE,
    state: "s1",
    code_challenge: CHALLENGE,
    code_challenge_method: "S256",
    ...changes,
  });
  const res = await app.request(`/oauth/authorize?${query}`);
  const location = res.headers.get("location");
  return { status: res.status, location: location ? new URL(location) : null };
}

async function token(fields: Fields) {
  const res = await app.request("/oauth/token", { method: "POST", body: params(fields) });
  return { status: res.status, body: await res.json() };
}

/** Exchange a fresh code, with some of the fields changed or removed. */
async function exchange(changes: Fields = {}, code?: string) {
  code ??= (await authorize()).location?.searchParams.get("code") ?? undefined;
  return token({
    grant_type: "authorization_code",
    code,
    redirect_uri: CLAUDE,
    client_id: ID,
    client_secret: SECRET,
    code_verifier: VERIFIER,
    ...changes,
  });
}

const refusedAuthorize = async (changes: Fields) => {
  const { status, location } = await authorize(changes);
  return status === 400 && location === null;
};
const refusedToken = (res: Awaited<ReturnType<typeof token>>, status: number) =>
  res.status === status && !("access_token" in res.body);

const CASES: { name: string; redirectUris?: string; secret?: string; run: () => Promise<boolean> }[] = [
  {
    name: "full flow gives a token that opens /mcp",
    run: async () => {
      const { location } = await authorize();
      if (location?.origin + (location?.pathname ?? "") !== CLAUDE) return false;
      if (location?.searchParams.get("state") !== "s1") return false;
      const res = await exchange({}, location.searchParams.get("code")!);
      const mcp = await app.request("/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          Authorization: `Bearer ${res.body.access_token}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      });
      return res.status === 200 && mcp.status === 200;
    },
  },
  { name: "authorize: unregistered redirect_uri refused", run: () => refusedAuthorize({ redirect_uri: "https://other.example/cb" }) },
  { name: "authorize: registered URI as a prefix refused", run: () => refusedAuthorize({ redirect_uri: `${CLAUDE}/../x` }) },
  { name: "authorize: registered host as userinfo refused", run: () => refusedAuthorize({ redirect_uri: "https://claude.ai@other.example/api/mcp/auth_callback" }) },
  { name: "authorize: malformed redirect_uri refused", run: () => refusedAuthorize({ redirect_uri: "not a url" }) },
  { name: "authorize: loopback refused by default", run: () => refusedAuthorize({ redirect_uri: "http://localhost:3118/callback" }) },
  { name: "authorize: missing code_challenge refused", run: () => refusedAuthorize({ code_challenge: undefined }) },
  { name: "authorize: malformed code_challenge refused", run: () => refusedAuthorize({ code_challenge: "short" }) },
  { name: "authorize: plain challenge refused", run: () => refusedAuthorize({ code_challenge_method: "plain" }) },
  { name: "authorize: missing challenge method refused", run: () => refusedAuthorize({ code_challenge_method: undefined }) },
  { name: "token: code without client_secret refused", run: async () => refusedToken(await exchange({ client_secret: undefined }), 400) },
  { name: "token: code without client_id refused", run: async () => refusedToken(await exchange({ client_id: undefined }), 400) },
  { name: "token: code with a wrong secret refused", run: async () => refusedToken(await exchange({ client_secret: "wrong" }), 401) },
  { name: "token: code without verifier refused", run: async () => refusedToken(await exchange({ code_verifier: undefined }), 400) },
  { name: "token: code with a wrong verifier refused", run: async () => refusedToken(await exchange({ code_verifier: "x".repeat(43) }), 400) },
  { name: "token: different redirect_uri refused", run: async () => refusedToken(await exchange({ redirect_uri: "https://other.example/cb" }), 400) },
  {
    name: "token: code works once",
    run: async () => {
      const code = (await authorize()).location!.searchParams.get("code")!;
      return (await exchange({}, code)).status === 200 && refusedToken(await exchange({}, code), 400);
    },
  },
  {
    name: "token: a failed client login does not use up the code",
    run: async () => {
      const code = (await authorize()).location!.searchParams.get("code")!;
      return refusedToken(await exchange({ client_secret: "wrong" }, code), 401) && (await exchange({}, code)).status === 200;
    },
  },
  {
    name: "token: expired code refused",
    run: async () => {
      const code = (await authorize()).location!.searchParams.get("code")!;
      const now = Date.now;
      Date.now = () => now() + 5 * 60 * 1000 + 1;
      try {
        return refusedToken(await exchange({}, code), 400);
      } finally {
        Date.now = now;
      }
    },
  },
  {
    name: "token: code issued to another client refused",
    run: async () => {
      const code = (await authorize()).location!.searchParams.get("code")!;
      process.env.OAUTH_CLIENT_ID = "second-client";
      return refusedToken(await exchange({ client_id: "second-client" }, code), 400);
    },
  },
  { name: "token: server without OAUTH_CLIENT_SECRET refuses an empty one", secret: "", run: async () => refusedToken(await exchange({ client_secret: "" }), 400) },
  { name: "client_credentials: right secret accepted", run: async () => (await token({ grant_type: "client_credentials", client_id: ID, client_secret: SECRET })).status === 200 },
  { name: "client_credentials: wrong secret refused", run: async () => refusedToken(await token({ grant_type: "client_credentials", client_id: ID, client_secret: "wrong" }), 401) },
  {
    name: "OAUTH_REDIRECT_URIS: listed loopback accepted on any port",
    redirectUris: `${CLAUDE}, http://localhost/callback`,
    run: async () =>
      (await authorize({ redirect_uri: "http://localhost:3118/callback" })).location?.port === "3118" &&
      (await authorize()).status === 302 &&
      (await refusedAuthorize({ redirect_uri: "http://localhost:3118/other" })) &&
      (await refusedAuthorize({ redirect_uri: "http://localhost.other.example:3118/callback" })),
  },
  {
    name: "OAUTH_REDIRECT_URIS: port is not ignored for other hosts",
    redirectUris: "https://app.example/cb",
    run: async () =>
      (await authorize({ redirect_uri: "https://app.example/cb" })).status === 302 &&
      (await refusedAuthorize({ redirect_uri: "https://app.example:8443/cb" })) &&
      (await refusedAuthorize({})),
  },
];

let failed = 0;
for (const { name, redirectUris, secret, run } of CASES) {
  configure(redirectUris, secret);
  const pass = await run().catch(() => false);
  if (!pass) failed++;
  console.log(`${pass ? "✓" : "✗"}  ${name}`);
}

console.log(failed ? `\n${failed} of ${CASES.length} failed.\n` : `\nAll ${CASES.length} checks passed.\n`);
// Exit explicitly: mcp-handler keeps a cleanup timer running.
process.exit(failed ? 1 : 0);
