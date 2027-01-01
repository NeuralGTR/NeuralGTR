# Agent host

Status (2026-11-26): steps 1–6 built: Code runs in a background process,
keeps running with the window closed, and has a terminal version (`ngtr`). A paired phone follows and steers it through an
encrypted relay ([phone.md](phone.md)).

This page covers moving NeuralGTR Code's agent loop out of the page and into a long-lived **agent host**,
plus the protocol that every client uses to drive it. Before the host, a turn ran in the window
(`web/src/lib/agent/sessions.ts` called `runAgent` in `loop.ts`), so closing or reloading the window stopped it.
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
- [The wire](#the-wire)
- [SDK](#sdk)
- [Approvals with no window open](#approvals-with-no-window-open)
- [Sessions on disk](#sessions-on-disk)
- [Session logs](#session-logs)
- [Tests](#tests)
- [Steps](#steps)
- [Decisions](#decisions)

## Where it runs

The host runs on the user's machine, in a **utility process of the desktop app**. It is not our web server.

- **The tools are already there.** The tools, the command sandbox (`seatbeltProfile` on macOS, `bwrapArgs` on Linux, `windowsSandboxArgs` on Windows), checkpoints, MCP clients, hooks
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
- the app's host over stdio for the desktop app's window ([desktop-core.md](desktop-core.md#the-app-host)),
- stdio for `ngtr`,
- an end-to-end encrypted channel through a relay for a paired phone ([phone.md](phone.md)).

Every client is a view: two windows, or a window and a phone, can watch one session at the same time.

The types are in `web/src/lib/agent/protocol.ts` and the host in `web/src/lib/agent/host.ts`. Everything outside
the host (the desktop app's tools, the model, settings, rules, storage) comes in through one `HostEnv`, so the same
host runs in the desktop app's utility process, in `ngtr`, and in tests.

**Client → host (commands):**

| Command | Fields | Answer |
| --- | --- | --- |
| `session.create` | the new session (id, project id, mode, computer access) | none |
| `session.delete` | session id | none |
| `session.set` | session id, any of title, model, model variant, [agent](code.md#custom-agents) (`""` for the default), mode, computer access | none |
| `session.send` | session id, text, run context (project, model, window size, sandbox), attachments, command; the model may name a [variant](code.md#model-variants) (`id#deep`) for this turn; `run` (a [custom command](code.md#custom-commands)'s `agent`, `model`, `subagent`) | when the turn ends |
| `session.steer` | session id, text (added before the next step, as today; after a `session.stop` that is still ending the turn, it is the next message) | false when nothing is running |
| `session.stop` | session id | none |
| `session.stop-subagent` | session id, the subagent's `task` item id: ends it and what it started, the turn goes on ([The subagent tree](code.md#the-subagent-tree)) | false when it isn't running any more |
| `session.mcp-app-call` | session id, the tool item's id, the tool and its arguments: a call an [MCP app](code.md#mcp-apps) makes, after the session's rules and the user's OK | the server's result |
| `session.answer` | session id, `ask` (the question it is for, from the run's `pending`), decision (`once`, `always`, `deny`; anything else is a no). An answer for another question than the one that waits is dropped. Without `ask`, as older clients send it, it goes to whatever waits. For a call inside a script `pending` names the script; the call that is asked about is the waiting one in its `sub` (`waitingCall` in `web/src/lib/agent/question.ts`, which every client of ours uses) | none |
| `session.approve-plan` | session id, run context | when the turn ends |
| `session.rewind` | session id, checkpoint item id, project | the rewound message's text |
| `session.redo` | session id, project | true, or false when the conversation came back but the files couldn't |
| `session.compact` | session id, run context: fold the work so far into a [checkpoint](code.md#compaction) now | false when there was nothing to fold |
| `sessions.import` | sessions saved elsewhere (the page's IndexedDB) | how many were added |
| `automation.save` | an automation (name, prompt, [command](code.md#automations-that-run-a-command) (approved in a native dialog first), run context, mode, schedule, on or off; id to change one) | the saved automation |
| `automation.delete` | automation id | none |
| `automation.run` | automation id: run it now | the run's session id, or null when it couldn't start |
| `browser.status` | none | the [browser extension](browser-extension.md#connecting-the-desktop-app-and-ngtr)'s link: port, pairing code if one is open, browsers connected and paired, and `account` when the app is signed in (an extension on the same account pairs by itself) |
| `browser.pair` / `browser.pair-cancel` | none | starts a pairing (the status, with its code) / ends it |
| `browser.call` | a `user_browser_*` tool and its arguments, run as **NeuralGTR chat** (the desktop app's chats) | `{ ok, output, image? }`; any other tool is refused |

**Host → client (events),** each with a `seq` that grows by one:

| Event | What it carries |
| --- | --- |
| `sessions.loaded` | the saved sessions, once |
| `session.put` | a whole session (a new one) |
| `session.changed` | changed fields (null for one that was cleared), and the items from the first changed index on (a delta, not the whole list) |
| `session.deleted` | session id |
| `run.changed` | the running turn as clients see it (the call waiting for an answer, queued messages), or null when it ended |
| `automations.changed` | the whole list of automations, after any change |

A client never changes a session itself: it folds events into its view with `applyEvent`, which ignores an event it
already has. So a client that reconnects sends the last `seq` it has and gets what it missed, so a phone that drops off Wi-Fi catches
up without a reload. Additions only within `v1`; a breaking change is `v2` next to it, the same rule as the HTTP API.

## The wire

Over stdio and sockets the protocol travels as JSON messages (`web/src/lib/agent/wire.ts`): one per line on stdio,
one per frame on a WebSocket. The desktop app's window speaks it with its host over stdio.

| Message | Direction | What it is |
| --- | --- | --- |
| `{t: "hello", protocol}` | host → client | first message on a connection |
| `{t: "subscribe", id, since}` | client → host | start getting events; `since` is the last `seq` the client has (0 for none) |
| `{t: "command", id, cmd}` | client → host | one command from the table above |
| `{t: "reply", id, ok, value \| error}` | host → client | the answer to a subscribe or a command |
| `{t: "event", ev}` | host → client | an event, only after the client subscribed |
| `{t: "call", id, channel, arg}` | client → host | experimental: one of the desktop's `code:*` calls, for a [remote workspace](remote.md); answered with a `reply` |

The answer to `subscribe` is `{events}`, the ones after `since` when the host still keeps them (the last 2000), or
else `{snapshot}`, the whole view. `serveHost(host, send, opts)` serves one connection. Its options: `allow` limits the commands a client may send, so
a paired phone can get fewer than the window; `guard` checks or rewrites each command first (a remote device's context
is rebuilt from the computer's facts, [remote.md](remote.md#what-the-computer-checks)); `call` answers `call` messages,
and a connection without it refuses them. A message that isn't one gets
`Not a protocol message.`, and one over 32 MB is dropped.

## SDK

`web/src/lib/agent/sdk.ts` is a small typed client, experimental like the protocol. It works over any transport that
carries JSON both ways:

```ts
const client = createClient(transport); // { send, onMessage, onClose? }
await client.connect(); // subscribes from the last seq it has
client.onChange((view) => render(view.sessions));
await client.command({ type: "session.send", id, text: "Fix the failing test", ctx });
```

`client.call(channel, arg)` sends a `call` message (experimental). `connect(t)` again after a dropped connection catches up from the client's last `seq`. Events that arrive while it
catches up are applied on top. A host that speaks another protocol version rejects the waiting calls with
`ProtocolError`. `ngtr host` is the host end on stdio ([ngtr](code.md#ngtr)).

### For your own programs

`sdk/` packs it for programs outside this repository, with the connection to
[`ngtr serve`](remote.md#a-server-ngtr-serve) and a few shortcuts. Its types are the protocol's own, gathered from
`web/src/lib` when it is built, so there is no second copy to keep in step. It isn't on npm yet; `sdk/README.md` says how
to build it.

```ts
const ngtr = await connect({ address: "http://127.0.0.1:4790", key: process.env.NGTR_SERVE_KEY! });
const [project] = await ngtr.projects();
const session = await ngtr.start({ project, model: (await ngtr.models())[0] });
const turn = await session.send("Fix the failing test", { onQuestion: (q) => "deny" });
console.log(turn.text, turn.items, turn.error);
ngtr.close();
```

| Part | What it does |
| --- | --- |
| `connect({ address, key, onState, timeoutMs })` | Connects with the key of `ngtr serve key`; rejects when the server refuses it or doesn't answer in time |
| `projects()`, `models()`, `sessions()` | What is there |
| `start({ project, model, title, mode })`, `open(id)` | A new session (mode `ask` unless you say otherwise), or a kept one |
| `session.send(text, { attachments, onQuestion, onChange, signal })` | One turn: resolves with its text, items and error. A dropped connection is waited out; the turn goes on in the server. |
| `session.steer(text)`, `stop()`, `delete()` | The same as in the app |
| `client` | The protocol itself, for everything else |

`onQuestion` gets the call that waits, inside a script that one and not the script, and answers `once`, `always` or `deny`. Without it a question waits until a connected client answers; if it
throws, or gives anything else, the answer is `deny`. The key gives full access to the served folders: keep it out of code and web pages.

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
previous version, and only files named by a session id are read. One damaged file never keeps the others from
loading: a session or automation is read without the fields that are wrong and that nothing depends on, such as a cost or a title (`web/src/lib/agent/shapes.ts`). One whose
words, steps or place can't be read, or whose limits can't (its sandbox, whether it stays on this computer, whether every command is asked about), isn't loaded and stays in its file. The log names each, with the names of the
fields and never what is in them, and the app says once for each in a dialog that it couldn't be read, and where it is; `ngtr` only writes it to its log. A session is saved 600 ms after its last change, and
within three seconds while it keeps changing, as during a reply. A running turn's **claim** and the user's message are written
at once, so the desktop app can continue a turn a crash cut off ([After a crash](code.md#after-a-crash)); of the reply, its
last three seconds at most are lost. Saves of one session go one at a time, so an older one never lands last. Quitting waits for the saves still held back, two seconds at most.
A save that fails, as on a full disk, is tried again every five seconds, and the app says so in a dialog, once until it works again
(`desktop/src/unsaved.ts`; the chats do the same). Nothing is written to the project's `.neuralgtr/`,
because a repo must not be able to grant itself anything. The window's IndexedDB sessions (from before the host) are
copied over once (`sessions.import`). Automations are kept the same way in `code-automations.json`. Big tool outputs (`keepWhole`, for `read_output`) stay in the host's memory for now, so they last until the
app quits rather than 7 days.

## Session logs

Status: behind `NEURALGTR_SESSION_LOG=1` (set it where the desktop app or `ngtr` starts) until it is the default.

With the flag on, a session is an **append-only log** instead of a file rewritten on every save: `<id>.log`, one JSON
event per line (`web/src/lib/agent/node/session-log.ts`). The first line is a snapshot of the whole session; each save
then appends only what changed:

| Event | Written when |
| --- | --- |
| `snapshot` | The log starts (a new session, one moved over from `<id>.json`, or a log that has grown too long) |
| `item` | An item is new or changed (a reply's text as it grows, a tool call's result), with the id of the item before it |
| `drop` | Items are removed (a rewind, a cut-off reply joined into the one before it) |
| `meta` | The session's other fields change (title, mode, todos, goal, ...); `null` removes one |

- **Replay:** loading a session plays its lines in order. A crash mid-append leaves at most a half-written last line,
  which is skipped, and the next save starts the log over with a snapshot instead of appending to it.
- **Follow:** `ngtr log --follow` reads only the bytes each save appends ([ngtr](code.md#ngtr)).
- **Size:** a log that grows past 256 KB and four times its session's size starts over with a new snapshot, replaced
  in one rename, so a long session's file stays near its real size.
- **Moving over:** a session still in `<id>.json` is read as before and moves to the log on its next save; the JSON file
  is then removed. Logs are always read, so with the flag turned off again each session moves back to `<id>.json` on
  its next save.

## Tests

Code's tests run at three depths, all in `npm test` (no network, no keys):

| Depth | Files | What is real |
| --- | --- | --- |
| Loop and tools | `web/src/lib/agent/agent.test.ts`, `host.test.ts` | the loop and the host, with a scripted model that hands over finished replies |
| Tool rules | `web/src/lib/agent/tool-rules.test.ts` | the permission rules as one table: every tool in every mode, what is asked, what plan mode offers, what an allow rule may skip |
| Provider replay | `web/src/lib/agent/provider-replay.test.ts` | everything from a provider's bytes to the loop |
| Host flows | `web/src/lib/agent/host-flow.test.ts` | a client on the wire, the host, the loop and a provider's bytes |

- **Provider replay.** `web/src/test/provider-replay.ts` stubs `fetch` on both sides of the app: the page's request to
  `/api/chat` goes to the real provider adapter (`providerChat`: the OpenAI-compatible one, or Anthropic's SDK), and
  the adapter's request to the provider gets the next body from a fixture folder in `web/src/test/fixtures/providers/`
  (one file per answer; `.cut` and `.hang` streams, and error statuses). Bodies are sent a few bytes at a time, so every
  parser meets events split mid-way. Only the `/api/chat` route's own checks (accounts, rate limits, picking the
  connection) are left out. The tests cover tool calls in pieces, Anthropic `tool_use` and thinking, OpenRouter
  reasoning, parallel calls from llama-server, usage and cache counts, a reply cut mid-text (continued) or mid-call
  (sent again), a stop mid-stream and a rejected key (said at once, never retried).
- **Host flows.** A client speaks `agent-protocol/v1` as JSON text to the real host, which runs replayed provider
  turns against a fake desktop app that records the tool calls it runs and the sessions it saves: an approval answered
  or declined from the client, an error turn followed by a working one, and a late client catching up to the same view.
- **The Rust client.** `web/src/lib/agent/app-fixtures.test.ts` records real host conversations and the TypeScript client's
  views into `app/fixtures/`; the native app's tests replay them ([desktop-core.md](desktop-core.md#tests)).
- **The native app's host** speaks the protocol too, with questions to the app beside it
  ([desktop-core.md](desktop-core.md#the-app-host)).
- **Other ways in.** `desktop/cli/acp.test.ts`, `serve.test.ts`, `elsewhere-host.test.ts` and `sdk/src/index.test.ts` run
  the real host behind each one; `desktop/src/code/elsewhere.test.ts` runs the real connection over a stand-in `ssh`.
- **Recording.** The fixtures were written by hand to each provider's documented stream format.
  `web/scripts/record-provider.mts` records a real answer with your own key and prompts written for the purpose; it
  saves only the answer body (the fixtures' README has the steps).

## Steps

Each step lands on its own. Steps 2–4 were behind Settings → Code → **Run Code in the background** until step 4 was
done; then the setting was deleted, and Code always runs in the host in the desktop app (in a browser, the page has no
Code).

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
4. **Turns that survive the window** (done, 2026-11-26). The host starts with the app, not with Code. Closing the
   last window keeps running turns and automations going, with the app in the tray ([how](desktop-core.md#menus-and-the-tray)), and a
   turn that waits for an answer with no window shows a notification. A reopened window takes a snapshot.
5. **`ngtr`** (done, 2026-11-26): a Node CLI that runs the host in its own process with the desktop app's tool code
   (`desktop/src/code/local-calls.ts`, sharing `run-tool.ts` with the main process), and speaks the protocol over
   stdio with `ngtr host` ([desktop.md](code.md#ngtr)).
6. **Automations** (done, 2026-11-26, [desktop.md](code.md#automations)), **the wire and the SDK** (done,
   [The wire](#the-wire), [SDK](#sdk)). **The paired phone** (done, 2026-11-26, [phone.md](phone.md)): a
   relay on a NeuralGTR server passes end-to-end encrypted frames between the host and a phone page, which gets
   only the phone's commands.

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
