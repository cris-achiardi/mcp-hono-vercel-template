# Architecture

How the pieces fit, and the constraints that shaped them.

## The core idea

MCP over HTTP is a JSON-RPC conversation. A client POSTs `{"method": "tools/call", ...}` and gets JSON back. Hono is a router built on the web-standard `Request`/`Response` objects, and `mcp-handler` produces a function with exactly that signature.

So the entire integration is one line:

```ts
app.all("/mcp", (c) => mcpHandler(c.req.raw));
```

`c.req.raw` is the untouched `Request`. No adapter, no body parsing, no serialization layer. Everything else in this template is optional scaffolding around that line.

## Module map

```mermaid
flowchart TD
    subgraph entry["src/index.ts — assembly"]
        A["Hono app"]
    end

    subgraph always["Always on"]
        M["mcp.ts<br/>handler + instructions"]
        T["tools/index.ts<br/>the registry"]
        E1["tools/echo.ts"]
        E2["tools/convert.ts"]
        L["lib/result.ts<br/>ok() / err()"]
    end

    subgraph optin["Opt-in — off until configured"]
        O["auth/oauth.ts<br/>needs JWT_SECRET"]
        G["auth/middleware.ts"]
        D["tools/database.ts<br/>needs SUPABASE_* + auth"]
    end

    A --> M
    A --> O
    A --> G
    M --> T
    T --> E1 & E2
    T -.->|"if databaseEnabled()"| D
    E1 & E2 & D --> L

    ENV["lib/env.ts<br/>feature flags"] -.-> T
    ENV -.-> G
    ENV -.-> D

    style optin stroke-dasharray: 5 5
```

Optional modules are gated by a **feature flag derived from config**, never by a hand-edited constant:

```ts
export function authEnabled(): boolean { return env.jwtSecret.length > 0; }
export function databaseEnabled(): boolean {
  return databaseConfigured() && (authEnabled() || env.databasePublicAccess);
}
```

A fresh clone therefore runs with zero setup, and the same code starts enforcing auth the moment you add `JWT_SECRET` in Vercel — no branch, no edit, no separate build.

## Request lifecycle

```mermaid
sequenceDiagram
    participant C as MCP Client
    participant V as Vercel
    participant H as Hono
    participant A as requireAuth
    participant K as mcp-handler
    participant T as Your tool

    C->>V: POST /mcp {"method":"tools/call"}
    V->>H: rewrite → the function
    H->>A: middleware
    alt JWT_SECRET unset
        A-->>K: pass through
    else Bearer token valid
        A->>A: jwtVerify + re-check client is active
        A-->>K: pass through
    else missing or bad token
        A-->>C: 401 + WWW-Authenticate
    end
    K->>K: parse JSON-RPC, validate args with Zod
    K->>T: handler({ validated args })
    T-->>K: { content: [{ type:"text", text }] }
    K-->>C: JSON-RPC result
```

The client always begins with `initialize` (learning your server's name, version and instructions) and `tools/list` before it calls anything. Both are answered by `mcp-handler` from your registry — you never write them.

## Statelessness is not optional

Each request may land on a different serverless instance, and instances are frozen between invocations. Nothing may be held in memory across requests.

| Don't | Do |
|---|---|
| Cache user data in a module-level variable | Read it from the database on each call |
| Accumulate conversation state server-side | Take everything needed as tool arguments |
| Write to local disk | Use a database or object storage |
| Assume a warm start | Assume the process just booted |

Two module-level values in this template are deliberate exceptions:

- **The Supabase client** (`tools/database.ts`) — a connection object with no user data. Reusing it on a warm instance saves setup time; losing it costs nothing.
- **The OAuth code map** (`auth/oauth.ts`) — 5-minute single-use codes. Documented as a known limitation, since a cold start between `authorize` and `token` drops the code. Persist them in your database for a server with real users.

## Why Vercel needs no `api/` folder

Vercel detects a Hono app by convention. A default export from any of these becomes the whole application:

```
app.{js,ts}   index.{js,ts}   server.{js,ts}
src/app.{js,ts}   src/index.{js,ts}   src/server.{js,ts}
```

The build turns it into one function served at `/api`, and `vercel.json` sends traffic there:

```json
{ "rewrites": [{ "source": "/((?!kb/).*)", "destination": "/api" }] }
```

The negative lookahead `(?!kb/)` is what leaves `/kb/**` alone so it is served straight from the CDN as static files. Drop the `public/` directory and you can simplify the pattern to `/(.*)`.

## The static knowledge base pattern

Files in `public/` are served by Vercel's CDN, bypassing your function entirely. That turns out to solve a real MCP problem.

Anything static — reference tables, formulas, catalogs, schemas — does **not** need to be a tool. Every tool costs context in the model's tool list, and every call costs a round trip. Publish that content as Markdown, mention the URL in your server `instructions`, and the model fetches only the pages it needs.

```mermaid
flowchart LR
    M["Model needs<br/>reference data"] --> Q{"Static or live?"}
    Q -->|"Static:<br/>rules, tables, catalogs"| KB["Plain web fetch<br/>/kb/*.md — CDN, no tool call"]
    Q -->|"Live or computed:<br/>queries, math"| TL["MCP tool call<br/>/mcp"]
```

`nutrition-plan-mcp` uses this to keep clinical rules, formulas, and a food catalog out of its tool budget entirely. See `public/kb/` for the shape.

## Design decisions worth knowing

**The SDK is a range, `mcp-handler` is pinned.** `mcp-handler` 1.1.0 declares an *exact* peer on `@modelcontextprotocol/sdk` 1.26.0, which has known denial-of-service advisories. The `overrides` entry in `package.json` replaces that peer with the SDK version this template asks for, so SDK fixes arrive through a normal `npm update`. `mcp-handler` 2.x drops this peer but moves to the SDK's 2.x packages, which is a migration rather than a bump. pnpm and Yarn read overrides from their own settings, so copy the entry if you switch.

**Requests are bounded.** `src/lib/limits.ts` caps the body size (`413`) and the number of elements in a tool call's arguments (tool error); the SDK caps a batch at 100 messages (`400`). All three apply before your tool runs. The element cap is off in the SDK unless you set it.

**Errors return `isError: true`.** Returning `ok("Error: not found")` looks like valid data to a model, which will happily reason over the failure. `err()` sets the protocol's error flag so the model knows to recover.

**Descriptions are prompt engineering.** The tool list is injected into the model's context. A vague description produces an unused or misused tool. This is the single highest-leverage thing you control.

**Server `instructions` are a system prompt for the whole server.** Shown once per session, before any call — the cheapest place to state routing rules like "prefer one batch call over a loop".
