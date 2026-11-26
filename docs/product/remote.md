# Remote control of Code

Status (2026-11-26): built behind `NEURALGTR_REMOTE_CODE=on`, on the hosted app and in the desktop build. Pairing by
QR code or link only for now; pairing through your account is still to come ([roadmap](../project/roadmap.md)).
Experimental, like the [agent protocol](agent-host.md#the-wire) it uses.

This page covers driving NeuralGTR Code on your computer from the web app in any browser: what each access level
allows, how a browser gets the full Code workspace, and what the computer checks before it does anything a remote
device asks. Pairing, the encrypted channel and the relay are the same as for phones ([phone.md](phone.md)).

## Contents

- [Using it](#using-it)
- [Access levels](#access-levels)
- [How the workspace connects](#how-the-workspace-connects)
- [What the computer checks](#what-the-computer-checks)
- [What stays on the computer](#what-stays-on-the-computer)
- [Turning it on](#turning-it-on)
- [Not yet](#not-yet)
- [Code](#code)

## Using it

1. In NeuralGTR Desktop, **Settings → Code → Phones and browsers**, type the relay address, choose **Full control**
   and press **Pair a device**.
2. Open the QR code or link on the other device. `/pair` joins, sees that this device has full access and the site
   offers remote Code, and moves to `/code`.
3. `/code` shows the whole Code workspace: projects, sessions, the transcript, approvals, the Inspector's changes,
   files and skills, the worktree menu, and new sessions and turns, all running on the computer with its models.

A device with **Answer and steer** or **Watch only** stays on the phone page. If the computer is offline, `/code` says
it's waiting for it and keeps trying; **Unpair** forgets the pairing in this browser.

## Access levels

Chosen per device when pairing and changeable later in the list (`ACCESS_LEVELS` in `web/src/lib/pairing/pairing.ts`):

| Level | Commands | Calls to the computer |
| --- | --- | --- |
| **Watch only** | none | none |
| **Answer and steer** | `session.steer`, `session.answer`, `session.stop` | none |
| **Full control** | every `session.*` command (start sessions and turns, approve, rewind, review, rename, delete) | the read-only list below |

No level imports sessions or touches automations. Pairings saved before access levels read as **Answer and steer**
when they could act, else **Watch only**. A packaged desktop app offers **Full control** only when it was built with
`NEURALGTR_REMOTE_CODE=on`; development runs always offer it.

## How the workspace connects

The Code components talk to the computer through one bridge (`codeCall` and `onCodeEvent` in
`web/src/lib/desktop/desktop-bridge.ts`). In the desktop app the bridge is the window's IPC; in a paired browser
it's the relay connection (`web/src/lib/pairing/remote-bridge.ts`):

- `agent:command` and `agent:snapshot` go to the [SDK client](agent-host.md#sdk)'s commands and view, and the
  session list follows the host's events (`attachRemoteHost` in `web/src/lib/agent/sessions.ts`).
- Every other `code:*` call becomes a protocol `call` message ([agent-host.md](agent-host.md#the-wire)).
- What only makes sense at the computer is hidden in a remote workspace: opening a folder, Show in Finder and Open,
  the terminal, network and sandbox switches, automations, and removing a project.

`web/src/components/code/remote-code.tsx` drives it with a state machine (`web/src/lib/pairing/remote-machine.ts`):
once the channel is live it checks access with one `code:info` call (15 s timeout). A refusal means the device
doesn't have full access, and the page links back to `/pair`.

## What the computer checks

A remote device is not trusted with anything it sends. Everything is checked on the computer, twice for calls:

- **Commands** go through `serveHost`'s allowlist for the device's level (`commandsFor`).
- **Context is rebuilt.** A full-control device's `session.send`, `session.approve-plan`, `session.rewind` and
  `session.create` pass through `guardCommand` (`web/src/lib/pairing/remote-guard.ts`) with facts from the desktop:
  the project is looked up by id, the sandbox flag comes from the computer's own setting for that project, the
  platform is the computer's, and extra instructions the device sent are dropped. A project that isn't on the computer
  is refused, and computer access is forced off on create and refused on `session.set`.
- **Calls** are checked in the agent host's process (`remoteCallAllowed` in `pairing.ts`) and again in the main
  process (`remoteCallAllowed` in `desktop/src/code/rules.ts`) before they reach a handler. Only these channels pass:
  `code:models`, `code:projects`, `code:info`, `code:instructions`, `code:custom`, `code:command`, `code:skill-get`,
  the worktree menu's calls (status, create, merge, remove), `code:diff-since`, `code:commit`, and `code:tool` with a read-only tool (`git_status`,
  `git_diff`, `glob`, `read_file`, `list_dir`, `skill`). Writes and commands still run only inside an agent turn, under
  the session's permission mode.
- `code:models` is answered by the host itself from the bundled server, so the list is the computer's models and its
  saved connections. Keys never leave the computer.

## What stays on the computer

Whatever the level: computer access (files and terminal outside the project), turning the sandbox off, and approving
a project's hooks or MCP files keep asking in the desktop's native dialog. The relay sees only sealed frames
([phone.md](phone.md#what-the-relay-sees)).

## Turning it on

| Where | Setting |
| --- | --- |
| Hosted app (Modal secret `neuralgtr-web`) | `NEURALGTR_REMOTE_CODE=on`, with `NEURALGTR_PHONE_RELAY=on`; `/api/remote` reports whether both are on |
| Desktop build | `NEURALGTR_REMOTE_CODE=on` when running `scripts/build-info.mjs` (offers **Full control**) |

## Not yet

- **Pairing through your account:** the desktop listed under **Code → Your computers** when signed in, and a new
  browser approved once in a native dialog on the desktop. Today every device pairs by QR code or link.
- Code sessions and automations don't sync between computers: each runs on the machine it belongs to
  ([sync.md](sync.md#what-syncs)).
- **Cloud coding:** a host in a hosted sandbox joining the relay as one more computer.

## Code

| Part | Where |
| --- | --- |
| Access levels, command and call lists | `web/src/lib/pairing/pairing.ts` |
| Guard for full-control commands | `web/src/lib/pairing/remote-guard.ts` |
| Browser bridge, connection state machine | `web/src/lib/pairing/remote-bridge.ts`, `remote-machine.ts`, `web/src/components/code/remote-code.tsx` |
| Is it offered here | `web/src/app/api/remote/route.ts` |
| Host side (serving by level, answering calls) | `web/src/lib/agent/node/phones.ts`, `host-process.ts` |
| Main-process check | `desktop/src/code/rules.ts`, `desktop/src/code/host.ts` (`callFromRemote`), `agent-host.ts` |
