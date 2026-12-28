# Deployment

## Deploy

```bash
npm i -g vercel
vercel          # preview URL
vercel --prod   # production
```

Or push to GitHub and import the repo at [vercel.com/new](https://vercel.com/new). Every branch then gets a preview URL, which is the easiest way to test a change against a real client before it reaches production.

**Leave the framework preset on "Other" / auto-detect.** Vercel finds `src/index.ts` by convention.

Verify over the wire:

```bash
curl https://your-app.vercel.app/          # landing page + module status
npm run check -- https://your-app.vercel.app
```

## How Vercel builds this

A default-exported Hono app at any of these paths is detected with no configuration:

```
app.{js,ts}   index.{js,ts}   server.{js,ts}
src/app.{js,ts}   src/index.{js,ts}   src/server.{js,ts}
```

It becomes a single function served at `/api`, and `vercel.json` routes everything to it:

```json
{ "rewrites": [{ "source": "/((?!kb/).*)", "destination": "/api" }] }
```

`(?!kb/)` excludes `/kb/**` so files under `public/kb/` are served straight from the CDN. If you delete `public/`, simplify the source to `/(.*)`.

## Environment variables

Set these in **Project → Settings → Environment Variables**, then redeploy — Vercel does not apply new variables to an existing deployment.

| Variable | Effect if unset |
|---|---|
| `MCP_SERVER_NAME` | Defaults to `mcp-hono-vercel-template` |
| `MCP_SERVER_VERSION` | Defaults to `1.0.0` |
| `JWT_SECRET` | **OAuth off** — `/mcp` is public |
| `OAUTH_CLIENT_ID` / `OAUTH_CLIENT_SECRET` | No client can authenticate |
| `OAUTH_REDIRECT_URIS` | Only `https://claude.ai/api/mcp/auth_callback` can receive a login |
| `SUPABASE_URL` / `SUPABASE_ANON_KEY` | Database tools don't register |
| `DATABASE_PUBLIC_ACCESS` | Database tools also require `JWT_SECRET`. Set to `true` to serve them without auth |
| `SUPABASE_SCHEMA` / `SUPABASE_TABLE` | `public` / `items` |

Confirm what actually switched on by fetching `/`:

```json
{ "modules": { "oauth": true, "database": false }, "tools": ["echo", "convert-length"] }
```

**Use the anon key with row-level security enabled.** A service-role key bypasses RLS entirely, so the template never reads one: `SUPABASE_SERVICE_KEY` is ignored. Don't put a service key in `SUPABASE_ANON_KEY` either — never expose one through a tool that takes model-supplied filters.

**Database tools need auth.** With Supabase configured but `JWT_SECRET` unset, the tools stay off and the server logs a warning. `DATABASE_PUBLIC_ACCESS=true` overrides that: anyone with the URL can then read whatever RLS lets the anon role read. The tools return only the columns listed in `COLUMNS` in `src/tools/database.ts`.

## Connecting a client

### Claude

**Settings → Connectors → Add custom connector**, URL `https://your-app.vercel.app/mcp`.

With OAuth on, enter `OAUTH_CLIENT_ID` and `OAUTH_CLIENT_SECRET` in the connector's OAuth settings. Claude then runs the authorization-code flow and opens a browser window. With it off, it connects directly.

### Claude Code

```bash
claude mcp add --transport http my-server https://your-app.vercel.app/mcp
```

With OAuth on, add `http://localhost/callback` and `http://127.0.0.1/callback` to `OAUTH_REDIRECT_URIS` (see [auth.md](./auth.md#where-a-login-may-return-to)) and pass `--client-id <id> --client-secret`; Claude Code prompts for the secret.

### Cursor / Windsurf

```json
{
  "mcpServers": {
    "my-server": {
      "url": "https://your-app.vercel.app/mcp"
    }
  }
}
```

## Limits worth knowing

| | Hobby | Pro |
|---|---|---|
| Function duration | 60s | 300s (configurable) |
| Memory | 1024 MB | up to 3009 MB |
| Payload | 4.5 MB | 4.5 MB |

The template is stricter than the platform on payloads: `/mcp` refuses bodies over 256 KB. Raise `MAX_BODY_BYTES` in `src/lib/limits.ts` if a tool needs more.

`maxDuration` in `src/mcp.ts` caps a single tool call at 60s. Raising it above your plan's ceiling has no effect — the platform limit wins.

A slow tool is worse than it sounds: the model waits, and a timeout gives it nothing to recover from. If work can exceed ~30s, return a job id immediately and add a second tool to poll for the result.

## Custom domain

**Project → Settings → Domains.** The OAuth discovery documents derive their issuer from the incoming request URL:

```ts
const issuer = new URL(c.req.url).origin;
```

so they follow the domain automatically, with no config to update. If you move an existing server to a new domain, clients that already hold tokens will need to reconnect.

## Troubleshooting

| Symptom | Cause |
|---|---|
| `404` on every route | `vercel.json` missing, or the entrypoint isn't at a detected path with `export default app` |
| `413` from `/mcp` | Request body over `MAX_BODY_BYTES` in `src/lib/limits.ts` |
| `406 Not Acceptable` | Client didn't send `Accept: application/json, text/event-stream` |
| Tool missing from `tools/list` | Not registered in `src/tools/index.ts`, or its feature flag is off — check `/`. Database tools also need `JWT_SECRET` |
| `401` after setting `JWT_SECRET` | Expected. Get a token, or unset the variable and redeploy |
| Claude shows a bare auth error instead of a login window | The `WWW-Authenticate` header is missing its `resource_metadata` pointer |
| Env var seems ignored | Redeploy — variables apply at build/deploy time |
| Works locally, fails deployed | Something is being held in memory between requests. See [architecture.md](architecture.md#statelessness-is-not-optional) |

Function logs are under **Project → Logs**. `verboseLogs: true` in `src/mcp.ts` puts every MCP request and response there; turn it off when it gets noisy.

## Scheduled work

For a server that needs periodically refreshed data, GitHub Actions is simpler than Vercel Cron and gives you failure notifications for free:

```yaml
name: refresh
on:
  schedule:
    - cron: '0 6 * * 1'   # Mondays 06:00 UTC
  workflow_dispatch: {}    # manual run button
jobs:
  refresh:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: ./scripts/refresh.sh
        env:
          SUPABASE_URL: ${{ secrets.SUPABASE_URL }}
          SUPABASE_SERVICE_KEY: ${{ secrets.SUPABASE_SERVICE_KEY }}
```

A failed run turns the workflow red, which triggers GitHub's built-in notification to repo admins. Always include `workflow_dispatch` so you can trigger a run by hand while debugging.
