# Web chat UI

`web/` is the browser chat interface for GTR models. It is a separate TypeScript
app that talks to the Python model server over its OpenAI-compatible API.

## Run it

```bash
uv run neuralgtr serve --checkpoint checkpoints/gtr-1-nano-chat/model.pt   # terminal 1, port 8000
cd web && npm install && npm run dev                                       # terminal 2, http://localhost:3000
```

Set `NEURALGTR_API_URL` (see `web/.env.example`, copy to `web/.env.local`) if the
model server is not on `http://127.0.0.1:8000`. For web search, also start
SearXNG: `docker compose -f searxng/docker-compose.yml up -d` ([search.md](search.md)).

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
- **Web search:** GTR decides on its own when a message needs the web
  (Settings -> Automatic web search, on by default); the **Search** (globe)
  button forces a search for every message. The route handler searches
  (SearXNG + our search layer) and grounds the reply in numbered sources, shown
  above the reply with `[n]` citations linked. See [search.md](search.md).
- **Chat names:** a new chat is titled with the first words of its first
  message, then GTR names it from what it is about (`/api/title`, a short model
  call after the reply, e.g. "Gold Price Today"). A chat that opens with small
  talk ("hi") is named on a later message, up to the third. Renaming a chat by
  hand stops automatic naming.
- No system prompt is added by default (see AGENTS.md: no restrictive prompts).

## Interface

- **Start screen:** a new chat shows a greeting with the composer centered and a
  few neutral suggestions; once a message is sent the composer moves to the bottom.
- **Messages:** user messages are bubbles on the right (hover for the time sent);
  replies are rendered as GitHub-flavored markdown with syntax-highlighted code
  blocks (Copy button) and LaTeX math via KaTeX (`$$…$$`, `\(…\)`, `\[…\]`;
  single `$` is left alone so prices don't turn into math). Raw HTML in replies
  is not rendered. Hover a message for **Copy** and **Edit** (user: edit and
  resend, dropping later messages); replies also have **Read aloud** and the last
  one has **Regenerate**. Each reply shows its token count and speed (tok/s).
- **Continue:** a reply that stopped at the max reply length shows **Continue**,
  which asks the server to extend that same reply (see `docs/api.md`).
- **Sidebar:** **Search chats** (⌘K, searches titles and message text), a
  **Pinned** group, then history grouped by Today / Yesterday / Previous 7 days /
  Previous 30 days / Older (blank chats are hidden). Each chat's ⋯ menu has Pin,
  Rename (or double-click the title), Export as Markdown, and Delete (click again
  to confirm). It collapses on desktop and is a drawer on phones.
- **Header:** model picker (lists `/v1/models`, shows each model's context
  length and whether the server is reachable).
- **Composer:** attach text files, and a mic button for **voice dictation** where
  the browser supports it (typing or sending ends dictation).
- **Settings dialog:** theme (system / light / dark), temperature, max reply
  length, system prompt, reconnect, keyboard shortcuts, **export all chats** to a
  JSON backup, **import** a backup (only chats not already present are added),
  delete all chats.
- **Shortcuts** (⌘/ lists them; Ctrl on Windows/Linux): ⇧⌘O new chat, ⌘K search,
  ⌘B toggle sidebar, ⌘/ shortcuts, Enter to send, Shift+Enter for a new line,
  Esc to stop a reply or close a dialog.
- The view follows a streaming reply unless you scroll up; a button jumps back down.

### Privacy of speech features

- **Read aloud** uses the browser's `speechSynthesis`, which runs on the device.
- **Dictation** uses the browser's `SpeechRecognition`. In Chrome this sends the
  audio to Google's speech service; Safari uses Apple's. The mic button only
  appears when the browser supports it, and nothing is recorded until you press it.

## Layout and naming

```
web/src/
  app/                    routes only (Next.js convention)
    page.tsx              home page; renders <ChatApp />
    layout.tsx            root layout, metadata, fonts
    globals.css           Tailwind, light/dark design tokens, markdown styles
    api/chat/route.ts     POST proxy to /v1/chat/completions (streaming)
    api/models/route.ts   GET proxy to /v1/models
  components/chat/        chat UI (chat-app, sidebar, message-list, message-bubble,
                          markdown, composer, model-picker, settings-dialog,
                          search-dialog, shortcuts-dialog, ...)
  components/ui/          shared building blocks: icons.tsx, copy-button.tsx, modal.tsx
  hooks/                  use-chat.ts (state + streaming), use-theme.ts, use-speech.ts,
                          use-dictation.ts, use-media-query.ts, use-is-client.ts
  lib/                    framework-free helpers: api-client.ts, conversation-store.ts,
                          attachments.ts, chat-export.ts, theme.ts
  lib/server/             server-only modules (import "server-only")
  types/                  shared TypeScript types
```

- File and folder names are **kebab-case** (`message-list.tsx`); components are
  **PascalCase** named exports (`MessageList`); hooks start with `use`.
- Imports use the `@/` alias for `src/`.

## Checks

```bash
cd web && npm run lint && npm test && npm run build
```

`npm test` runs vitest on `src/**/*.test.ts` (pure logic, no network).
