/**
 * Request limits for /mcp.
 *
 * Sized for tools that take a few short arguments. If one of yours needs a
 * bigger input, raise these to just above the largest call it has to accept.
 */

/** Largest request body in bytes. Anything bigger gets a 413 before it is parsed. */
export const MAX_BODY_BYTES = 256 * 1024;

/**
 * Most array elements plus object keys in one tool call's arguments. A small
 * body can still hold a huge array, and validating it is what costs memory.
 */
export const MAX_TOOL_INPUT_ELEMENTS = 1_000;

// JSON-RPC batches are capped at 100 messages by the MCP SDK itself.
