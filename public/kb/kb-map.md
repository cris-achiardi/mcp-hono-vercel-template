# Knowledge Base — map

> **What this is.** Static reference your model can fetch with a plain web request
> instead of an MCP tool call. Files in `public/` are served by Vercel's CDN and never
> touch your function.
>
> **Why it exists.** Every tool costs context in the model's tool list, and every call
> costs a round trip. Reference data that never changes between requests — rules,
> tables, catalogs, schemas — does not need to be a tool.

Base URL: `https://your-app.vercel.app/kb/`

## How to use it

1. Point at this map from your server `instructions` in `src/mcp.ts`:

   ```
   ## KNOWLEDGE BASE — fetch this FIRST (plain web fetch, not an MCP tool call)
   Reference material lives at https://your-app.vercel.app/kb/kb-map.md
   Do NOT spend tool calls on reference that is already in the KB.
   ```

2. Keep this map a **table of contents**, not content. The model fetches the map,
   then only the one or two pages it actually needs.

3. Link with absolute URLs. The model fetches these directly and has no base path.

## Pages

### [example-reference](https://your-app.vercel.app/kb/example-reference.md)
* What belongs in a KB page vs. a tool
* Page structure that reads well for a model

---

Delete this directory if you don't need it, and simplify the `vercel.json` rewrite
source from `/((?!kb/).*)` to `/(.*)`.
