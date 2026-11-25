# Agent host

Status: steps 1–3 built (2026-11-26): the protocol, the host in the page or in a background process (behind a
setting), and sessions on disk. Steps 4–6 to build.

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
- [Decisions](#decisions)

## Where it runs

The host runs on the user's machine, in a **utility process of the desktop app**. It is not our web server.

- **The tools are already there.** The tools, the command sandbox (`seatbeltProfile`), checkpoints, MCP clients, hooks
  and the terminal all live in the desktop main process (`desktop/src/code/`). A host on the web server would have to
  call back into the user's machine for every tool.
- **It stays the user's own computer.** Projects, files and approvals never leave the machine, so no privacy promise
  in [direction.md](direction.md) changes.
- **It's separate from the main process.** A crash or a hung model call in the loop can't take the window or the
  native dialogs down with it. The main process keeps its role as the only thing that touches the system.
- **Scheduled chats run on our web server.** A chat-only automation (a scheduled chat, no project) runs there, so it
  runs while the computer is off ([Decisions](#decisions)). Code automations, which need the project's files, stay in
  the desktop host.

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

The types are in `web/src/lib/agent/protocol.ts` and the host in `web/src/lib/agent/host.ts`. Everything outside
the host (the desktop app's tools, the model, settings, rules, storage) comes in through one `HostEnv`, so the same
host runs in the page today and in a utility process later.

**Client → host (commands):**

| Command | Fields | Answer |
| --- | --- | --- |
| `session.create` | the new session (id, project id, mode, computer access) | — |
| `session.delete` | session id | — |
| `session.set` | session id, any of title, model, mode, computer access | — |
| `session.send` | session id, text, run context (project, model, window size, sandbox), attachments, command | when the turn ends |
| `session.steer` | session id, text (added before the next step, as today) | false when nothing is running |
| `session.stop` | session id | — |
| `session.answer` | session id, decision (allow once, always, deny) | — |
| `session.approve-plan` | session id, run context | when the turn ends |
| `session.rewind` | session id, checkpoint item id, project | the rewound message's text |

`session.subscribe` / `unsubscribe` (with the last `seq` the client has) come with step 2, when a client is in
another process.

**Host → client (events),** each with a `seq` that grows by one:

| Event | What it carries |
| --- | --- |
| `sessions.loaded` | the saved sessions, once |
| `session.put` | a whole session (a new one) |
| `session.changed` | changed fields, and the items from the first changed index on (a delta, not the whole list) |
| `session.deleted` | session id |
| `run.changed` | the running turn as clients see it (the call waiting for an answer, queued messages), or null when it ended |

A client never changes a session itself: it folds events into its view with `applyEvent`, which ignores an event it
already has. So a client that reconnects sends the last `seq` it has and gets what it missed, so a phone that drops off Wi-Fi catches
up without a reload. Additions only within `v1`; a breaking change is `v2` next to it, the same rule as the HTTP API.

## Model calls and keys

The host sends model calls to the bundled web server's `/api/chat`, the same as the page does today. It uses the
loopback address and the per-launch secret header (`desktopRequestAllowed`). That keeps model routing, provider
adapters, limits and the content setting on one path.

The catch is **device keys**. A connection kept on **This device** lives in the page's `localStorage` and travels
with each request. A host with no window has no page to take it from. The answer is in
[Decisions](#decisions).

## Approvals with no window open

When a tool needs an answer and no client is attached:
- **Interactive session:** the turn waits, showing **Waiting for you**, and a system notification says so. Any
  client that attaches later can answer.
- **Automation or `ngtr --no-input`:** only saved rules apply (`project-rules.ts`). A call that would need asking is
  denied, and the agent is told so. Plan mode and deny rules always win.
- **Computer access:** never automated. With no one at the machine, the call is denied.

## Sessions on disk

With the background host, each session is one JSON file in `code-sessions/` in the app's data folder, written by the
host (`web/src/lib/agent/node/file-store.ts`): written to a temporary file and renamed into place, so a crash leaves the
previous version, and only files named by a session id are read. Nothing is written to the project's `.neuralgtr/`,
because a repo must not be able to grant itself anything. The window's IndexedDB sessions are copied over once, the
first time Code opens with the setting on; they stay in IndexedDB too, so turning the setting off shows them as they
were then. Big tool outputs (`keepWhole`, for `read_output`) stay in the host's memory for now, so they last until the
app quits rather than 7 days.

## Steps

Each step lands on its own. Step 1 changes nothing visible, so it has no setting. Steps 2–4 are behind Settings → Code
→ **Run Code in the background** (`background` in `code-settings.ts`, off) until step 4 is done; then the setting and
every check that reads it are deleted.

1. **Protocol types and an in-page host** (done, 2026-11-26). The protocol's message types, plus a host that runs in the page behind
   them. `sessions.ts` becomes a client of that host. Nothing visible changes. `host.test.ts` drives the host with a
   scripted model and a fake desktop app: turns, approvals, steering, stop, rewind, plan mode, loading.
2. **The host in a utility process** (done, 2026-11-26). `desktop/scripts/build-agent.mjs` bundles
   `web/src/lib/agent/node/host-main.ts` with esbuild into `build/agent-host/host.cjs`, and
   `desktop/src/code/agent-host.ts` runs it with `utilityProcess.fork` (empty environment). The window's commands
   (`agent:command`, `agent:snapshot`) and the host's events (`agent:event`) go through the main process. The host's
   tool calls go to the main process over the process's port and run through `callFromHost`: the same handlers and
   checks as the window's calls, limited to an allowlist of the calls a turn needs. Model and web-tool requests go to
   the bundled server with the launch's secret header, which is added only to requests for that server. The window
   sends its settings, turned-off skills, saved rules (`agent:config`) and This-device connections (`agent:providers`,
   kept encrypted with `safeStorage` in `code-providers.bin`) when they change. A rule the host saves comes back to the
   window (`agent:rules`). If the process dies, windows get `agent:reset` and take a fresh snapshot from a new one.
3. **Sessions on disk** and the one-time copy from IndexedDB (done, 2026-11-26; see [Sessions on disk](#sessions-on-disk)).
4. **Turns that survive the window.** Closing the window keeps running turns; the tray or dock shows them; reopening
   subscribes from the last `seq`.
5. **`ngtr`**: a Node CLI that speaks the protocol over stdio to a host it starts. On a machine without the desktop
   app, it runs the host in-process with the same sandbox code.
6. Then: automations, the paired phone (WebSocket with a pairing code, end-to-end between the two devices), and the
   SDK (the protocol plus a small typed client).

## Decisions

The owner left these to the project (2026-11-26); they were open questions in the first version of this page.

1. **Device keys:** the host may hold This-device connections, encrypted with the OS keychain (`safeStorage`, like MCP
   secrets) in the app's data folder. They stay on the user's machine and never reach our server, so the promise in
   [providers.md](providers.md#where-keys-are-kept) holds. The window hands them to the host when they change and
   stops sending them with Code's requests. Background turns then work with every model the window can use.
2. **Closing the window:** a running turn keeps going. The app stays in the tray (dock on macOS) with a count of
   running turns and quits when the last one ends, unless the user quits from the tray, which stops them. Reopening
   the window subscribes from the last `seq`.
3. **Scheduled chats run on NeuralGTR's servers**, so they run even when the user's computer is off. There's no
   on-device option. They need an account, because the schedule lives on the server. The prompt and the replies are
   stored like synced data ([sync.md](sync.md)): encrypted with the account's key, never used for training, and
   deleted with the schedule. The schedule form says in one line that it runs on our servers, so the user knows where
   it goes. Making a schedule is the user's choice to run it there, so no promise in [direction.md](direction.md)
   changes. Each run counts against the account's usage limits and has a cap on runs per day, since server runs cost
   GPU time (AGENTS.md: a cost note and a cap for every paid service).
