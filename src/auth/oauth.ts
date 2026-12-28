import { Hono } from "hono";
import { SignJWT } from "jose";
import { env } from "../lib/env.js";

/**
 * OPT-IN MODULE — OAuth 2.0 for remote MCP clients.
 *
 * Active only when JWT_SECRET is set. Don't need auth? Delete the src/auth
 * folder and its two imports in src/index.ts.
 *
 * Implements the two grants a remote MCP server actually needs:
 *   - authorization_code + PKCE — what Claude.ai's "Add connector" flow uses.
 *   - client_credentials        — for scripts and CI talking to your server.
 *
 * Both mint the same HS256 JWT, which src/auth/middleware.ts verifies.
 */

// ─────────────────────────────────────────
// Client store
// ─────────────────────────────────────────

export type OAuthClient = { id: string; secret: string; role: string; active: boolean };

/**
 * Single client from env — enough to get a private server running today.
 *
 * To support multiple users with revocation, replace this function body with a
 * table lookup (this is exactly what nutrition-plan-mcp does):
 *
 *   const { data } = await supabase
 *     .from("oauth_clients").select("id, secret, role, active")
 *     .eq("id", id).single();
 *   return data;
 *
 * The signature is already async so that swap needs no other change.
 */
export async function lookupClient(id: string): Promise<OAuthClient | null> {
  const expectedId = process.env.OAUTH_CLIENT_ID ?? "";
  const expectedSecret = process.env.OAUTH_CLIENT_SECRET ?? "";
  if (!expectedId || id !== expectedId) return null;
  return { id: expectedId, secret: expectedSecret, role: "user", active: true };
}

// ─────────────────────────────────────────
// Token minting
// ─────────────────────────────────────────

const TOKEN_TTL = "24h";

function jwtSecret(): Uint8Array {
  return new TextEncoder().encode(env.jwtSecret);
}

async function mintToken(clientId: string, role: string): Promise<string> {
  return new SignJWT({ role })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(clientId)
    .setIssuedAt()
    // Always expire tokens. A JWT with no `exp` is valid forever and cannot be
    // withdrawn without rotating JWT_SECRET for every client at once.
    .setExpirationTime(TOKEN_TTL)
    .sign(jwtSecret());
}

// ─────────────────────────────────────────
// Authorization-code store
// ─────────────────────────────────────────

/**
 * Codes live in memory and expire in 5 minutes.
 *
 * CAVEAT: serverless instances are not shared. The authorize → token exchange
 * normally lands on the same warm instance and works, but under a cold start
 * between the two steps the code is lost and the client retries. For a server
 * with real users, persist these in your database instead — same three fields.
 */
const authCodes = new Map<
  string,
  { clientId: string; codeChallenge: string; redirectUri: string; expiresAt: number }
>();

function sweepExpired(): void {
  const now = Date.now();
  for (const [code, entry] of authCodes) {
    if (entry.expiresAt < now) authCodes.delete(code);
  }
}

/**
 * Exact match against the configured list. The one exception is loopback: a
 * native client picks a free port at run time, so RFC 8252 section 7.3 says to
 * ignore the port there.
 */
