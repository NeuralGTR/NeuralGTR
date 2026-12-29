<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# web/AGENTS.md

Rules for the web app (`web/`), on top of the repository's [AGENTS.md](../AGENTS.md), which always
applies (its **Web** section has the folder conventions). Read both before changing anything here.

## Lifecycles are state machines

Anything that moves through phases (a streaming reply, voice mode, a Code turn, sync, uploads, sign-in,
an update check, connecting a provider) is an explicit state machine. Use this for new lifecycles and
when you rework an old one; don't rewrite working code only to match.

- **One union type is the truth.** Model the phases as one discriminated union (`status` tag) in its
  own module next to the feature (`<feature>-machine.ts`). No booleans, nullable "in flight" fields or
  counters beside it that also say what phase it's in. Data that exists only in one phase lives in that
  phase's variant.
- **One pure transition.** `transition(state, event)` over a closed event union returns the next state
  (or `{ state, effects }`): no fetch, timers, `await` or `Date.now()` inside. An event that doesn't
  apply returns the same state object.
- **Only phases the user can see.** Merge phases nothing tells apart; a variation is a field, not a new
  variant.
- **The UI reads selectors.** Disabled, busy, spinner, error text and which panel shows come from pure
  selectors of the state; components don't branch on side flags.
- **Async work runs in a thin driver at the edge** (the hook). It turns effects into calls, dispatches
  results back as events, owns timers and `AbortController`s, and cleans up with the component.
- **Reject stale results.** Carry an attempt id in the state and in each result event, and ignore a
  result whose id isn't current. On an identity change (another chat, model, account or project), start
  a new attempt instead of carrying the old one's error or result forward.
- **Claim work before the first `await`.** Leave `idle` in the same event that starts the work; a guard
  checked before an `await` and set after it lets a second Enter or click through.
- **Every async path ends in a state.** A failure, timeout or cancel is a transition, never a log line
  or a silent `return`. A request that can hang gets a timeout, so the UI can't stay "Loading" forever.
- **Test the pure transition.** Replay the bug's event sequence as a test that fails on the old logic,
  then cover stale attempts and every exit (success, failure, timeout, cancel). Build events the way
  production does; these tests need no DOM, timers or mocks.

## Tool calls stay quiet

The answer is what the user came for; tool calls (Python, web, memory, computer access, screen control, MCP,
skills, in chats and in Code) are steps and never flood the conversation.

- **A run of calls is one quiet line** that says what they did ("Searched the web twice, read 3 pages") or what
  the running one does (`lib/chat/tool-runs.ts`, `lib/agent/transcript.ts`). It opens on a click, never by itself.
- **Inside it, each call is one line too**, closed until clicked: no bordered card, no output, arguments or
  screenshot shown open.
- **Failures stay folded.** A failed call marks its line (**Failed**, **· 1 failed** on the run) and the model
  reports what matters in its answer; the error text waits behind the click.
