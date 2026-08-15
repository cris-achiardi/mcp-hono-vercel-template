import { createMcpHandler } from "mcp-handler";
import { registerTools } from "./tools/index.js";
import { env } from "./lib/env.js";

/**
 * Server instructions — a system prompt for your whole server.
 *
 * The client shows this to the model once, before any tool is called. It is the
 * cheapest, highest-leverage tuning available: use it to state what the server
 * is for, which tool to reach for first, and any rule that stops the model
 * misusing an expensive tool. Keep it tight; it costs context on every session.
 */
const INSTRUCTIONS = [
  `# ${env.serverName}`,
  "",
  "## PURPOSE",
  "Describe in one or two lines what this server is for and who it serves.",
  "",
  "## TOOLS",
  "- echo: connection check — confirms arguments arrive intact.",
  "- convert-length: deterministic unit conversion. Use it instead of doing the arithmetic yourself.",
  "",
  "## ROUTING",
  "State the cheap path before the expensive one, e.g. 'prefer one batch call over looping single lookups'.",
].join("\n");

/**
 * The MCP handler.
 *
 * `createMcpHandler` builds a stateless Streamable-HTTP endpoint: it takes a
 * standard `Request` and returns a standard `Response`. That is precisely what
 * Hono hands us via `c.req.raw`, which is why these two compose with no adapter.
 *
 * Stateless matters on Vercel — each request may hit a different instance, so
 * nothing may be held in memory between calls.
 */
export const mcpHandler = createMcpHandler(
  (server) => {
    registerTools(server);
  },
  {
    serverInfo: {
      name: env.serverName,
      version: env.serverVersion,
    },
    instructions: INSTRUCTIONS,
  },
  {
    // Routes are mounted by Hono at /mcp, so the handler treats paths as
    // relative to the app root.
    basePath: "/",
    // Ceiling in seconds for a single tool call. Vercel's own function limit
    // still applies on top of this (60s on Hobby, higher on Pro).
    maxDuration: 60,
    // Request/response logging in the Vercel function logs. Turn off if noisy.
    verboseLogs: true,
  }
);
