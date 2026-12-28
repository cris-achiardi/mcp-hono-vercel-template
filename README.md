# MCP Server Template — Hono + Vercel

Build a remote [MCP](https://modelcontextprotocol.io) server and have it live on a URL in about five minutes. Clone it, edit one file, deploy.

```bash
npx degit cris-achiardi/mcp-hono-vercel-template my-mcp && cd my-mcp
npm install
npm run dev      # → http://localhost:3000
npm run check    # speaks real MCP against it and prints what a client sees
```

No account, no database, no environment variables needed to see it work.

```
Checking http://localhost:3000/mcp

initialize    ✓  mcp-hono-vercel-template v1.0.0
tools/list    ✓  2 tool(s)
                 • echo — Echo a message back, optionally repeated…
                 • convert-length — Convert a length between units…
tools/call    ✓  echo returned: { "echoed": [ "hello from check" ] }

All checks passed.
```

---

## Why this stack

| Piece | Job |
|---|---|
| **Hono** | Web-standard router. Takes a `Request`, returns a `Response` — the same shape MCP speaks. |
| **mcp-handler** | Turns your tool definitions into a spec-compliant Streamable-HTTP endpoint. |
| **Vercel** | Zero-config hosting. A default-exported Hono app at `src/index.ts` is detected automatically — no `api/` folder, no adapter. |
| **Zod** | Validates tool arguments *and* generates the schema the model reads. One definition, both jobs. |

## How a request flows

```mermaid
flowchart LR
    C["MCP Client<br/>(Claude, Cursor…)"] -->|"POST /mcp"| V[Vercel Edge]
    V -->|"vercel.json rewrite"| H["Hono app<br/>src/index.ts"]
    H --> M{"requireAuth<br/>JWT_SECRET set?"}
    M -->|no| K
    M -->|"yes → verify Bearer"| K["mcp-handler<br/>src/mcp.ts"]
    M -->|invalid| E["401 + WWW-Authenticate"]
    K --> T["Your tools<br/>src/tools/*.ts"]
    T --> R["{ content: [...] }"]
    R --> C

    V -.->|"/kb/** served from CDN"| S["public/<br/>static files"]
```

## Project layout

```
src/
├── index.ts          ← the app: routes, guards, landing page
├── mcp.ts            ← MCP handler + server instructions
├── tools/
│   ├── index.ts      ← THE REGISTRY — add your tool here
│   ├── echo.ts       ← copy this to start a new tool
│   ├── convert.ts    ← deterministic-computation example
│   └── database.ts   ← opt-in: Supabase-backed tools
├── auth/             ← opt-in: OAuth 2.0 (delete the folder to remove)
└── lib/
    ├── env.ts        ← config + feature flags
    ├── limits.ts     ← request-size limits
    └── result.ts     ← ok() / err() helpers
scripts/
├── dev.ts            ← local server (no Vercel login needed)
└── check.ts          ← real MCP handshake checker
```

**Optional modules are off until configured.** Nothing here breaks a fresh clone: OAuth activates when `JWT_SECRET` is set, the database tools register when `SUPABASE_URL` + `SUPABASE_ANON_KEY` are set *and* OAuth is on (or `DATABASE_PUBLIC_ACCESS=true` says you want them public). Delete what you don't want.

## Add your first tool

Copy `src/tools/echo.ts`, then register it in `src/tools/index.ts`. That's the whole loop.

```ts
import { z } from "zod";
import { ok, err } from "../lib/result.js";

export function registerWeatherTool(server: McpServer) {
  server.tool(
    "get-weather",                                    // 1. what the model calls
    "Get the current temperature for a city. Returns °C and conditions.",  // 2. when to call it
    {                                                 // 3. arguments (plain object, not z.object)
      city: z.string().describe("City name, e.g. 'Valparaíso'"),
      units: z.enum(["c", "f"]).default("c").describe("Temperature units"),
    },
    async ({ city, units }) => {                      // 4. validated args arrive here
      const data = await fetchWeather(city, units);
      return data ? ok(data) : err(`No weather found for "${city}"`);
    }
  );
}
```

The description is the model's only guide for when to reach for your tool — it is prompt engineering, not documentation. See **[docs/adding-tools.md](docs/adding-tools.md)** for the patterns that make tools get used correctly.

## Deploy

```bash
npm i -g vercel
vercel          # preview
vercel --prod   # production
```

Then verify the deploy over the wire:

```bash
npm run check -- https://your-app.vercel.app
```

Connect it to Claude at **Settings → Connectors → Add custom connector**, using `https://your-app.vercel.app/mcp`.

Full walkthrough, environment variables, and cost/limit notes: **[docs/deployment.md](docs/deployment.md)**.

## Documentation

| Guide | What's in it |
|---|---|
| **[architecture.md](docs/architecture.md)** | Request lifecycle, why the pieces fit, statelessness rules, diagrams |
| **[adding-tools.md](docs/adding-tools.md)** | Tool anatomy, schema patterns, error handling, what makes a tool get used |
| **[auth.md](docs/auth.md)** | OAuth 2.0 flows with sequence diagrams, going fail-closed, multi-user setup |
| **[deployment.md](docs/deployment.md)** | Vercel config, env vars, connecting clients, troubleshooting |

## Commands

| Command | Does |
|---|---|
| `npm run dev` | Local server on :3000, hot-reloads on save |
| `npm run check` | Full MCP handshake against local — or pass a URL and token |
| `npm run check:modules` | Checks which tools each env configuration exposes — no server needed |
| `npm run check:oauth` | Checks what the OAuth endpoints accept and refuse — no server needed |
| `npm run typecheck` | `tsc --noEmit` |

## License

MIT — use it for anything.
