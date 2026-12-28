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

  /**
   * Where /oauth/authorize may send a code, comma-separated. Defaults to the
   * callback that claude.ai documents for web, desktop and mobile.
   */
  get oauthRedirectUris(): string[] {
    const listed = process.env.OAUTH_REDIRECT_URIS || "https://claude.ai/api/mcp/auth_callback";
    return listed.split(",").map((uri) => uri.trim()).filter(Boolean);
  },

  /** Database module. See `databaseEnabled()` for when the tools register. */
  get supabaseUrl(): string {
    return process.env.SUPABASE_URL ?? "";
  },
  /**
   * The anon key only. A service-role key bypasses row-level security, so it is
   * deliberately not accepted as a fallback.
   */
  get supabaseKey(): string {
    return process.env.SUPABASE_ANON_KEY ?? "";
  },
  /** Explicit opt-in to serve the database tools without auth. Only "true" counts. */
  get databasePublicAccess(): boolean {
    return process.env.DATABASE_PUBLIC_ACCESS === "true";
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

/** Supabase credentials are present. Not enough on its own to expose the tools. */
export function databaseConfigured(): boolean {
  return env.supabaseUrl.length > 0 && env.supabaseKey.length > 0;
}

/**
 * Database tools register only when credentials are present AND auth is turned
 * on, so adding credentials alone never publishes a table. Set
 * DATABASE_PUBLIC_ACCESS=true to serve them on an open server on purpose.
 */
export function databaseEnabled(): boolean {
  return databaseConfigured() && (authEnabled() || env.databasePublicAccess);
}
