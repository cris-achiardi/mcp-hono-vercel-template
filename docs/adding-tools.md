# Adding tools

The whole loop: copy a file, edit it, register it.

```bash
cp src/tools/echo.ts src/tools/my-tool.ts
```

Then add two lines to `src/tools/index.ts`:

```ts
import { registerMyTool } from "./my-tool.js";

export function registerTools(server: McpServer): void {
  registerEchoTool(server);
  registerMyTool(server);        // ← yours
}
```

`npm run dev` reloads, `npm run check` confirms the model can see and call it.

## Anatomy

```ts
server.tool(
  "search-orders",                                        // 1
  "Search orders by customer or status, newest first.",   // 2
  {                                                       // 3
    customer: z.string().optional().describe("Customer name, partial match"),
    limit: z.number().int().min(1).max(50).default(10).describe("Max rows (1-50)"),
  },
  async ({ customer, limit }) => {                        // 4
    const rows = await db.findOrders(customer, limit);
    return ok({ count: rows.length, rows });
  }
);
```

1. **Name** — kebab-case, verb-first. What the model calls.
2. **Description** — the model's only guide for *when* to use this. See below.
3. **Schema** — a plain object of Zod validators. **Not** wrapped in `z.object()`.
4. **Handler** — receives parsed, validated arguments.

## Descriptions decide whether your tool gets used

The tool list is injected into the model's context window. The description is a prompt, and it is competing with every other tool for selection.

| Weak | Strong |
|---|---|
| "Gets data" | "Search orders by customer or status, newest first. Returns id, total, and placed_at." |
| "Calculator" | "Convert a length between units. Use instead of doing the arithmetic yourself." |
| "User endpoint" | "Fetch one user's full profile by id. Call search-users first if you only have a name." |

What earns its place:

- **What it returns**, concretely — field names beat "the data".
- **When to prefer it** over a neighbour: *"prefer this over calling search-foods in a loop"*.
- **What it costs**, if it's expensive: *"hits a rate-limited external API — batch your lookups"*.

Cross-reference sibling tools by name. That is how you teach a multi-step workflow without writing an agent.

## Schema patterns

```ts
{
  // Always bound anything that returns rows. An unbounded query floods the
  // model's context with tokens it cannot use, and can OOM the function.
  limit: z.number().int().min(1).max(50).default(10).describe("Max results (1-50)"),

  // Enums are self-documenting and unambiguous — prefer them over free strings.
  status: z.enum(["pending", "shipped", "cancelled"]).optional().describe("Filter by status"),

  // Defaults mean the model can call the tool with almost no arguments.
  format: z.string().default("json").describe("Output format"),

  // Nested objects work, but each level is one more thing to get wrong. Stay flat.
  range: z.object({
    from: z.string().describe("ISO date, inclusive"),
    to: z.string().describe("ISO date, inclusive"),
  }).optional().describe("Restrict to a date range"),
}
```

Every field gets a `.describe()`. It is surfaced to the model verbatim.

**Batch before loop.** If a model might call your tool five times in a row, give it an array parameter and one call. `nutrition-plan-mcp` ships `batch-search-foods` alongside `search-foods` for exactly this reason, and says so in its instructions.

## Errors

```ts
import { ok, err, guard } from "../lib/result.js";

// Expected failure — the model reads this and can correct itself.
if (!row) return err(`No order found with id "${id}". Use search-orders to find one.`);

// Unexpected failure — guard() turns a throw into a clean tool error
// instead of a 500 the client cannot interpret.
return guard(async () => {
  const data = await flakyExternalApi();
  return ok(data);
});
```

`err()` sets `isError: true`, the protocol's failure flag. Returning `ok("Error: ...")` instead makes the failure look like valid data, and the model will reason over it as if it were a result.

Write error messages **for the model**: say what went wrong *and* what to try next.

## Validating what Zod cannot

Zod checks shape and range. Domain rules belong in the handler — and returning the valid options lets the model self-correct in one turn:

```ts
const VALID_COLUMNS = new Set(["price", "created_at", "name"]);

if (!VALID_COLUMNS.has(sortBy)) {
  return err(`Unknown column "${sortBy}". Valid: ${[...VALID_COLUMNS].join(", ")}`);
}
```

This matters most where a parameter reaches a query. Never interpolate a model-supplied string into SQL or a column name without checking it against an allow-list like this one.

## Returning data

Return JSON as text — models parse it reliably:

```ts
return ok({ count: rows.length, rows });      // object → pretty-printed JSON
return ok("Deleted 3 records.");              // string → passed through
```

Return only fields the model needs. Dropping internal ids, blobs, and audit columns is the cheapest context saving available.

## Testing

```bash
npm run check                                 # local
npm run check -- https://your-app.vercel.app  # deployed
```

To exercise a specific tool, edit the `tools/call` block in `scripts/check.ts`, or call it directly:

```bash
curl -s -X POST http://localhost:3000/mcp \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call",
       "params":{"name":"echo","arguments":{"message":"hi"}}}'
```

The `Accept` header must list **both** types. A Streamable-HTTP server may answer either way, and omitting one is the usual cause of a surprise `406`.

## Keep the list short

Five sharply-scoped tools get used correctly far more often than thirty overlapping ones. When tools blur together the model picks wrong, and every unused tool still costs context on every request.

If two tools share most of their logic, make it one tool with a mode parameter. If a tool serves static reference data, it probably shouldn't be a tool at all — publish it under `public/kb/` and point to it from your server `instructions` (see [architecture.md](architecture.md#the-static-knowledge-base-pattern)).
