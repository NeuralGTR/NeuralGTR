# Web chat UI

`web/` is the browser chat interface for GTR models. It is a separate TypeScript
app that talks to the Python model server over its OpenAI-compatible API.

## Run it

```bash
uv run neuralgtr serve --checkpoint checkpoints/gtr-1-nano-chat/model.pt   # terminal 1, port 8000
cd web && npm install && npm run dev                                       # terminal 2, http://localhost:3000
```

Set `NEURALGTR_API_URL` (see `web/.env.example`, copy to `web/.env.local`) if the
model server is not on `http://127.0.0.1:8000`.

## Stack

Next.js (App Router) + React + TypeScript + Tailwind CSS, the same stack most
production AI chat front ends use. TypeScript gives one typed language for UI and
the thin server layer.

## How it works

```
browser ──> /api/chat (Next.js route handler) ──> model server /v1/chat/completions
        <── SSE stream, passed through as-is   <──
```

- The browser never calls the model server directly. Route handlers in
  `src/app/api/` proxy to it, so the model server stays on localhost, its URL is
  server-only config, and auth/rate limits can be added in one place later.
- Replies stream token by token (Server-Sent Events). **Stop** aborts the request.
- Conversations and settings (model, temperature, max tokens, optional system
  prompt) are saved in the browser's `localStorage`; nothing is stored server-side.
- **Attachments:** the paperclip, drag and drop, or paste adds text, code and
  PDF files (up to 20 MB, first 100K characters each). Files are converted to
  text in the browser (PDFs with `pdfjs-dist`; scanned PDFs have no text) and sent
  inside the user message as `<attachment name="...">...</attachment>` blocks
  before the typed text. Images are rejected until a vision model exists. If the
  model reports `context_length`, the composer warns when attachments exceed it
  (the server keeps the end of an over-long prompt).
- No system prompt is added by default (see AGENTS.md: no restrictive prompts).

## Layout and naming

```
web/src/
  app/                    routes only (Next.js convention)
    page.tsx              home page; renders <ChatApp />
    layout.tsx            root layout, metadata, fonts
    globals.css           Tailwind + light/dark design tokens
    api/chat/route.ts     POST proxy to /v1/chat/completions (streaming)
    api/models/route.ts   GET proxy to /v1/models
  components/chat/        chat UI components (chat-app, sidebar, message-list, ...)
  hooks/                  React hooks: use-chat.ts (state + streaming), use-is-client.ts
  lib/                    framework-free helpers: api-client.ts, conversation-store.ts
  lib/server/             server-only modules (import "server-only")
  types/                  shared TypeScript types
```

- File and folder names are **kebab-case** (`message-list.tsx`); components are
  **PascalCase** named exports (`MessageList`); hooks start with `use`.
- Imports use the `@/` alias for `src/`.

## Checks

```bash
cd web && npm run lint && npm run build
```
