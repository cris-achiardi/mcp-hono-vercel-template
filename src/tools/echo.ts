import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ok } from "../lib/result.js";

/**
 * The smallest possible tool — copy this file as the starting point for your own.
 *
 * Anatomy of `server.tool(...)`:
 *   1. name        — kebab-case. This is what the model calls.
 *   2. description — the model's ONLY guide for when to use this tool. Say what
 *                    it returns and when to reach for it. This is prompt
 *                    engineering, not documentation; vague text = unused tool.
 *   3. schema      — a plain object of Zod validators (NOT z.object({...})).
 *                    `.describe()` on each field is surfaced to the model.
 *   4. handler     — receives parsed, validated args. Returns a ToolResult.
 */
export function registerEchoTool(server: McpServer): void {
  server.tool(
    "echo",
    "Echo a message back, optionally repeated. Use to verify the MCP connection is alive and that arguments arrive correctly.",
    {
      message: z.string().min(1).describe("The text to echo back"),
      times: z
        .number()
        .int()
        .min(1)
        .max(10)
        .default(1)
        .describe("How many times to repeat the message (1-10)"),
    },
    async ({ message, times }) => {
      return ok({
        echoed: Array.from({ length: times }, () => message),
        received_at: new Date().toISOString(),
      });
    }
  );
}
