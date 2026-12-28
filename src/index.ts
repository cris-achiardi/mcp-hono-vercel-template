import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { MAX_BODY_BYTES } from "./lib/limits.js";
import { mcpHandler } from "./mcp.js";
import { toolNames } from "./tools/index.js";
import { env, authEnabled, databaseConfigured, databaseEnabled } from "./lib/env.js";

// OPT-IN: delete these two imports and their uses below to strip OAuth entirely.
import { oauthRoutes } from "./auth/oauth.js";
import { requireAuth } from "./auth/middleware.js";

/**
 * The whole server.
 *
 * Vercel finds this file by convention — a default-exported Hono app at
 * `src/index.ts` needs no `api/` folder and no adapter. `vercel.json` sends
 * every non-static path to it.
 */
const app = new Hono();

// Say why the tools are missing, instead of leaving the deployer to guess.
if (databaseConfigured() && !databaseEnabled()) {
  console.warn(
    "Database tools are OFF: Supabase is configured but /mcp has no auth. " +
      "Set JWT_SECRET, or DATABASE_PUBLIC_ACCESS=true to publish them on purpose."
  );
}

// ─────────────────────────────────────────
// OAuth (no-ops unless JWT_SECRET is set)
// ─────────────────────────────────────────
app.route("/", oauthRoutes);

// ─────────────────────────────────────────
// MCP endpoint
// ─────────────────────────────────────────

// Order matters: the guard must be registered before the handler it protects.
app.use("/mcp/*", requireAuth);
app.use("/mcp", requireAuth);

// Must also come before the handler: mcp-handler reads the whole body into
// memory before the SDK's own size check runs.
const limitBody = bodyLimit({
  maxSize: MAX_BODY_BYTES,
  onError: (c) =>
    c.json(
      {
        jsonrpc: "2.0",
        error: { code: -32000, message: `Request body must not exceed ${MAX_BODY_BYTES} bytes` },
        id: null,
      },
      413,
      // The rest of the body is never read, so the connection cannot be reused:
      // on Node, the next request sent over it would fail.
      { Connection: "close" }
    ),
});
app.use("/mcp/*", limitBody);
app.use("/mcp", limitBody);

/**
 * Hand the raw Request to the MCP handler and return its Response untouched.
 *
 * `app.all` because the protocol uses POST for calls, GET to open a stream, and
 * DELETE to end a session. Both `/mcp` and `/mcp/*` are matched because clients
 * differ on the trailing segment.
 */
app.all("/mcp", (c) => mcpHandler(c.req.raw));
app.all("/mcp/*", (c) => mcpHandler(c.req.raw));

// ─────────────────────────────────────────
// Landing page
// ─────────────────────────────────────────

/**
 * A human-readable manifest at `/`. Not part of the MCP spec, but the fastest
 * way to confirm a deploy is live and see which optional modules switched on.
 */
app.get("/", (c) => {
  const origin = new URL(c.req.url).origin;
  return c.json({
    name: env.serverName,
    version: env.serverVersion,
    description: "MCP server built with Hono on Vercel",
    mcp_endpoint: `${origin}/mcp`,
    auth: authEnabled() ? "OAuth 2.0 — see /.well-known/oauth-authorization-server" : "none",
    modules: {
      oauth: authEnabled(),
      database: databaseEnabled(),
    },
    tools: toolNames(),
  });
});

/** Liveness probe for uptime monitors. */
app.get("/health", (c) => c.json({ status: "ok" }));

export default app;