- **Only a result that is the answer shows open**: a picture or video the model made, a visual answer, a
  question for the user. A new tool's display follows these rules; don't give it a card of its own. The one
  exception is the live view of background app control (owner, 2026-12-07; docs/product/code.md#the-live-view):
  a picture of the app being used, open while the reply runs and gone when it ends.

## UI text lives in the catalogs

Words the user sees come from `src/messages/en/<namespace>.json` (ICU MessageFormat), never from inline strings;
the full guide is [docs/product/i18n.md](../docs/product/i18n.md). English is the source; every other locale in
`src/messages/locales.ts` has the same files, and a change to English UI text is made in every language in the same
change (docs/product/i18n.md#translations).

- **Read them with next-intl:** `useTranslations("ns")` in Client Components, `await getTranslations("ns")` in
  Server Components, `translator("ns")` from `@/lib/i18n/core` in `lib/` code. Write keys out in full
  (`t("groups.today")`, never a template), and use one message with arguments instead of gluing pieces.
- **Counts are plurals, choices are selects** (`{count, plural, one {# file} other {# files}}`), never "file(s)" or
  a ternary between two strings.
- **Format with `useFormatter()` / `formatter()`** and the named formats in `lib/i18n/formats.ts`, not
  `toLocaleString()` or `join(", ")`.
- **The `i18n/no-ui-literals` rule covers `app/`, `components/` and `hooks/`** (`I18N_FILES` in `eslint.config.mjs`).
  Words built in `lib/` for the UI use `translator()` too, and tables of labels hold ids, with the words looked up
  where they're shown (`selectKey()` for ids with `-`). The rule misses text passed through calls
  (`setError("...")`), so check those by hand. The catalog test (`lib/i18n/catalog.test.ts`) fails on missing or
  unused messages, and only sees a translator declared in the same function: pass words, not `t`, to helpers.
- **Not UI text:** system prompts, tool descriptions and anything else a model reads, logs, and developer errors.

## TypeScript that Node can run

`lib/` code also runs in plain Node with its types stripped (the SFT export's prompt bridge,
`scripts/app-prompts/bridge.mjs`), so it uses only syntax that can be erased: no parameter properties
(`constructor(readonly status: number)`), enums or namespaces. `erasableSyntaxOnly` in `tsconfig.json`
enforces it.

## Plain-HTTP pages

A self-hosted app can be opened over plain HTTP at a LAN or Tailscale address
(`http://192.168.x.x:3000`), where the page isn't a secure context. Browsers leave out secure-only APIs
there, so calling them directly breaks the app.

- Never call `crypto.randomUUID()` in browser code; use `uuid()` from `@/lib/secure-context`.
- Copy with `copyText()` from the same module, not `navigator.clipboard` directly.
- Guard any other secure-only API (`crypto.subtle`, service workers, the microphone, passkeys) and give
  the user a working fallback or a plain message saying it needs HTTPS. Server code (`lib/server/`,
  `app/api/`) isn't affected.

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## Layout

Paths from the repository root. The repository's map is in [AGENTS.md](../AGENTS.md#layout).

```
web/                  browser chat UI (Next.js + TypeScript); see docs/product/web.md; area rules in web/AGENTS.md
  src/app/            routes; api/*/route.ts proxy to the model server; icon/OG images (brand: docs/product/web.md#interface);
                      login/ and admin/ pages, account/ (opens Settings on the account) and api/auth|account|admin (docs/product/accounts.md); link/ + api/auth/device/approve|token (desktop sign-in, docs/product/desktop.md#signing-in);
                      [locale]/ every page, prerendered per language (lib/i18n/routing.ts picks one per request, docs/product/i18n.md#addresses);
                      [locale]/(site)/ the website's pages (/, /how-it-works, /local-models, /products/<id>, /features, /compare, /privacy, /teams, /faq, /contributors, /contact, /download, /terms, /privacy-policy) around one layout;
                      sitemap.ts /sitemap.xml from components/site/site-map.ts (every public page: sitemap, breadcrumbs.tsx, navigation JSON-LD; docs/product/web.md#sitemap-and-sitelinks);
                      components/site/: content.ts builds the pages' copy from the `site` catalog per locale (siteContent(locale)), shell.tsx header and footer, parts.tsx line icons and shared pieces,
                      scenes.tsx the animated scenes drawn in code, people.tsx + people-data.ts the hand-drawn people (after Open Peeps, CC0, restyled),
                      social.tsx the Discord server's and social accounts' marks (SOCIAL_LINKS and CONTACT_EMAIL in lib/site.ts),
                      legal.tsx the terms and privacy policy pages (docs/product/web.md#terms-and-privacy-policy), site.css the site's look, theme-switch.tsx; links in lib/site.ts;
                      seo.ts what search engines and AI crawlers read (robots.ts, llms.txt, llms-full.txt, page metadata, JSON-LD via json-ld.tsx;
                      docs/product/web.md#search-engines-and-ai-crawlers);
                      (site)/contributors/ everyone whose commits are in the repository, from GitHub (lib/contributors.ts checks the reply,
                      lib/server/contributors.ts fetches and caches it; docs/product/web.md#contributors);
                      (site)/changelog/ the public changelog: the repository's GitHub Releases, fetched and cached by lib/server/changelog.ts
                      (NEURALGTR_GITHUB_TOKEN while the repo is private), lib/changelog/changelog.ts the reply's checks, summaries, RSS/Atom feeds
                      and sitemap entries, json-ld.ts; each release at /changelog/<tag> with its own og.png (docs/product/web.md#changelog); native-feed.ts what updates/native/latest.json answers the native app (docs/product/desktop-core.md#the-served-feed);
                      docs/product/web.md#website;
                      docs/ the public docs site (docs.neuralgtr.com, docs/product/docs-site.md): pages from content/docs/ (+ the console's
                      docs_pages rows), its own robots.txt, sitemap.xml, llms.txt, llms-full.txt, search.json; logic in lib/docs/ (pages.ts
                      format + staleness, search.ts, site-files.ts, url.ts the docs host) and lib/server/docs/ (store.ts repository + database,
                      live.ts the cached published pages), UI in components/docs/, the console's section components/admin/sections/docs.tsx;
                      app/ the app itself: app/page.tsx the chat, app/code/ (ChatApp in its Code view: same shell as chats,
                      docs/product/web.md#code-page); old /code redirects there, and the desktop app's / goes to /app (docs/product/web.md#addresses);
                      share/[token] (read-only link page) and api/shared|share|reports (docs/product/sharing.md); api/summary, api/geo;
                      api/tools (web_search / fetch_url for the model, SSRF-guarded);
                      api/hosted/v1 (the hosted models as a model server for the desktop app's bundled server, held to the allowance, and its web search; docs/product/desktop.md#hosted-models);
                      pair/ (the phone page) and api/relay/[room] (the phone relay, NEURALGTR_PHONE_RELAY; docs/product/phone.md)
  content/docs/       the docs site's pages, one Markdown file each with front matter (docs/product/docs-site.md#content);
                      <locale>/ their translations (docs/product/docs-site.md#translations)
  src/proxy.ts        keeps each host to its routes (NEURALGTR_SURFACE: product vs admin console vs docs, lib/surface.ts; the docs and admin hosts by name, NEURALGTR_DOCS_URL,
                      NEURALGTR_ADMIN_URL, passed on in the x-neuralgtr-surface header that lib/server/request-surface.ts reads; docs/operations/services.md#one-process-several-hosts), redirects /account, /admin (and /app when accounts are required) to /login, and old /code to /app/code
  public/brand/       NeuralGTR lockups (light/dark); public/site/ screenshots on the website and the Code page
  src/components/     React components by feature (chat/ (project-home.tsx a project's page), share/ (share-panel.tsx the pieces every share dialog is built from, code-share-dialog.tsx a Code session's **Share link…**, shared-session-view.tsx its link's page), account/ (sign-in, and account-settings.tsx the account's sections of Settings), admin/, share/, pairing/ the phone page), shared pieces in ui/;
                      admin/ is the console (docs/product/admin.md): admin-app.tsx shell, console.css its chart colours (docs/product/admin.md#look), shared.tsx the pieces every section is built from, sections/ one file per section (overview.tsx how many people use the app, column-chart.tsx the one chart), command-palette.tsx (Cmd+K);
                      analytics/analytics-beacon.tsx counts pages, time, vitals and download clicks in the website, docs and app layouts; site/analytics-choice.tsx the footer's off switch
  src/hooks/          use-*.ts React hooks; use-workspace.ts (chats, settings and the account together: what the page and the native app's host both run) over use-chat.ts (conversations and replies), which builds on use-memories.ts and use-models.ts; use-mode-text.ts the Code permission modes' words; use-linked-workspaces.ts hands the agent host the linked projects' context
  src/lib/            logic by feature; small shared helpers at the top (surface.ts host rules, site-pages.ts the website's paths (shared with the extension), site-url.ts the site's address (NEURALGTR_SITE_URL), text-languages.ts the quick word rules' phrase tables per language (docs/product/web.md#rules-in-other-languages), secure-context.ts uuid() and
                      copyText() for plain-HTTP pages (web/AGENTS.md), content-policy.ts hosted-channel
                      setting, theme.ts + built-in-themes.ts (the named themes, contrast-tested; docs/product/web.md#themes), shortcuts.ts the shortcut registry with the user's own keys (hooks/use-shortcuts.ts, components/chat/shortcuts-settings.tsx + shortcut-recorder-machine.ts; docs/product/web.md#keyboard-shortcuts), csv.ts exports, admin-routes.ts console addresses, health.ts, usage-meter.ts, donate.ts Donate
                      dialog addresses, app-version.ts build id + update card (api/version, docs/product/web.md#updates),
                      feature-tips.ts first-run tips (docs/product/web.md#tips))
    chat/             conversation-store.ts, projects.ts (what belongs to a project, its context for Code and chats; docs/product/web.md#projects), branches.ts (message versions), chat-title.ts, chat-export.ts, search-chats.ts (the search box's hits), api-client.ts, sse.ts (the reply stream reader, shared with the extension), thinking.ts (thinking a model wrote into its reply moved to the reasoning, run by sse.ts; docs/product/web.md#thinking-in-the-reply), api-errors.ts;
                      context.ts (date/time/location block, history fitting, summaries written ahead; docs/product/web.md#context),
                      fit.ts (requests fitted to the window by measured size, and what an overflow error teaches; shared with Code), image-mentions.ts (pictures named in a message, `@pasted-image-1.png`; hooks/use-image-mentions.ts, components/chat/mention-backdrop.tsx),
                      steer.ts (queued messages that join a running reply between tool rounds),
                      side-question.ts + side-question-machine.ts (quotes from a reply, side questions, the long-message fold; also in Code, components/chat/long-text.tsx),
                      checkpoint.ts (the structured summary format + prompt, shared with Code compaction),
                      context-usage.ts (context meter count; components/chat/context-meter.tsx), context-info.ts (the meter's figures and lines, shared with the native app), chat-usage.ts (tokens and cost per reply and chat), loop-guard.ts (ends looping replies), tool-runs.ts (a run of tool calls as one quiet line, like Code's),
                      wait-status.ts (what a slow reply start says); model-switch.ts (what another model picked mid-chat has to read again); attachments.ts (reading files; attachment-drawing.ts, loaded when needed, draws pictures and PDF pages in a page) + attachment-content.ts (messages as model content, no PDF code: the agent loop and ngtr use it), image-describe.ts (our vision model describes images for our text-only models), attachment-text.ts (attached files vs typed text:
                      links and queries only from the typed part), file-store.ts (whole text of big attachments in IndexedDB, searched
                      in full), retrieval.ts (hybrid BM25 + embedding document search); canvas.ts (side editor the model edits);
                      code-tool.ts + python-runner.ts (in-browser Python); memory.ts (add/update/forget ops, retrieval, earlier-chat
                      lookup; docs/product/memory.md); location.ts (ask for the place when a message needs it), geo.ts (NEURALGTR_GEOCODER_URL)
    handover/         what moves from the Electron app's window to the native app (docs/product/desktop-core.md#from-the-electron-app): items.ts (what an item is, checked), read.ts (reads the window; `STAYS` names what isn't handed over: a new storage key is decided on there), merge.ts (adds it to the native app's file in one transaction), preferences.ts (theme, language, Code's settings)
    workspace/        chats, settings and the account without a page, for the native desktop app (docs/product/desktop-core.md#chats-settings-and-accounts): protocol.ts (chat-protocol/v1, applyChatEvent), wire.ts (messages as text, with bytes), headless.ts (hooks/use-workspace.ts
                      rendered into nothing), state.ts + publish.ts (the state as shown, and what changed), ago.ts ("3 days ago" in every count, for a client without them), beside.ts (scheduled chats and the canvas as a client shows them), commands.ts + provider-commands.ts + local-commands.ts (models on this computer) + connector-commands.ts + skill-commands.ts + device-commands.ts (plugins, the browser extension, paired devices, Local Anywhere) + share-commands.ts (shared models) + session-link-commands.ts (a Code session's read-only link) + handoff-commands.ts (Continue in Code) + side-commands.ts (side questions about a Code session) + wait-commands.ts (what is said while a reply hasn't started, and when) + account-commands.ts (the account's sections in Settings) + first-commands.ts (the first start and the tips) + media-commands.ts (pictures and videos the model made), voice-commands.ts (dictation, reading aloud, voice mode) + voice-sound.ts (voice mode's microphone and loudspeaker, which are the native window's) + realtime-socket.ts (a realtime call over a WebSocket) + computers.ts (other computers whose models are used here) + code-commands.ts (Settings → Code) + shortcut-commands.ts (the user's own keys) + fields.ts (what a client may ask, checked), worker.ts (its thread in the host),
                      page/ (storage.ts localStorage and IndexedDB in one SQLite file, event-source.ts, door.ts requests to the app's server, page.ts the rest of a page), control-commands.ts (what is allowed without asking, an organization's policy), python.ts (Python in the app's own web page), plugin-looks.ts (plugins' themes)
    models/           identity.ts (who the model is and where it runs, first in every system prompt) + products.ts (NeuralGTR's products, what is connected here, when to recommend one; right after it) + family-prompts.ts (a note per model family, only where a probe showed one), local-label.ts (the "This Mac: …" label of local models), model-choice.ts (default model per place, archived GTR models kept hidden (GTR_HIDDEN); research and external models never auto-picked;
                      NEURALGTR_RESEARCH_MODELS, docs/product/web.md#research-models),
                      catalog.ts (models.dev catalog: windows, prices, vision of external models; server side lib/server/catalog.ts,
                      NEURALGTR_MODEL_CATALOG_URL, docs/product/providers.md#model-catalog),
                      model-tags.ts (picker families, tags and the line of facts), model-strengths.ts (picker names, blurbs and "Best for chat/coding/vision" ranks,
                      docs/product/web.md#best-for), model-servers.ts (routing rules for NEURALGTR_API_URLS);
                      bring your own model (docs/product/providers.md): providers.ts (types, presets incl. DeepSeek/Gemini/xAI, validation),
                      device-providers.ts (keys kept in the browser), edit-connection.ts (adding, changing, testing and removing a connection, on this device or in the account), model-options.ts (per-model options, helper model), provider-api.ts,
                      workspace-config.ts (model setup file), local-models.ts (running local models as device connections), local-api.ts (the local API as its clients see it, shared by `ngtr launch` and the VS Code extension), local-api-status.ts (the same as the app reports it, for Settings), launch-tools.ts (the tools `ngtr launch` starts; components/chat/launch-tools-card.tsx), local-jobs.ts (what a model does, the recommended speech, transcription and decision models), local-custom.ts (one's own models: shape and limits; components/chat/local-custom-editor.tsx, docs/product/local-models.md#your-own-models), local-load.ts (when and where one loads ahead of a message), read-ahead.ts (a loaded local model reads a chat's instructions and tools before the first message; hooks/use-read-ahead.ts), local-catalog.ts (the recommended local models, served at app/updates/desktop/local-models.json, and the better-model pick; docs/product/local-models.md#the-recommended-list), local-setup-machine.ts (the one-click setup's plan and lifecycle; components/chat/local-setup-card.tsx), local-search-machine.ts (the Hugging Face search as you type; hooks/use-local-models.ts, components/chat/local-models-settings.tsx (+ local-import.tsx the Safetensors import), local-model-offer.tsx in the picker, keep-awake-row.tsx Settings → General's keep-awake choice, running-models.tsx in the header)
    voice/            voice mode (docs/product/web.md#voice-mode): voice.ts (endpointer, echo gate, sentence stream, Whisper
                      prompt/filter), tts.ts (Kokoro in OPFS, streaming speaker), whisper-web.ts (Whisper in a worker when there is no server or recognizer), mic.ts (16 kHz AudioWorklet mic), vad.ts (Silero VAD
                      in a worker), transcribe.ts, spoken-text.ts (where dictated words go in the box; hooks/use-voice-input.ts + components/chat/mic-button.tsx, the one mic of chats and Code), local-voice.ts (a local model as the voice engine; components/chat/local-model-try.tsx), wav.ts, sound.ts (what voice mode listens and speaks with), realtime-call.ts (the line of a realtime call), realtime-machine.ts + realtime-request.ts; api/models/wake starts the GPU
    knowledge/        knowledge bases (docs/product/web.md#knowledge-bases): knowledge.ts (limits, what a chat searches, the prompt block, export/import), store.ts (texts and vectors
                      in IndexedDB), search.ts (BM25 + embeddings over them), sync.ts (texts kept in the account); hooks/use-knowledge.ts, components/chat/knowledge-settings.tsx, knowledge-picker.tsx
    visuals/          visual answers (docs/product/web.md#visual-answers; components in components/chat/visuals/): chart.ts, chart-drawing.ts (a chart as shapes, for the page and the native app), quiz.ts,
                      visuals.ts (charts, tables, quizzes, flashcards); choices.ts (```choices questions with clickable answers,
                      docs/product/web.md#questions; also used server-side); preview.ts (HTML/SVG/Mermaid)
    desktop/          desktop-bridge.ts (calls to the desktop main process), desktop-script.ts (marks the page as the desktop app's before first paint), handover.ts (this window's part in giving its data to the native app), remembered.ts + policy-lines.ts (remembered approvals and a managed policy in words, for the page and the native app), device-keys.ts (This-device provider and search keys: browser storage, or the system keychain through the main process in the desktop app; docs/product/providers.md#where-keys-are-kept), desktop-app.ts (native menu commands), windows.ts + app-windows.ts (the desktop app's windows: shared types, this window's kind and calls; components/code/code-window.tsx a window with only Code; docs/product/desktop.md#windows), plugins-client.ts (plugins as listed, installed, updated and removed; components/chat/plugins-settings.tsx) + plugin-panels.ts (what a plugin's panel keeps), managed-policy-client.ts (the team policy, shown read-only), update-status.ts (the desktop app's updates as Settings → About shows them; components/chat/about-settings.tsx, hooks/use-desktop-updates.ts), whats-new.ts (the notes of the releases since the last version, shown once after an update; hooks/use-whats-new.ts, components/chat/whats-new-dialog.tsx, docs/product/desktop.md#whats-new-after-an-update), rollout.ts (the staged rollout's length, set in the admin console and sent in the update feed; docs/product/admin.md#desktop-update-rollout),
                      computer.ts (computer-access tools for Code and chats, docs/product/code.md#computer-access), screen.ts (screen-control tools, offered while the desktop app reports `screen:status` on, docs/product/code.md#screen-control), live-view.ts (the picture of the app a reply is using in the background, docs/product/code.md#the-live-view; hooks/use-app-live.ts, components/chat/app-live-view.tsx)
    browser/          the user's own browser through the extension (docs/product/browser-extension.md): tools.ts the user_browser_* tools, snapshot.ts a page's accessibility tree as text with refs (the desktop app's built-in browser too),
                      prompt and messages (shared with extension/), link.ts the app↔extension handshake, client.ts chats' side (the page
                      bridge, or the agent host in the desktop app); the Node link server is lib/agent/node/browser-link.ts;
                      policy.ts what the agent may do on a site, shared by the extension and the desktop app's built-in browser. That browser
                      (docs/product/code.md#the-agent-browser): agent-browser.ts its tools' words, state.ts the types its panel and main
                      process share, panel.ts + import-machine.ts the pure UI parts; components/code/browser-panel.tsx, browser-chrome.tsx,
                      browser-pages.tsx, components/chat/browser-settings.tsx
    tools/            tools any model can call (docs/product/web.md#tools): chat-tools.ts (which sets a chat gets + prompt lines),
                      web-tools.ts (web_search, fetch_url via api/tools), memory-tools.ts (remember, forget, recall),
                      repair.ts (a model's tool call fixed against the tool's schema, shared with Code) + tool-output.ts
                      (long results cut for the model and kept whole for read_output),
                      mcp-apps.ts (an MCP server's own page for a tool's result: what is read, its policy and sandbox) + mcp-app-bridge.ts (its lifecycle and checked messages; components/chat/app-frame.tsx the frame, mcp-app.tsx, and plugin-panel.tsx for plugins' panels, docs/product/code.md#mcp-apps), mcp-tools.ts (your MCP servers' tools in chats, desktop only, chat:mcp-* in desktop host.ts; docs/product/code.md#mcp-servers-in-chats), mcp-form-machine.ts (an MCP server's input form in the app window, components/chat/mcp-form-dialog.tsx),
                      skill-tools.ts (skills in chats: built-ins, the skill tool, /name; docs/product/web.md#skills) + skill-store.ts (browser skills) + skill-writer.ts (AI writes a skill, api/skill-draft)
    agent/            NeuralGTR Code's agent loop, run in the page: loop.ts (+ read-only subagents, the task tool, tool-call repair, long outputs, one last turn at the step limit), pictures.ts (which pictures a request carries), node/pdf.ts + lib/documents/pdf-text.ts (a PDF's text), compaction.ts (checkpoint near the window, written in the background, docs/product/code.md#compaction), tools.ts schemas + permissions (allow/deny rule matching), git-safety.ts (git commands asked every time: force pushes, reset --hard, rebases, --no-verify; docs/product/code.md#git-commands-that-are-always-asked), project-checks.ts (the project's own test, lint and build commands for the prompt, read by desktop/src/code/tools.ts; docs/product/code.md#project-checks), plugins.ts (approved plugins' hooks run in QuickJS, docs/product/code.md#plugins), project-rules.ts (a project's saved permission rules) + policy.ts (the one rule vocabulary for project, your own and team rules, docs/product/code.md#permission-rules; components/code/rules-editor.tsx), limits.ts (token and dollar caps per turn and session, docs/product/code.md#usage-limits), instruction-updates.ts (changed AGENTS.md, skills or MCP text as dated notes, docs/product/code.md#instruction-updates), attention.ts + attention-client.ts (a sound and a notification when a session needs you or finishes, docs/product/code.md#attention), prompt.ts (AGENTS.md
                      first), mentions.ts (`@` mentions in a message: parsing, the composer's menu, what they attach; shared with ngtr, docs/product/code.md#mentions), instructions.ts (subfolder AGENTS.md added to tool results), shapes.ts (sessions and automations checked when they are read back or come from a copy), commands.ts (slash commands + built-in skills; docs/product/code.md#skills-and-slash-commands), skill-settings.ts (turned-off skills), code-settings.ts (Settings → Code, docs/product/code.md#settings), protocol.ts (agent-protocol/v1 commands and events, applyEvent; docs/product/agent-host.md), question.ts (the call that waits for an answer, what it would run, when a yes counts; every client uses it), visible.ts (characters that can't be seen, written out), host.ts (the agent host: runs sessions' turns, background subagents and automations behind the protocol, everything outside it injected), script.ts (Code mode's `run_script`: a QuickJS program whose `tools.*` calls go back through the loop, docs/product/code.md#code-mode), automation-words.ts (automations in words for the native app), automations.ts (schedules and caps, docs/product/code.md#automations) + cron.ts (cron expressions with a time zone) and components/code/automation-fields.tsx (when one runs, its next runs, its history), subagent-tree.ts (the limits a tree of subagents shares) + subagent-view.ts (the tree as shown; components/code/subagent-tree.tsx, docs/product/code.md#subagents-of-subagents), wire.ts (the protocol as JSON lines/frames: serveHost) + sdk.ts (createClient, docs/product/agent-host.md#sdk), node/ (the host in the desktop app's background process: host-main.ts entry, host-process.ts messages with the main process, file-store.ts sessions and automations on disk (session-log.ts each session as an append-only log, docs/product/agent-host.md#session-logs), search-index.ts their FTS5 index (node:sqlite), diagnostics.ts the host's state, profiles and private bug reports (docs/operations/troubleshooting.md), phones.ts one encrypted relay connection per paired phone, script-engine.ts the QuickJS engine Code mode runs in, Node only), sessions.ts (the page's client of the host + IndexedDB store), session-export.ts (a session as a file, Export to share's stripping) + session-share.ts (the stripped copy a Code session link shows, and the server's check of it), diff.ts, files.ts (project path, files a turn saved), goal.ts (goal mode `/goal`: the lifecycle and the check, docs/product/code.md#goal-mode), handoff.ts + handoff-machine.ts (a chat's task continued in a new Code session: the first message, the continue_in_code tool, the dialog's lifecycle; hooks/use-code-handoff.ts, components/chat/handoff-dialog.tsx) + terminal-handoff-machine.ts (outside the desktop app: the hand-off left in the account for `ngtr --from-chat`, lib/server/handoffs.ts + api/handoffs; hooks/use-terminal-handoff.ts, components/chat/terminal-handoff-dialog.tsx, the extension's side panel; docs/product/web.md#continue-in-code), team.ts (sessions that work together: the board, held files, messages, helper sessions; docs/product/code.md#sessions-that-work-together), session-search.ts (search across sessions + the search_sessions tool), transcript.ts (lookups folded into one line, the session as messages for `/btw` side questions; docs/product/code.md#a-quieter-transcript), code-comment.ts (Comment on lines selected in a diff, docs/product/code.md#commenting-on-code), worktree-machine.ts (a worktree session's branch menu; components/code/worktree-menu.tsx), folders-machine.ts (the folders dialog that opens a project with several folders; components/code/folders-dialog.tsx, docs/product/code.md#projects-with-several-folders), stats.ts (Inspector numbers), cache-warm.ts + cache-warm-machine.ts (keeps the provider's prompt cache warm, docs/product/code.md#cache-warming), terminal.ts (the Code terminal's page side, docs/product/code.md#terminal); UI in components/code/
                      (code-workspace.tsx the workspace, session-tabs.tsx the open sessions as tabs (lib/agent/session-tabs.ts their rules, hooks/use-session-tabs.ts; docs/product/code.md#session-tabs), file-preview.tsx + previews/ a project file shown in the Files tab (lib/documents/preview.ts kinds and limits, office-preview.ts + office-xml.ts Office files as plain data; docs/product/code.md#file-previews), project-group.tsx a project and its sessions in the sidebar, session-view.tsx a session's transcript and composer, mention-menu.tsx the composer's `@` menu, tool cards, asked-call.tsx all of what a waiting call would do (the desktop's card and the phone's page), whole-text.tsx its box that says how much is below the edge, rewind-menu.tsx, goal-bar.tsx, note-row.tsx the quiet lines for thinking and notes, inspector.tsx with running-now, changes-view, files-panel, terminal-panel and skills-panel: docs/product/code.md#inspector);
                      Settings → Skills and Code in components/chat/skills-settings.tsx, code-settings.tsx, hooks-settings.tsx, mcp-settings.tsx (their rows: lib/agent/hook-rows.ts, mcp-rows.ts)
    connectors/       connectors (docs/product/connectors.md): directory.ts the remote MCP servers app makers publish, connect-machine.ts connecting one (driven by hooks/use-connectors.ts, for the page and the native app), secrets.ts typed env values and headers, account.ts the three places a connector is kept and the account copy's checks (server: lib/server/connectors/store.ts, api/connectors, desktop app only; docs/product/connectors.md#where-a-connector-is-kept); components/chat/connectors-settings.tsx (Settings → Connectors)
    mcp/              neuralgtr-server.ts NeuralGTR as an MCP server (the protocol and tools; run over stdio by desktop/cli/mcp-serve.ts, `ngtr mcp serve`)
    search/           web search layer (docs/product/search.md): hits.ts freshness + hit ranking; source-notes.ts what is said under a reply's sources; verify.ts reply figures and names
                      vs cited sources, repeated list items; backends.ts + device-search.ts the user's own search API key (Exa, Tavily,
                      Firecrawl, Parallel, Brave, Serper, Jina, Linkup, Perplexity, Kagi) or own SearXNG address (kept in the browser, docs/product/search.md#search-backends), sent to lib/server/search-backends.ts
    elsewhere/        projects over SSH and in WSL (docs/product/remote.md#projects-over-ssh-and-in-wsl): target.ts (a checked host or distribution, names in an SSH config), machine.ts (the connection's lifecycle, shared with desktop/src/code/elsewhere.ts), protocol.ts, link.ts (the page's side: Code switched to that computer and back); components/code/elsewhere.tsx + elsewhere-dialog.tsx
    pairing/          Code on your phone and remote control (docs/product/phone.md, docs/product/remote.md): channel.ts (hybrid X25519 + ML-KEM-768 pairing, AES-GCM frames), relay-client.ts,
                      pairing.ts (PhonePairing, access levels, command and call allowlists), push-machine.ts + hooks/use-phone-push.ts + public/pair-sw.js (phone notifications), phone-machine.ts + phone-store.ts (phone page), pair-machine.ts (desktop dialog),
                      remote-guard.ts (a full-control device's commands rebuilt from the computer's facts; sessions kept to the computer out of every device's reach),
                      computers.ts (whether a synced session's computer can be reached), remote-bridge.ts + remote-machine.ts
                      (the Code workspace over the relay; components/code/remote-code.tsx, api/remote);
                      `ngtr serve` (docs/product/remote.md#a-server-ngtr-serve): serve-protocol.ts, serve-client.ts (the connection, also the SDK's), serve-machine.ts + serve-token.ts (the pairing page app/serve, components/pairing/serve-gate.tsx), full-access.ts (what a full-control client gets of a host), components/code/serve-code.tsx, hooks/use-remote-offer.ts (which computer serves the page, for the sidebar);
                      pairing through the account: components/code/your-computers.tsx (Code → Your computers), api/account/computers +
                      lib/server/accounts/computers.ts (the listed offers), node/phones.ts `lobby` (the computer's standing offer);
                      hooks/use-phone.ts, components/chat/phones-settings.tsx (Settings → Code → Phones and browsers), pair-dialog.tsx;
                      cloud coding (docs/product/cloud-coding.md, NEURALGTR_CLOUD_CODING): lib/cloud/ provider.ts (the sandbox provider interface) + fake-provider.ts, protocol.ts (the invitation,
                      messages, each worker tool's argument check, output cap), worker-tools.ts (WORKER_TOOLS and the run length, free of the pairing code), worker.ts (the worker's logic, fenceNetwork), link.ts (the user's side), cloud-machine.ts (the screen's lifecycle;
                      components/code/cloud-computer.tsx, opened by cloud-entry.tsx from synced-code.tsx and the workspace);
                      Code sessions on the cloud computer (NEURALGTR_CLOUD_SESSIONS, docs/product/cloud-coding.md#sessions-on-the-cloud-computer): cloud-sessions.ts (each session's link, run by the desktop main process) + session-machine.ts,
                      cloud-choice-machine.ts (the composer's Local/Cloud notice; components/code/cloud-session.tsx, hooks/use-cloud-sessions.ts); lib/server/cloud/ broker.ts (runs, caps, sweep; cloud_runs table) + providers.ts + modal-provider.ts (Modal Sandboxes) + local-provider.ts (development only), api/cloud/runs;
                      Local Anywhere (the computer's local models from another browser, docs/product/local-anywhere.md): anywhere-protocol.ts (what may be asked, the computer's allowlist), anywhere-machine.ts +
                      anywhere-link.ts (the browser's link), anywhere-client.ts, anywhere-store.ts, saved-computers.ts (kept as one text: ngtr, the native app), anywhere-connect.ts, anywhere-join-machine.ts + join.ts, shown.ts (a paired device as Settings lists it), guests.ts (other people invited to the computer's models: daily limit, end date, docs/product/local-anywhere.md#sharing-with-other-people; components/chat/anywhere-guests.tsx); models/anywhere.ts (model ids), chat/model-fetch.ts (which way a model request goes), node/anywhere.ts (the computer's side),
                      desktop/src/code/local-anywhere.ts (its settings, native question, staying awake); hooks/use-anywhere.ts, components/chat/anywhere-settings.tsx + anywhere-computers.tsx, pair/models
    schedules/        scheduled chats (docs/product/web.md#scheduled-chats): schedules.ts types + next run, client.ts, merge.ts
                      (runs into chats), schedules-machine.ts; hooks/use-schedules.ts, components/chat/schedules-dialog.tsx
    analytics/        first-party usage statistics (docs/product/analytics.md): events.ts the beacon format, closed event lists, path cleaning; client.ts sending + the off
                      switch; consent.ts cookies; choice-machine.ts; report.ts the console's query and report types; installs.ts counting installed desktop copies without ids (shared with desktop/src/install-count.ts,
                      received by app/updates/desktop/[target]/count/, docs/product/analytics.md#app-installs); server side in lib/server/analytics/ (installs.ts, store.ts visits,
                      reports, retention; settings.ts NEURALGTR_ANALYTICS), routes api/analytics (+ /choice) and api/admin/analytics
    accounts/, sharing/, sync/   shared types and browser clients (accounts/features.ts: what goes through the account, its switches and routes, shared with the desktop app (hooks/use-account-features.ts); accounts/settings-link.ts: addresses that open Settings on an account section; sharing/projects.ts: shared projects' client and merge (hooks/use-shared-projects.ts); sharing/code-share-machine.ts: the Share link dialog's lifecycle; sharing/model-shares.ts + model-invite-machine.ts: shared models' types and the invite page's lifecycle (components/share/model-invite-page.tsx, components/chat/shared-models-settings.tsx); sync/preferences.ts: the theme and Code's settings as one synced item; sync/code-sessions.ts: Code sessions' synced copies,
                      written in the desktop app by lib/agent/session-sync.ts, listed in a browser by components/code/synced-code.tsx;
                      docs/product/sync.md#code-sessions); staff roles in accounts/permissions.ts (checked by adminHandler); accounts/avatar.ts every account's picture, worked out from its id (docs/product/accounts.md#profile-pictures)
    server/           server-only code: models.ts routes each model id to its servers with fallback (NEURALGTR_API_URLS);
                      mail/ account email through Resend (mail.ts `sendMail`, the daily cap and `mailEnabled`; templates.ts every email; docs/product/mail.md);
                      media.ts image and video generation on the user's provider (api/media, caps; types and tools in lib/media/, docs/product/web.md#image-and-video-generation); replies.ts background replies (run on without the browser, followable by id; api/chat/replies/[id],
                      docs/product/web.md#background-replies); keep-alive.ts (pings in quiet reply streams so Heroku and Cloudflare keep them open, docs/operations/hosting.md#cloudflare) + model-reply.ts (a model's reply passed on behind that idle limit, for api/chat and api/hosted); health.ts (calls to our model/search/embedding servers counted per
                      minute into the database for the System page; docs/product/admin.md#system-health);
                      accounts/ (Postgres: store.ts one import for core, users, auth (sign-in, sessions, TOTP), invites, usage and user-admin; db.ts plain SQL via pg, PGlite locally and in tests, schema.ts migrations; accounts,
                      sessions (30 d idle, 90 d absolute, rotated on sign-in and security changes, `__Host-` cookies on HTTPS), TOTP,
                      passkeys.ts WebAuthn via @simplewebauthn, device-links.ts desktop sign-in links, breach.ts breached-password check (NEURALGTR_BREACH_CHECK), bot-check.ts the Turnstile bot check on sign-up and Forgot password (NEURALGTR_TURNSTILE_*, docs/product/accounts.md#bot-check), usage,
                      allowance.ts the usage allowance in model time (spend table; the arithmetic in lib/accounts/allowance.ts, docs/product/accounts.md#usage-allowance),
                      ../hosting-budget.ts the monthly hosting budget (GPU awake time + cloud runs, refuses hosted requests once used; the arithmetic in lib/accounts/hosting-budget.ts, docs/operations/hosting.md#the-hosting-budget),
                      address.ts visitor address from the proxy's X-Forwarded-For entry + IPv6 /64 (NEURALGTR_PROXY_HOPS),
                      client-version.ts 426 for too-old desktop/ngtr (NEURALGTR_MIN_CLIENT), admin; NEURALGTR_ACCOUNTS, NEURALGTR_ADMIN_EMAILS, NEURALGTR_DATABASE_URL, NEURALGTR_DB);
                      sharing/ (shared chats: encrypted store, SSE pub/sub; NEURALGTR_DATA_KEY; projects.ts shared projects; code-sessions.ts Code session links, docs/product/sharing.md#code-session-links; model-shares.ts shared models (a connection shared with other accounts, api/model-shares, join/models, docs/product/sharing.md#shared-models); docs/product/sharing.md);
                      schedules/ (scheduled chats: store.ts encrypted schedules + runs and every limit, runner.ts the minute
                      ticker; api/schedules, api/schedules/tick for a cron; NEURALGTR_SCHEDULED_CHATS, docs/product/web.md#scheduled-chats);
                      relay.ts (the phone relay: rooms in memory, caps; docs/product/phone.md#the-relay);
                      sync/ (account sync: chats, projects, memories, settings encrypted per user; events.ts tells the account's other devices at once (api/sync/events); NEURALGTR_SYNC_*; api/sync,
                      hooks/use-account-sync.ts; docs/product/sync.md); providers/ (context.ts AsyncLocalStorage, store.ts encrypted
                      account keys, search-store.ts the account's search engine, openai.ts, responses.ts (OpenAI's Responses API, translated to and from Chat Completions), anthropic.ts, kept-reasoning.ts (signed reasoning put back between tool steps, in memory), endpoint.ts SSRF guard + NEURALGTR_LOCAL_PROVIDERS; api/providers,
                      components/chat/models-settings.tsx)
                      Shared UI worth knowing: components/chat/action-menu.tsx (the + and phone More menus),
                      components/ui/provider-logos.tsx (provider and app logos for the website and the app, MIT, LobeHub Icons) + brand-tile.tsx (`BrandTile` and `ConnectorTile`: a mark on its brand colour, the rest of the marks loaded from brand-marks.ts on first use; LobeHub Icons and Simple Icons, CC0)
    network/          corporate.ts (proxy, extra certificate authorities, client certificate for every Node process; docs/operations/corporate-networks.md)
  src/messages/       UI strings: <locale>/<namespace>.json ICU catalogs (locales.ts lists the languages; each one's index.ts) + index.ts the registry and `Messages` type;
                      read through next-intl (lib/i18n/request.ts, components/i18n/i18n-provider.tsx + app-i18n-provider.tsx; the website gets only
                      lib/i18n/website-messages.ts, docs/product/i18n.md#what-each-page-loads), lib/i18n/core.ts outside React, request-errors.ts (the server's errors in the language of each request),
                      lib/i18n/locale.ts locale choice, formats.ts named Intl formats, types/i18n.d.ts typed keys; docs/product/i18n.md
  eslint/             no-ui-literals.mjs: the lint rule against hard-coded UI text in migrated files (I18N_FILES in eslint.config.mjs)
  src/types/          shared types
  src/test/           provider-replay.ts (recorded provider traffic replayed in tests, fixtures/providers/; docs/product/agent-host.md#tests; memory-relay.ts the phone relay's code in memory, for the cloud link's tests)
  scripts/            sqlite-to-postgres.mts (one-time copy of an old SQLite accounts file into Postgres); record-provider.mts (records a provider fixture);
                      docs-sources.mjs (before dev and build: each docs page source's last commit day, docs/product/docs-site.md#stale-pages);
                      docs-translations.mts (the docs' missing and out-of-date translations, and stamping one; docs/product/docs-site.md#translations)
```
