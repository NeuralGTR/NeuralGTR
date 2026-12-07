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
  exception is the live view of background app control (owner, 2026-12-07; docs/product/desktop.md#the-live-view):
  a picture of the app being used, open while the reply runs and gone when it ends.

## UI text lives in the catalogs

Words the user sees come from `src/messages/en/<namespace>.json` (ICU MessageFormat), never from inline strings;
the full guide is [docs/product/i18n.md](../docs/product/i18n.md). English is the only language until the owner
adds one.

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
