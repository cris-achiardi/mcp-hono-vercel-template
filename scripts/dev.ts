/**
 * Local dev server.
 *
 * Runs the exact same Hono app Vercel runs, on plain Node — so `npm run dev`
 * works with no Vercel account and no login. `vercel dev` also works if you
 * prefer to exercise the real platform routing.
 */
import { serve } from "@hono/node-server";

// Load .env BEFORE importing the app, since modules read config on first use.
try {
  process.loadEnvFile(".env");
  console.log("Loaded .env");
} catch {
  console.log("No .env file — running with defaults (all optional modules off)");
}

const { default: app } = await import("../src/index.js");

const port = Number(process.env.PORT ?? 3000);

serve({ fetch: app.fetch, port }, (info) => {
  const base = `http://localhost:${info.port}`;
  console.log(`\n  ${base}          landing page / module status`);
  console.log(`  ${base}/mcp      MCP endpoint`);
  console.log(`\n  Verify it works:  npm run check\n`);
});
