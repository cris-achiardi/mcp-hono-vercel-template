# Authentication

The OAuth module is **off by default** so a fresh clone runs with no setup. Setting `JWT_SECRET` turns it on — no code change.

Don't need it? Delete `src/auth/` and its imports in `src/index.ts`, and leave `JWT_SECRET` unset — the database tools check only that variable, not that a guard is installed. Drop `check:modules` and `check:oauth` from CI too: both use the OAuth endpoints.

## Turning it on

```bash
openssl rand -base64 32          # → JWT_SECRET
```

```bash
JWT_SECRET=<the generated value>
OAUTH_CLIENT_ID=my-client
OAUTH_CLIENT_SECRET=<another random string>
```

Set all three in Vercel (**Project → Settings → Environment Variables**), then redeploy. `GET /` will show `"oauth": true`.

## Two grants, one token

```mermaid
flowchart TD
    S{"Who is calling?"}
    S -->|"A person, through Claude"| AC["authorization_code + PKCE"]
    S -->|"A script, CI, a backend"| CC["client_credentials"]
    AC --> J["HS256 JWT<br/>24h expiry"]
    CC --> J
    J --> MW["requireAuth verifies<br/>on every /mcp request"]
```

### authorization_code + PKCE — what Claude.ai uses

```mermaid
sequenceDiagram
    participant U as User
    participant C as Claude.ai
    participant S as Your server

    C->>S: GET /.well-known/oauth-authorization-server
    S-->>C: authorization_endpoint, token_endpoint, S256
    C->>U: open browser → /oauth/authorize?code_challenge=…
    U->>S: GET /oauth/authorize
    Note over S: looks up client_id,<br/>checks redirect_uri against the list,<br/>stores code + challenge (5 min, single use)
    S-->>U: 302 → redirect_uri?code=…&state=…
    U->>C: browser follows redirect
    C->>S: POST /oauth/token (code + code_verifier + client_secret)
    Note over S: client_secret correct?<br/>SHA-256(verifier) == stored challenge?
    S-->>C: { access_token, expires_in: 86400 }
    C->>S: POST /mcp — Authorization: Bearer …
```

A `client_id` is not a secret, and `/oauth/authorize` approves any known one without asking. So the code alone must be useless. Three checks make it so:

- **`redirect_uri` allowlist.** The code is only sent to a registered address.
- **PKCE, always.** Whoever redeems the code must present the `code_verifier` whose SHA-256 matches the challenge sent at the start.
- **`client_secret`, always.** Both grants require it.

### Where a login may return to

