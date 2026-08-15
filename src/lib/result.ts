/**
 * Tool return-value helpers.
 *
 * Every MCP tool must return a `content` array. Tools in this template return
 * JSON as text, which is what models parse most reliably.
 */

export type ToolResult = {
  content: { type: "text"; text: string }[];
  isError?: boolean;
};

/** Successful result. Objects are pretty-printed; strings pass through as-is. */
export function ok(data: unknown): ToolResult {
  const text = typeof data === "string" ? data : JSON.stringify(data, null, 2);
  return { content: [{ type: "text", text }] };
}

/**
 * Failed result.
 *
 * Note `isError: true` — this is a *protocol-level* signal that tells the model
 * the call failed so it can recover, rather than silently treating the string
 * "Error: ..." as valid data. Prefer this over returning ok("Error: ...").
 */
export function err(message: string): ToolResult {
  return { content: [{ type: "text", text: `Error: ${message}` }], isError: true };
}

/**
 * Wrap a tool body so an unexpected throw becomes a clean tool error instead of
 * a 500 that the client cannot interpret.
 */
export async function guard(fn: () => Promise<ToolResult>): Promise<ToolResult> {
  try {
    return await fn();
  } catch (e) {
    return err(e instanceof Error ? e.message : String(e));
  }
}
