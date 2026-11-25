# Agent host

Status: design, not built (2026-11-26). Waiting on the owner's answers to [Open questions](#open-questions).

This page covers moving NeuralGTR Code's agent loop out of the page and into a long-lived **agent host**,
plus the protocol that every client uses to drive it. Today a turn runs in the window
(`web/src/lib/agent/sessions.ts` calls `runAgent` in `loop.ts`), so closing or reloading the window stops it.
Several roadmap items need the loop to run without a window:
- the terminal version (`ngtr`),
- automations and scheduled chats,
- a paired phone,
- the agent SDK.

## Contents

- [Where it runs](#where-it-runs)
- [What moves and what stays](#what-moves-and-what-stays)
- [The protocol](#the-protocol)
- [Model calls and keys](#model-calls-and-keys)
- [Approvals with no window open](#approvals-with-no-window-open)
- [Sessions on disk](#sessions-on-disk)
- [Steps](#steps)
- [Open questions](#open-questions)

## Where it runs

The host runs on the user's machine, in a **utility process of the desktop app**. It is not our web server.

- **The tools are already there.** The tools, the command sandbox (`seatbeltProfile`), checkpoints, MCP clients, hooks
  and the terminal all live in the desktop main process (`desktop/src/code/`). A host on the web server would have to
  call back into the user's machine for every tool.
- **It stays the user's own computer.** Projects, files and approvals never leave the machine, so no privacy promise
  in [direction.md](direction.md) changes.
- **It's separate from the main process.** A crash or a hung model call in the loop can't take the window or the
  native dialogs down with it. The main process keeps its role as the only thing that touches the system.
- **The web server can host the same loop later.** A server-side host could run chat-only automations (scheduled
  chats with web tools and no project). That's a separate decision, because it would run on our machines with the
  user's prompts.

`runAgent` already takes everything from outside (`complete`, `runTool`, approvals, `inbox`, `notices`, `update`),
so the loop itself barely changes. What moves is `sessions.ts`'s driver.

## What moves and what stays

| Part | Today | With the host |
| --- | --- | --- |
| Loop (`loop.ts`, `compaction.ts`, `tools.ts`, `prompt.ts`) | page | host (the same modules, bundled from `web/src/lib/agent/`) |
| Session driver (`sessions.ts`: send, steer, stop, rewind, approvals) | page | host; the page keeps a thin client with the same exported calls |
| Session store | IndexedDB in the page | files in the app's data folder (see [Sessions on disk](#sessions-on-disk)) |
| Tools, sandbox, MCP, hooks, checkpoints | main process | main process, called by the host over IPC with the same sender checks |
| Computer access dialog | main process, per call | unchanged: always the native dialog, never in a client |
| Transcript, Inspector, composer | page | page, as a viewer that subscribes to a session |

## The protocol

There's one versioned message protocol (`agent-protocol/v1`). It's JSON, and the same messages run over every
transport:
- Electron IPC for the window,
- stdio for `ngtr`,
- later, an authenticated WebSocket for a paired phone.

Every client is a view: two windows, or a window and a phone, can watch one session at the same time.

**Client → host (commands):**

| Command | Fields |
| --- | --- |
| `session.create` | project id, mode, model |
| `session.send` | session id, text, attachments, command |
| `session.steer` | session id, text (added before the next step, as today) |
| `session.stop` | session id |
| `session.answer` | session id, approval id, decision (allow once, allow for the session, deny) |
| `session.set` | session id, mode, model or computer access |
| `session.rewind` | session id, item id |
| `session.subscribe` / `unsubscribe` | session id, from (the last event seq the client has) |

**Host → client (events):**
- `items.added`, `items.patched` (each with a `seq`),
- `todos`,
- `approval.requested`, `approval.settled`,
- `turn.started`, `turn.ended` (the `RunEnd`),
- `error`.

A client that reconnects sends the last `seq` it has and gets what it missed, so a phone that drops off Wi-Fi catches
up without a reload. Additions only within `v1`; a breaking change is `v2` next to it, the same rule as the HTTP API.

## Model calls and keys

The host sends model calls to the bundled web server's `/api/chat`, the same as the page does today. It uses the
loopback address and the per-launch secret header (`desktopRequestAllowed`). That keeps model routing, provider
adapters, limits and the content setting on one path.

The catch is **device keys**. A connection kept on **This device** lives in the page's `localStorage` and travels
with each request. A host with no window has no page to take it from. The options are in
[Open questions](#open-questions).

## Approvals with no window open

When a tool needs an answer and no client is attached:
- **Interactive session:** the turn waits, showing **Waiting for you**, and a system notification says so. Any
  client that attaches later can answer.
- **Automation or `ngtr --no-input`:** only saved rules apply (`project-rules.ts`). A call that would need asking is
  denied, and the agent is told so. Plan mode and deny rules always win.
- **Computer access:** never automated. With no one at the machine, the call is denied.

## Sessions on disk

Each session is a JSON-lines file of events in the app's data folder, written by the host. It is never written to the
project's `.neuralgtr/`, because a repo must not be able to grant itself anything. The current IndexedDB sessions are
copied over once, on the first start with the host. Big tool outputs (`keepWhole`) move with them. The 7-day limit
stays.

## Steps

Each step lands on its own. Steps 1–4 are behind a **Run Code in the background** setting (`codeHost`, off) until
step 4 is done; then the setting and every check that reads it are deleted.

1. **Protocol types and an in-page host.** The protocol's message types, plus a host that runs in the page behind
   them. `sessions.ts` becomes a client of that host. Nothing visible changes, and the protocol gets tested with the
   loop's existing fake-model tests.
2. **The host in a utility process.** `web/src/lib/agent/` is bundled into `desktop/` (esbuild, like the web server
   build) and run with `utilityProcess.fork`. Tool calls go host → main over a `MessagePort`, checked like page calls
   today.
3. **Sessions on disk** and the one-time copy from IndexedDB.
4. **Turns that survive the window.** Closing the window keeps running turns; the tray or dock shows them; reopening
   subscribes from the last `seq`.
5. **`ngtr`**: a Node CLI that speaks the protocol over stdio to a host it starts. On a machine without the desktop
   app, it runs the host in-process with the same sandbox code.
6. Then: automations, the paired phone (WebSocket with a pairing code, end-to-end between the two devices), and the
   SDK (the protocol plus a small typed client).

## Open questions

These need the owner:
1. **Device keys for the host.** Choose one:
   - **(a)** The host may hold This-device connections, encrypted with the OS keychain (`safeStorage`, like MCP
     secrets). They stay on the machine, never on our server, so the promise in [providers.md](providers.md#where-keys-are-kept)
     still holds. The page stops sending them.
   - **(b)** Background turns may use only Account and local models. Device-key models keep running in the window only.

   (a) is simpler for users; (b) changes nothing about where keys live.
2. **Turns after the window closes.** May a running turn keep going after the last window closes? The app would stay
   in the tray or dock until the turn ends, then quit. Or should closing the window always stop it?
3. **Server-side host for chats.** May scheduled chats run on our web server (the user's prompt and the reply on our
   machines, encrypted like sync)? Or only on the user's desktop?
