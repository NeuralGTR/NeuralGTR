# Cloud coding

Status (2026-12-19): built behind `NEURALGTR_CLOUD_CODING` (off by default). The provider interface, a fake provider
for tests, a local development provider, the [Modal](#modal) provider, the tools-only worker, the broker with its caps
and the **New cloud computer** screen are in, and the Privacy Policy and Terms name Modal. What's left before anyone
uses it: an `ngtr` release with the worker, the Modal settings, and one manual test run ([What's left](#whats-left)).
Code sessions whose tools run on the cloud computer, chosen with **Local** / **Cloud** in the desktop app's message box,
are built behind a second setting, `NEURALGTR_CLOUD_SESSIONS` in the desktop app
([Sessions on the cloud computer](#sessions-on-the-cloud-computer)).

This page covers running NeuralGTR Code's tools in a disposable sandbox at a hosting provider instead of on your
computer: what you see, what runs where, how the repository and the credentials get there, what each party can see,
the caps and the cost, and how it's tested. The design was agreed in
[#51](https://github.com/NeuralGTR/NeuralGTR/issues/51) and split into #68 to #71.

## Contents

- [What it is for](#what-it-is-for)
- [What you see](#what-you-see)
- [Sessions on the cloud computer](#sessions-on-the-cloud-computer)
- [What runs where](#what-runs-where)
- [The invitation](#the-invitation)
- [The worker](#the-worker)
- [The broker](#the-broker)
- [Caps and cost](#caps-and-cost)
- [Providers](#providers)
- [Threat model](#threat-model)
- [Turning it on](#turning-it-on)
- [Tests](#tests)
- [What's left](#whats-left)
- [Code](#code)

## What it is for

The goal ([#51](https://github.com/NeuralGTR/NeuralGTR/issues/51)) is the same Code workspace with its tools in a
hosted sandbox, so work on a project doesn't need your computer's files or its power. Version 1 is the smallest
version that proves the parts: one public repository at one commit, copied into one sandbox that lives at most 30
minutes, where you run read-only tools and see their output, then **Stop and delete**. **This computer** stays the
default everywhere; the cloud computer is opt-in, per run.

Version 1 does not keep a task going with your computer closed: the agent loop and every model call stay on your side
(below), so a turn pauses while your side is away. A host that keeps going without you needs the loop off your
computer too, which is a later step ([What's left](#whats-left)).

## What you see

In a browser signed in to your account, **Code** shows **New cloud computer** when the server has it on (`cloudCoding` in
`/api/auth/session`): in the list of synced sessions, and beside **Open folder** while the browser works in your
computer's Code. It opens a dialog; closing the dialog keeps the run and its link.

1. **Before anything is copied** the screen shows: the provider by name, the public repository and the exact commit
   (a full 40-character commit id) it will copy, that the provider can see that copy, the 30-minute limit, and that
   **Stop and delete** ends it at any time. Only public repositories: the sandbox clones without any credentials.
2. **Start** reserves the run on the server and asks the provider for the sandbox. The screen says it's starting,
   then connected once the worker in the sandbox joined and showed it has that commit, with the time left.
3. **Run a check**: **git status** (the one command), **List files** and **Read a file** run in the sandbox and their
   output shows under them, cut at 64 KB.
4. **Stop and delete** stops the run, deletes the sandbox and waits for the provider to confirm the deletion. The
   screen says when it's confirmed, or that cleanup is still pending (the server keeps trying, and no new run starts
   for the account until it's confirmed).

Closing or reloading the page doesn't stop the sandbox: the page forgets its side of the encrypted link, so the run
can't be used again, and the screen offers **Stop and delete** for it when it opens again. The sandbox ends at its
30 minutes whatever happens.

## Sessions on the cloud computer

In the desktop app a Code session's message box has a **Local** / **Cloud** choice next to the permission mode, picked
before the first message. After it a label with an icon says where the session runs, and a click on it says why that
stays: start a new session to change it. Where cloud sessions can't be used yet, choosing **Cloud** says why:
off in this version of the app, not signed in, or not set up on the account's server. **Local**, the default, is the session on this computer as always.
**Cloud** runs the session's tools on a cloud computer:

1. **Before anything is copied** the same notice as **New cloud computer** shows: the provider, the project's
   `origin` remote as a public `https` address and the commit checked out now (both can be changed, and it warns when
   that commit isn't on a pushed branch, since the sandbox can only clone what's public), what the provider sees, the
   30-minute limit, that the changes stay in the sandbox and are deleted with it, and **Stop and delete**.
2. **Start** starts the run as above and marks the session as a cloud session, for good: its tools never run on this
   computer, even after the run ends. A banner over the message box says it runs in the cloud, the repository and
   commit, the link's state and how many minutes are left, with **Stop and delete** (and **Start again** once it has
   ended, before the first message).
3. **The agent loop and every model call stay on this computer**, as in every session. Its file, git and command tools
   go to the worker; everything that would touch this computer is left out of the session: the terminal, computer
   access, screen control, the browser, MCP servers, hooks, plugins, checkpoints, subagents and team sessions, worktrees,
   media. Web search, `ask_user`, the to-do list, plans and skills still work. The project's `AGENTS.md` is read from
   the cloud copy. The model is told it works on a disposable Linux copy, and that its changes are lost when the run
   ends unless the user copies them out (it shows `git_diff` when it's done).
4. **The session's permission mode still decides** which edits and commands are asked about, in the app, before the
   call is sent. On the worker, edits stay inside the checkout (symlinks included) and every command runs in the
   [command sandbox](code.md#the-sandbox-on-linux) with the network off; where the sandbox can't run, commands are refused, never
   run without it.

What changes for whom:

| Part | Does |
| --- | --- |
| The window | shows the choice and the notice, starts and stops the session's run (`code:cloud-start`, `code:cloud-stop`), lists the runs (`code:cloud-status`) and reads the project's remote and commit (`code:cloud-source`) |
| The main process | holds each session's link (`desktop/src/code/cloud.ts`, `lib/cloud/cloud-sessions.ts`): the pairing's private key, the run, its expiry timer; calls the broker through the account (`accountJson`) |
| The agent host | sends a cloud session's tool calls to the main process (`code:cloud-tool`), the one cloud call it may make |
| The broker, relay, worker | as above; the worker now has edits and sandboxed commands |

Only the window can start or stop a run: the agent host can't (a model or a page it reads can't spend money or start a
sandbox), and a paired phone or browser can't make a session a cloud session or reach any `code:cloud-*` call. A tool
call for a session with no live run is refused with a plain message, and nothing runs on this computer instead.

## What runs where

| Part | Where | Has |
| --- | --- | --- |
| The page (the user's side) | your browser, or the desktop app's main process for a [session](#sessions-on-the-cloud-computer) | the pairing's private key, the run's session id; for a session, the agent loop and model calls (in the desktop app's agent host) |
| Broker | our web server (`lib/server/cloud/broker.ts`) | the run's id, times, charge and cleanup status; the provider's credential |
| Relay | our web server (`/api/relay`, [phone.md](phone.md#the-relay)) | sealed frames only |
| Sandbox | the provider | the public checkout, the worker, its invitation |
| Worker | in the sandbox (`ngtr cloud-worker`) | the checkout, the invitation, the tool requests it's sent |

The worker is **tools-only**: it never calls a model and gets no model key, no account token, no transcript, no
device pairing keys, and no way to reach your other computers. The user's side keeps the loop and sends one
allowlisted tool request at a time over the encrypted relay; the worker answers with bounded output. That keeps your
provider keys and conversations off a third party's machine (owner, [#51](https://github.com/NeuralGTR/NeuralGTR/issues/51)).

## The invitation

The worker's only credential is a one-use invitation, made fresh for each run:

1. The page starts a pairing (`startPairing` in `lib/pairing/channel.ts`, the same hybrid X25519 + ML-KEM-768
   pairing phones use, [phone.md](phone.md#the-channel)): a random room and the page's public key. The private key
   never leaves the page.
2. The page sends the offer (room and public key), a random session id, the repository and the commit to the broker.
3. The broker adds the run's id, the relay's address and the expiry, and hands the invitation to the provider through
   its launch-secret channel (never the image, a command line or a log). The broker keeps none of it.
4. The worker joins the room as the device side of a pairing. The page accepts the **first** join that proves it holds
   the offer and ignores every later one, so a copied invitation is worthless once used. The worker then says
   `ready` with the run, the session and the commit it has checked out; the page drops the link if any of them isn't
   the one it started.

From then on every message is sealed with the pairing's key, with counters and both sides' nonces in each frame
(`createChannel`), so the relay and anyone in the room can't read, forge, replay or reorder them.

## The worker

`web/src/lib/cloud/worker.ts` is the worker's logic; `desktop/cli/cloud-worker.ts` is the program in the sandbox
(`ngtr cloud-worker --invite-file <file> --dir <checkout>`, part of the `ngtr` package), which reads the invitation,
deletes the file, and runs the tools with the desktop app's own implementations (`desktop/src/code/tools.ts`).

What it checks, failing closed:

| Rule | What happens otherwise |
| --- | --- |
| The invitation is well formed, for this relay, not expired | the worker exits without connecting |
| It's used once: one join, then the file is gone | a second join is ignored by the page |
| Network only to its room on the relay (`relayOnlyFetch`): no other path, host or room, no cookies or credentials | the request throws before it leaves; `/api/chat` and every model route are unreachable |
| A tool request names the run's session | refused with an error, nothing runs |
| The tool is on the allowlist (`WORKER_TOOLS` in `lib/cloud/worker-tools.ts`: reading, searching, git status, diff and log, edits, moves and deletes, commands and background commands) | refused with an error |
| Commands run only in the command sandbox, network off (bubblewrap, in the image) | refused when the sandbox can't run (`NO_COMMAND_SANDBOX`) |
| Request ids only go up | a repeated or older id is refused |
| Arguments are checked at the boundary per tool (`cleanArgs`: known fields only, relative paths, a depth of 1 to 5, text at most 1 MB) | refused with an error |
| Output at most 64 KB (`MAX_OUTPUT`) | cut before it's sent, and marked as cut |
| The invitation's expiry | the worker closes its link and exits, whatever the user's side does |

If the user's side goes away, the worker waits: it has no work of its own and nothing to call. The page's calls wait
while the worker is away too, up to two minutes a call, and the provider's own expiry still runs.

The worker's `read_file` reads text and PDFs but opens no pictures: the room carries text only, so the agent is told
that instead. [Secrets](code.md#secrets) typed for a session aren't available there either.

## The broker

`web/src/lib/server/cloud/broker.ts` starts, stops and deletes sandboxes through the provider interface, and is the
only part that pays for anything. It keeps one row per run (`cloud_runs`): the account, the provider, the state, when
it started, when it expires and ended, the reserved and charged amounts, and when the deletion was confirmed. Never the
repository, the commit, the checkout, transcripts or command output.

- **Start** (`POST /api/cloud/runs`) checks the caps, then reserves the full quoted maximum for 30 minutes in the same
  insert that claims the account's one run, before calling the provider's `create`. A failed or slow `create`
  (60 seconds) is followed by a `delete`, so a sandbox the provider made before failing is still removed.
- **Stop** (`DELETE /api/cloud/runs?id=`) deletes the sandbox and asks the provider whether it's gone; only then is
  the cleanup confirmed and the charge recorded (the provider's quote for the time it ran).
- **The sweep** runs on every list and start request and once a minute while runs are open: an expired run, a stop
  that didn't finish and a start the server crashed in the middle of are deleted and confirmed the same way. Delete
  is idempotent, keyed by the run's own id, so the sweep after a restart can run as often as it likes.

## Caps and cost

Enforced on the server, in the broker, not in the page:

| Cap | Default | Setting |
| --- | --- | --- |
| Runs per account at once | 1, and none while the last one's cleanup is unconfirmed (a unique index in the database) | none |
| Run length | 30 minutes, the provider's hard expiry | none |
| Runs per account per day | 3 | `NEURALGTR_CLOUD_RUNS_PER_DAY` |
| Spend per account per month | $0.25 (reserved plus charged) | `NEURALGTR_CLOUD_ACCOUNT_CAP_USD` |
| Spend for the whole server per month | $2 | `NEURALGTR_CLOUD_SERVER_CAP_USD` |
| Runs open across the server | 3 | `NEURALGTR_CLOUD_MAX_RUNS` |
| Everything at Modal per month (with the hosted models' GPUs) | $23 | `NEURALGTR_HOSTING_BUDGET_USD` ([hosting.md](../operations/hosting.md#the-hosting-budget)) |

**Cost.** The price is the provider's, set in the adapter from its pricing. With [Modal](#modal) a sandbox is
asks for a quarter of a core and 512 MiB and is limited to 1 core and 1 GiB (Modal refuses a limit without a
request, `RESOURCES` in `modal-provider.ts`), at most $0.1659 an hour (Modal's Sandbox prices, $0.1419 per core-hour and $0.024 per
GiB-hour, `modal billing rates`, 2026-12-19), so a 30-minute run reserves about 8.3 cents and is charged for the time
it ran; an idle worker uses far less than its limits. The defaults above cap an account at 3 full runs a month and the
server at $2. The relay's traffic is the web container's, under its own caps
([phone.md](phone.md#running-a-relay)).

## Providers

`lib/cloud/provider.ts` is what every provider implements:

| Call | What it must do |
| --- | --- |
| `create({ id, repo, commit, expiresAt, invite }, signal)` | one sandbox named by our run id, with the public checkout at that commit and the worker started with the invitation through a launch-secret channel; a hard expiry the provider enforces itself, so it ends even if the broker never calls again |
| `status(id)` | `running`, `starting` or `gone` |
| `delete(id)` | removes it; deleting one that's already gone is not an error |
| `quote(ms)` | the most the provider charges for a sandbox that long, in millionths of a dollar |

An adapter goes in only if it has a launch-secret channel, a hard server-side expiry that survives our crash, network
egress limited to the relay (or at least no route to the user's other computers), deletion it can confirm, and
documented prices. Its name, what it sees and its price go in the Privacy Policy, the Terms and this page before the
flag is turned on anywhere.

There are three providers in the repository:

- **Modal** (`lib/server/cloud/modal-provider.ts`), the one for production; [below](#modal).

- **The fake** (`lib/cloud/fake-provider.ts`) keeps sandboxes in memory, enforces the expiry with its own timer, and
  can be told to fail, hang or fail halfway at any call. Tests use it.
- **Local** (`lib/server/cloud/local-provider.ts`) is for development only and refused in production: it clones the
  repository into a temporary folder on the server's own machine and runs the worker there as a child process. It
  shows what a real adapter does, and lets the whole flow be driven on a laptop.

### Modal

Each run is a [Modal Sandbox](https://modal.com/docs/guide/sandbox) in the app `neuralgtr-cloud`, named by its run id,
so the broker can ask about it or delete it by that id alone.

| Need | How |
| --- | --- |
| Launch secret | the invitation is a Modal Secret made for the run; the start script writes it to a private file, drops it from its environment, then starts `ngtr cloud-worker` |
| Hard expiry | `timeoutMs` set to the run's expiry: Modal ends the sandbox itself, even if our server never calls again |
| Network | an outbound policy that allows only the repository's host (for the clone) and the relay's, and blocks the rest |
| Deletion it can confirm | `terminate`, then a lookup by name that finds no running sandbox |
| Prices | Modal's Sandbox rates, at the sandbox's hard limits (1 core, 1 GiB) |

The image is `node:24-slim` with git, bubblewrap (the command sandbox) and `@neuralgtr/ngtr` at `NEURALGTR_CLOUD_WORKER_VERSION`, a release that has
`ngtr cloud-worker` (the first is the release after 0.3.0). The repository and commit are passed to the start script
as arguments, never written into it.

## Threat model

| Who | Can | Can't |
| --- | --- | --- |
| The provider | see and change the public checkout, the worker and its invitation; see the tool requests the worker answers; send wrong output | read your other code, your model keys, account token or transcript (none of it is there); reach your computers |
| Someone who gets the invitation before the worker uses it (the provider, our server) | join instead of the worker and see the tool requests you send it | stay unnoticed: the real worker can't join, so the page never says it's connected to that commit's worker, or join twice |
| The relay | see rooms, frame sizes and times, addresses; drop or delay frames; kick a side off | read, forge, replay or reorder frames |
| Someone who knows the room | take a side's place on the relay (a denial of service) | read or send anything |
| A page of another site | nothing: the routes check the origin and the session | start or stop runs |
| A second tab or a direct request | nothing more than the page: the caps are in the database | start a second run, or a run over a cap |
| The model, or a page or file it reads (prompt injection) | the session's tools on the cloud computer, under its permission mode | start or stop a run, reach a tool on this computer, or move a session off the cloud |

The invitation passes through our server and the provider, so, as with [pairing through your
account](remote.md#pairing-through-your-account), they're trusted not to use it. The code is public, so the most such
a party learns is which files you look at and the edits and commands you send; a party that answers wrongly can mislead
the agent, but can't reach your computer, since nothing it sends runs there.

## Turning it on

Three settings on the web server, all needed:

| Setting | Value |
| --- | --- |
| `NEURALGTR_CLOUD_CODING` | `on` (off by default; nothing shows without it) |
| `NEURALGTR_CLOUD_PROVIDER` | the adapter's name: `modal`, or `local` only outside production |
| `NEURALGTR_PHONE_RELAY` | `on` (the relay the worker joins) |

Accounts must be on (`NEURALGTR_ACCOUNTS`). For `modal`, also `MODAL_TOKEN_ID` and `MODAL_TOKEN_SECRET` (a token from
Modal → Settings → API tokens) and `NEURALGTR_CLOUD_WORKER_VERSION` (an `ngtr` release with the worker); without them
it isn't offered. For the `local` provider, also `NEURALGTR_CLOUD_LOCAL_WORKER`: the full
path of a built `ngtr` (`cd desktop && npm run cli`, then `desktop/build/cli/ngtr.cjs`). The routes answer 404 while
the flag is off.

[Sessions](#sessions-on-the-cloud-computer) also need `NEURALGTR_CLOUD_SESSIONS=on` in the desktop app's own
environment (off by default; the main process reads it), and the app signed in to an account the server offers cloud
coding to.

## Tests

Offline, in CI, with the fake provider and the real relay code in memory:

- `lib/cloud/fake-provider.test.ts`: create, status, delete, expiry, delete twice, a create that fails halfway.
- `lib/cloud/worker.test.ts`: the whole link (page, relay, worker) and every refusal: a reused invitation, a wrong
  room, a wrong session id, a tool off the allowlist, a repeated request id, output over the cap, the network fence
  (no `/api/chat`, no model route, no other room or host), the page going away, and the worker's expiry.
- `lib/server/cloud/broker.test.ts` and the route's tests: a second start while a run is open or its cleanup is
  pending, every cap, a crashed client and a crashed broker still ending in a confirmed deletion, a sweep after a
  restart that runs twice, another account's run, the flag off.
- `lib/cloud/cloud-machine.test.ts`: the screen's lifecycle, stale results and every exit.
- `desktop/cli/cloud-worker.test.ts`: the worker program's tools on a real git checkout: reads, edits (and writes
  through a symlink refused), commands in the sandbox or refused without it.
- `lib/cloud/cloud-sessions.test.ts`: sessions' links end to end (main-process driver, relay, real worker): calls,
  one run per session, refusals with no run, after **Stop and delete**, for another session, for a tool the worker
  doesn't have, a broker refusal, a worker at the wrong commit; `session-machine.test.ts` and
  `cloud-choice-machine.test.ts` the two lifecycles.
- `lib/agent/host.test.ts`: a cloud session's tools all go to `code:cloud-tool` and nothing to this computer, the tools
  it's offered, `session.cloud` only before the first message and never cleared, never from a paired device.
- `desktop/src/code/host.test.ts` and `cloud-rules.test.ts`: every `code:cloud-*` call refused from another site, from
  the agent host (all but `code:cloud-tool`) and from a paired device; starting with the setting off or signed out; the
  remote and start arguments.

By hand, once a provider is chosen: one public commit, one command, then access lost and the deletion confirmed after
**Stop and delete** and after the expiry, with the actual charge recorded in #71.

## What's left

- **A release with the worker** (the first `ngtr` after 0.3.0), then the Modal settings above, and checking the hard
  expiry and the deletion for real on Modal.
- **The manual test run** (#71).
- **Sessions on the cloud computer, for real:** one run on Modal with an `ngtr` that has the new tools, checking that
  bubblewrap runs inside Modal's sandbox (if it can't, commands are refused and the worker needs another sandbox),
  then `NEURALGTR_CLOUD_SESSIONS` removed.
- **Later versions:** private repositories through a GitHub App, a way to bring the cloud copy's changes back (a patch
  or a pushed branch), and a loop that runs without your computer.

## Code

| Part | Where |
| --- | --- |
| Provider interface, fake provider | `web/src/lib/cloud/provider.ts`, `fake-provider.ts` |
| Invitation, messages, allowlist, caps | `web/src/lib/cloud/protocol.ts` |
| Worker logic, network fence | `web/src/lib/cloud/worker.ts` |
| The page's side of the link | `web/src/lib/cloud/link.ts` |
| The screen | `web/src/lib/cloud/cloud-machine.ts`, `web/src/components/code/cloud-computer.tsx` |
| Broker, routes, providers | `web/src/lib/server/cloud/broker.ts`, `providers.ts`, `modal-provider.ts`, `local-provider.ts`, `web/src/app/api/cloud/runs/route.ts` |
| The worker program | `desktop/cli/cloud-worker.ts` (`ngtr cloud-worker`) |
| The worker's tools and run length | `web/src/lib/cloud/worker-tools.ts` (kept apart so the agent host doesn't load the pairing code) |
| Sessions: links, lifecycles | `web/src/lib/cloud/cloud-sessions.ts`, `session-machine.ts`, `cloud-choice-machine.ts` |
| Sessions: the agent host | `web/src/lib/agent/host.ts` (`session.cloud`, `code:cloud-tool`), `tools.ts` (`CLOUD_SESSION_TOOLS`), `prompt.ts` |
| Sessions: the window | `web/src/components/code/cloud-session.tsx`, `web/src/hooks/use-cloud-sessions.ts` |
| Sessions: the main process | `desktop/src/code/cloud.ts`, `cloud-rules.ts`, `desktop/src/account.ts` (`accountJson`) |