function redirectAllowed(uri: string): boolean {
  if (env.oauthRedirectUris.includes(uri)) return true;
  if (!URL.canParse(uri)) return false;
  const url = new URL(uri);
  if (url.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return false;
  url.port = "";
  return env.oauthRedirectUris.includes(url.toString());
}

/** The client, only when it is active and the secret is right. */
async function authenticateClient(id: string, secret: string): Promise<OAuthClient | null> {
  const client = await lookupClient(id);
  if (!client?.active || !client.secret || !timingSafeEqual(client.secret, secret)) return null;
  return client;
}

/** base64url(SHA-256(verifier)) — the PKCE "S256" challenge method. */
async function s256(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

// ─────────────────────────────────────────
// Routes
// ─────────────────────────────────────────

export const oauthRoutes = new Hono();

/**
 * Discovery. A client given only your server URL fetches this to learn where to
 * send the user and where to exchange the code. Claude.ai calls it first.
 */
oauthRoutes.get("/.well-known/oauth-authorization-server", (c) => {
  const issuer = new URL(c.req.url).origin;
  return c.json({
    issuer,
    authorization_endpoint: `${issuer}/oauth/authorize`,
    token_endpoint: `${issuer}/oauth/token`,
    token_endpoint_auth_methods_supported: ["client_secret_post"],
    grant_types_supported: ["authorization_code", "client_credentials"],
    response_types_supported: ["code"],
    code_challenge_methods_supported: ["S256"],
  });
});

/**
 * Tells a client which authorization server guards this MCP resource. The
 * 401 from middleware.ts points here via the WWW-Authenticate header.
 */
oauthRoutes.get("/.well-known/oauth-protected-resource", (c) => {
  const issuer = new URL(c.req.url).origin;
  return c.json({
    resource: issuer,
    authorization_servers: [issuer],
  });
});

/**
 * Step 1 — the user's browser lands here.
 *
 * This template AUTO-APPROVES a known client_id: it issues a code and redirects
 * straight back. A client_id is not a secret, so the code alone must never be
 * enough: it only goes to a registered redirect_uri, and /oauth/token asks for
 * the client_secret and the PKCE verifier. That is correct for a server whose
 * clients you provision yourself. If you ever open registration up, render a
 * real consent screen here and only issue the code after the user approves.
 */
oauthRoutes.get("/oauth/authorize", async (c) => {
  const clientId = c.req.query("client_id");
  const redirectUri = c.req.query("redirect_uri");
  const state = c.req.query("state");
  const codeChallenge = c.req.query("code_challenge") ?? "";
  const method = c.req.query("code_challenge_method");

  if (c.req.query("response_type") !== "code") {
    return c.json({ error: "unsupported_response_type" }, 400);
  }
  if (!clientId || !redirectUri) {
    return c.json(
      { error: "invalid_request", error_description: "client_id and redirect_uri are required" },
      400
    );
  }
  // Answer here instead of redirecting: an unregistered URI must receive nothing.
  if (!redirectAllowed(redirectUri)) {
    return c.json(
      { error: "invalid_request", error_description: "redirect_uri is not registered" },
      400
    );
  }
  // A SHA-256 digest in base64url is always 43 characters.
  if (method !== "S256" || !/^[\w-]{43}$/.test(codeChallenge)) {
    return c.json(
      { error: "invalid_request", error_description: "PKCE with S256 is required" },
      400
    );
  }

  const client = await lookupClient(clientId);
  if (!client || !client.active) {
    return c.json({ error: "invalid_client" }, 401);
  }

  sweepExpired();
  const code = crypto.randomUUID();
  authCodes.set(code, {
    clientId,
    codeChallenge,
    redirectUri,
    expiresAt: Date.now() + 5 * 60 * 1000,
  });

  const url = new URL(redirectUri);
  url.searchParams.set("code", code);
  if (state) url.searchParams.set("state", state);
  return c.redirect(url.toString());
});

/**
 * Step 2 — the client exchanges its code for a bearer token, or asks for one
 * directly with client_credentials. Both need the client_secret.
 */
oauthRoutes.post("/oauth/token", async (c) => {
  const body = await c.req.parseBody();
  const grantType = body["grant_type"] as string | undefined;
  const clientId = body["client_id"] as string | undefined;
  const clientSecret = body["client_secret"] as string | undefined;

  if (grantType !== "authorization_code" && grantType !== "client_credentials") {
    return c.json({ error: "unsupported_grant_type" }, 400);
  }
  if (!clientId || !clientSecret) {
    return c.json(
      { error: "invalid_request", error_description: "client_id and client_secret are required" },
      400
    );
  }

  const client = await authenticateClient(clientId, clientSecret);
  if (!client) return c.json({ error: "invalid_client" }, 401);

  if (grantType === "authorization_code") {
    const code = body["code"] as string | undefined;
    const codeVerifier = body["code_verifier"] as string | undefined;
    const redirectUri = body["redirect_uri"] as string | undefined;

    if (!code) {
      return c.json({ error: "invalid_request", error_description: "code is required" }, 400);
    }

    const stored = authCodes.get(code);
    // Single use: delete on sight, valid or not, so a leaked code cannot be replayed.
    authCodes.delete(code);

    if (!stored || stored.expiresAt < Date.now() || stored.clientId !== client.id) {
      return c.json(
        { error: "invalid_grant", error_description: "Code is invalid or expired" },
        400
      );
    }
    if (redirectUri && redirectUri !== stored.redirectUri) {
      return c.json(
        { error: "invalid_grant", error_description: "redirect_uri mismatch" },
        400
      );
    }

    // The verifier is MANDATORY. Treating a missing one as "skip the check"
    // would let whoever stole the code bypass PKCE by omitting the field.
    if (!codeVerifier || (await s256(codeVerifier)) !== stored.codeChallenge) {
      return c.json(
        { error: "invalid_grant", error_description: "PKCE verification failed" },
        400
      );
    }
  }

  return c.json({
    access_token: await mintToken(client.id, client.role),
    token_type: "Bearer",
    expires_in: 86400,
  });
});

/**
 * Constant-time string compare. A plain `===` returns as soon as two bytes
 * differ, and that timing difference can leak the secret one character at a time.
 */
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
