# Connectors

Status: in the desktop app and `ngtr` (2026-12-14). The browser-only web app shows the directory and points to them.

Connectors let a model use the apps you already work in (Notion, Linear, GitHub, Sentry, Stripe and more) through
their makers' remote MCP servers. This page covers the directory, connecting one, custom connectors, how they run,
and the other direction: NeuralGTR as an MCP server that Claude, editors and other AI apps can use.

## The directory

`web/src/lib/connectors/directory.ts` lists remote MCP servers their makers publish, each checked to answer an MCP
`initialize` (2026-12-14). Each entry names how it signs in:

| Sign-in | What happens | Examples |
| --- | --- | --- |
| OAuth | **Connect** opens the app's own sign-in page in your browser (OAuth with dynamic client registration) | Notion, Linear, Atlassian, Sentry, Stripe, Vercel, Supabase, Canva |
| Token | **Connect** asks for a token you make on the app's site, sent as a header | GitHub, Render |
| None | Public, read-only servers that need no sign-in | Context7, DeepWiki, Microsoft Learn, Hugging Face, Exa |

Servers that only accept clients their maker approved (Slack, Figma, Asana, Box, HubSpot) are left out until they
open up; add them as custom connectors if you have your own client.

## Connecting one

In the desktop app: **Settings → Connectors**. Search or pick a category, then **Connect**. The connector is saved
with your own MCP servers, **Use connectors in chats** turns on, and an OAuth one opens its sign-in. **Your
connectors** lists the remote servers you have, with **Sign in** and **Remove**. A connector at the same address
as a server you already have reuses it rather than adding a second.

## Custom connectors

**Add a custom connector** takes a name, the server's Streamable HTTP address and optional headers
(`Name: value` per line). Secrets are kept encrypted with the system keychain, like every MCP secret.

## In ngtr

```bash
ngtr mcp connectors                                      # the directory
ngtr mcp add notion                                      # a connector by its id; then ngtr mcp auth notion
ngtr mcp add github --header "Authorization: Bearer ..." # a token connector takes its header
```

See [MCP servers in ngtr](desktop.md#mcp-servers-in-ngtr).

## How they run and what is asked

Connectors are MCP servers like any other ([MCP servers in chats](desktop.md#mcp-servers-in-chats)): the desktop
app's main process talks to them, a tool the server marks as only reading runs without asking, and any other is
asked about in a native dialog. Calls go from your computer straight to the app's server; NeuralGTR's servers
don't see them. Connectors aren't offered in shared chats.

## NeuralGTR as a connector

`ngtr mcp serve` runs NeuralGTR as an MCP server over stdio (`desktop/cli/mcp-serve.ts`, the protocol in
`web/src/lib/mcp/neuralgtr-server.ts`). It offers four read-only tools: `list_models`, `ask_model` (any of your
models, local ones too, with optional web search), `web_search` and `fetch_url`. It uses the same service,
account and keys as the rest of `ngtr`.

Claude Desktop (`claude_desktop_config.json`), Cursor (`.cursor/mcp.json`) and most other clients:

```json
{ "mcpServers": { "neuralgtr": { "command": "ngtr", "args": ["mcp", "serve"] } } }
```

Claude Code:

```bash
claude mcp add neuralgtr -- ngtr mcp serve
```
