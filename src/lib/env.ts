/**
 * Typed, lazy environment access.
 *
 * Every optional module reads its config from here. Values are getters so they
 * resolve at call time, not import time — that keeps `scripts/dev.ts` free to
 * load a `.env` file before the app module graph reads anything.
 *
 * The rule that makes this template safe to clone: a missing variable turns a
 * feature OFF, it never crashes the server. Check the `*Enabled` flags before
 * touching a module's config.
 */
export const env = {
  /** Name advertised in the MCP `initialize` response and on the landing page. */
  get serverName(): string {
    return process.env.MCP_SERVER_NAME ?? "mcp-hono-vercel-template";
  },
  get serverVersion(): string {
    return process.env.MCP_SERVER_VERSION ?? "1.0.0";
  },

  /** OAuth module. Empty string = auth disabled (open server). */
  get jwtSecret(): string {
    return process.env.JWT_SECRET ?? "";
  },

  /** Database module. Both must be set for the Supabase tools to register. */
  get supabaseUrl(): string {
    return process.env.SUPABASE_URL ?? "";
  },
  get supabaseKey(): string {
    return process.env.SUPABASE_ANON_KEY ?? process.env.SUPABASE_SERVICE_KEY ?? "";
  },
  /** Optional non-public Postgres schema, e.g. "my_app". Blank = "public". */
  get supabaseSchema(): string {
    return process.env.SUPABASE_SCHEMA ?? "";
  },
};

/**
 * Auth is opt-in: set JWT_SECRET to require a bearer token on /mcp.
 * Left unset (the default after cloning) the server is open, so you can test
 * locally with zero setup.
 */
export function authEnabled(): boolean {
  return env.jwtSecret.length > 0;
}

/** Database tools register only when Supabase credentials are present. */
export function databaseEnabled(): boolean {
  return env.supabaseUrl.length > 0 && env.supabaseKey.length > 0;
}
