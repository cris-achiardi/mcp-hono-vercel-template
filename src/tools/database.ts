import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { ok, err } from "../lib/result.js";
import { env } from "../lib/env.js";

/**
 * OPT-IN MODULE — reading from a database.
 *
 * Registers only when SUPABASE_URL + SUPABASE_ANON_KEY are set AND auth is on
 * (JWT_SECRET), or DATABASE_PUBLIC_ACCESS=true. See `databaseEnabled()` in
 * lib/env.ts. Don't need it? Delete this file and its two lines in
 * tools/index.ts.
 *
 * Swap Supabase for Postgres/MySQL/an HTTP API by replacing the client below —
 * the tool shape stays identical.
 */

/**
 * Loosely-typed client. Generate real types with
 * `supabase gen types typescript` and swap `any` for your Database type to get
 * autocomplete and compile-time column checking across every tool.
 */
type Client = SupabaseClient<any, any, any, any, any>;

let client: Client | null = null;

/** Created once per warm serverless instance and reused across invocations. */
function db(): Client {
  if (client) return client;
  client = createClient(env.supabaseUrl, env.supabaseKey, {
    ...(env.supabaseSchema ? { db: { schema: env.supabaseSchema } } : {}),
  }) as Client;
  return client;
}

/** Rename to your real table, or accept it as a tool argument. */
const TABLE = process.env.SUPABASE_TABLE ?? "items";

/**
 * Columns the tools may return. Listed explicitly so a column added to the
 * table later stays private until you add it here.
 */
const COLUMNS = "id, name, created_at";

export function registerDatabaseTools(server: McpServer): void {
  server.tool(
    "search-items",
    `Search rows in the "${TABLE}" table by name, newest first. Returns ${COLUMNS}.`,
    {
      query: z
        .string()
        .optional()
        .describe("Case-insensitive partial match on the name column"),
      limit: z
        .number()
        .int()
        .min(1)
        .max(50)
        .default(10)
        .describe("Max rows to return (1-50, default 10)"),
    },
    async ({ query, limit }) => {
      let q = db().from(TABLE).select(COLUMNS).order("created_at", { ascending: false }).limit(limit);

      // Bound every query. An unbounded select can blow the function's memory
      // and flood the model's context window with tokens it cannot use.
      if (query) q = q.ilike("name", `%${query}%`);

      const { data, error } = await q;
      if (error) return err(error.message);

      return ok({ count: data?.length ?? 0, rows: data ?? [] });
    }
  );

  server.tool(
    "get-item",
    `Fetch a single row from "${TABLE}" by its id. Returns ${COLUMNS}.`,
    {
      id: z.string().min(1).describe("The row's primary key"),
    },
    async ({ id }) => {
      const { data, error } = await db().from(TABLE).select(COLUMNS).eq("id", id).single();
      if (error) return err(error.message);
      return ok(data);
    }
  );
}