`OAUTH_REDIRECT_URIS` is a comma-separated list, matched exactly. Left blank, it holds only the [callback Claude documents](https://claude.com/docs/connectors/building/authentication) for web, desktop and mobile. Setting it replaces that default, so repeat it if you still need it:

```bash
OAUTH_REDIRECT_URIS=https://claude.ai/api/mcp/auth_callback,http://localhost/callback,http://127.0.0.1/callback
```

The last two are for Claude Code, which listens on a port chosen at run time and has used both forms. For `localhost`, `127.0.0.1` and `[::1]`, list the address without a port and any port matches.

### Upgrading from an earlier version

Earlier versions issued a token from the authorization code without the `client_secret`, to any `redirect_uri`. After you deploy this version, **replace `JWT_SECRET`** so tokens issued before stop working, then reconnect your clients with both the ID and the secret. Claude Code only takes a secret when a server is added, so run `claude mcp remove` and add it again.

### client_credentials — for scripts

```bash
TOKEN=$(curl -s -X POST https://your-app.vercel.app/oauth/token \
  -d 'grant_type=client_credentials' \
  -d 'client_id=my-client' \
  -d 'client_secret=…' | jq -r .access_token)

npm run check -- https://your-app.vercel.app "$TOKEN"
```

## Fail open vs fail closed

By default the guard **fails open** — no `JWT_SECRET`, no auth. That is what makes the template runnable on clone, and it is the right default for a public read-only server.

The bundled database tools are the exception: without `JWT_SECRET` they don't register at all, unless you set `DATABASE_PUBLIC_ACCESS=true`. Tools you add yourself get no such protection.

Failing open is the wrong default if your server touches anything private: forget the env var in production and you have silently published an open endpoint. Make it fail closed in `src/auth/middleware.ts`:

```ts
export const requireAuth: MiddlewareHandler = async (c, next) => {
  if (!authEnabled()) {
    // Refuse to serve rather than serve unprotected.
    return c.json({ error: "server_misconfigured" }, 503);
  }
  ...
```

Decide this deliberately. It is the one security question this template cannot answer for you.

## Multiple users and revocation

The default client store is a single client from env:

```ts
export async function lookupClient(id: string): Promise<OAuthClient | null> {
  const expectedId = process.env.OAUTH_CLIENT_ID ?? "";
  ...
}
```

For real users, replace the body with a table lookup — the signature is already `async`, so nothing else changes. This is what `nutrition-plan-mcp` does:

```sql
create table oauth_clients (
  id      text primary key,
  secret  text not null,
  role    text not null default 'user',
  active  boolean not null default true
);
```

```ts
export async function lookupClient(id: string): Promise<OAuthClient | null> {
  const { data } = await supabase
    .from("oauth_clients")
    .select("id, secret, role, active")
    .eq("id", id)
    .single();
  return data;
}
```

`requireAuth` calls `lookupClient` on **every** request, so flipping `active` to `false` revokes access immediately. Without that check a stolen token stays valid for its full 24 hours and the only remedy is rotating `JWT_SECRET` for everyone at once.

## Reading the caller in a tool

The middleware puts the verified identity on the context:

```ts
c.set("clientId", String(payload.sub));
c.set("role", String(payload.role ?? "user"));
```

Tools don't receive the Hono context. To scope data per user, read it in `src/index.ts` and thread it into your handler — or make the tool take the scope as an argument and validate it against the token's subject before querying.

## What this module gives you, and what it doesn't

Implemented:

- Discovery at `/.well-known/oauth-authorization-server` and `/.well-known/oauth-protected-resource`
- `authorization_code` with mandatory PKCE-S256 and `client_secret`
- `client_credentials`, with the same constant-time secret comparison
- A `redirect_uri` allowlist
- Single-use authorization codes, 5-minute expiry, `redirect_uri` match check
- JWTs that expire (24h), re-validated against the client store on every request
- `401` with a `WWW-Authenticate` header pointing at the resource metadata, which is what lets a cold client discover the login flow instead of just failing

Deliberately not implemented — add if you need them:

- **Refresh tokens.** Clients re-authenticate when the 24h token expires.
- **Dynamic client registration** (RFC 7591). Provision clients yourself.
- **A consent screen.** `/oauth/authorize` auto-approves any known `client_id`. Correct when you provision clients; if you ever open registration, render a real approval step there.
- **Scopes.** The JWT carries a `role` claim that nothing currently enforces.

## Known limitation: in-memory codes

Authorization codes live in a `Map` in the function instance:

```ts
const authCodes = new Map<string, {...}>();
```

Serverless instances aren't shared. The `authorize` → `token` exchange usually lands on the same warm instance and works, but a cold start between the two steps loses the code and the client has to retry. Persist them in your database — same three fields, 5-minute expiry — for a server with real users.

## Verifying it works

```bash
# 401 with a discovery pointer
curl -i -X POST https://your-app.vercel.app/mcp -d '{}'
# → www-authenticate: Bearer …, resource_metadata="…/.well-known/oauth-protected-resource"

# discovery
curl -s https://your-app.vercel.app/.well-known/oauth-authorization-server | jq

# what both grants accept and refuse, in-process
npm run check:oauth

# token, then a full authenticated handshake
npm run check -- https://your-app.vercel.app "$TOKEN"
```
