import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { databaseEnabled } from "../lib/env.js";
import { registerEchoTool } from "./echo.js";
import { registerConvertTool } from "./convert.js";
import { registerDatabaseTools } from "./database.js";

/**
 * THE TOOL REGISTRY — this is the file you edit most.
 *
 * To add a tool:
 *   1. Copy src/tools/echo.ts to src/tools/your-tool.ts and edit it.
 *   2. Import its register function above.
 *   3. Call it below.
 *
 * Keep the list short and each tool sharply scoped. A server with 5 well-named
 * tools is used correctly far more often than one with 30 overlapping ones.
 */
export function registerTools(server: McpServer): void {
  registerEchoTool(server);
  registerConvertTool(server);

  // Registers only when Supabase is configured and /mcp is authenticated (or
  // public access is explicitly allowed), so a fresh clone runs with no
  // configuration and credentials alone never expose a table.
  if (databaseEnabled()) {
    registerDatabaseTools(server);
  }
}

/**
 * Names advertised on the landing page (`GET /`). Kept in sync by hand — it is
 * documentation for humans, not the protocol's source of truth. Clients always
 * discover the real list via the MCP `tools/list` method.
 */
export function toolNames(): string[] {
  const names = ["echo", "convert-length"];
  if (databaseEnabled()) names.push("search-items", "get-item");
  return names;
}
