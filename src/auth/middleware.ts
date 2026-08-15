import type { MiddlewareHandler } from "hono";
import { jwtVerify } from "jose";
import { env, authEnabled } from "../lib/env.js";
import { lookupClient } from "./oauth.js";

/**
 * Bearer-token guard for the /mcp routes.
 *
 * Fails OPEN when JWT_SECRET is unset — that is what lets a fresh clone run
 * with zero configuration. Set JWT_SECRET in Vercel and the same code starts
 * enforcing, with no edit here.
 *
 * If your server exposes anything private, treat JWT_SECRET as required: see
 * docs/auth.md for the one-line change that makes it fail closed instead.
 */
export const requireAuth: MiddlewareHandler = async (c, next) => {
  if (!authEnabled()) return next();

  const header = c.req.header("Authorization");
  if (!header?.startsWith("Bearer ")) {
    return unauthorized(c, "Bearer token required");
  }

  try {
    const { payload } = await jwtVerify(
      header.slice(7),
      new TextEncoder().encode(env.jwtSecret)
    );

    // Re-check the client on every request. Without this, a token stays usable
    // for its full lifetime after you revoke the account.
    const client = await lookupClient(String(payload.sub));
    if (!client?.active) return unauthorized(c, "Account revoked");

    // Downstream handlers can read who is calling.
    c.set("clientId", String(payload.sub));
    c.set("role", String(payload.role ?? "user"));
    return next();
  } catch {
    // Covers bad signature, malformed token, and expiry.
    return unauthorized(c, "Invalid or expired token");
  }
};

/**
 * 401 with a WWW-Authenticate header.
 *
 * The `resource_metadata` pointer is what makes a client that hit your server
 * cold discover the login flow on its own — without it, Claude.ai shows a bare
 * auth error instead of opening the connector's sign-in window.
 */
function unauthorized(c: Parameters<MiddlewareHandler>[0], description: string) {
  const issuer = new URL(c.req.url).origin;
  c.header(
    "WWW-Authenticate",
    `Bearer error="invalid_token", error_description="${description}", ` +
      `resource_metadata="${issuer}/.well-known/oauth-protected-resource"`
  );
  return c.json({ error: "unauthorized", error_description: description }, 401);
}
