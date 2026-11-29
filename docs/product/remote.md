# Remote control of Code

Status (2026-11-26): built, wherever the relay runs (`NEURALGTR_PHONE_RELAY=on`). Pair through your account or with a
QR code or link. Experimental, like the [agent protocol](agent-host.md#the-wire) it uses.

This page covers driving NeuralGTR Code on your computer from the web app in any browser: what each access level
allows, how a browser gets the full Code workspace, and what the computer checks before it does anything a remote
device asks. Pairing, the encrypted channel and the relay are the same as for phones ([phone.md](phone.md)).

## Contents

- [Using it](#using-it)
- [Pairing through your account](#pairing-through-your-account)
- [Access levels](#access-levels)
- [How the workspace connects](#how-the-workspace-connects)
- [What the computer checks](#what-the-computer-checks)
- [What stays on the computer](#what-stays-on-the-computer)
- [Turning it on](#turning-it-on)
- [Not yet](#not-yet)
- [Code](#code)

## Using it

Through your account (both signed in to the same NeuralGTR account):

1. In NeuralGTR Desktop, **Settings → Code → Phones and browsers**, turn on **Connect through your account**.
2. In the browser, open **Code**, press **Code Remotely** and pick the computer under **Your computers**.
3. The computer asks in a native dialog, showing the browser's name and a six-digit code the browser shows too.
   Choose what it may do (**Full control**, **Answer and steer**, **Watch only**) or **Don't allow**.

With a QR code or link (no account needed):

1. In NeuralGTR Desktop, **Settings → Code → Phones and browsers**, type the relay address, choose **Full control**
   and press **Pair a device**.
2. Open the QR code or link on the other device. `/pair` joins, sees that this device has full access and the site
   offers remote Code, and moves to `/app/code`.
3. `/app/code` shows the whole Code workspace: projects, sessions, the transcript, approvals, the Inspector's changes,
   files and skills, the worktree menu, and new sessions and turns, all running on the computer with its models.

A browser that isn't paired sees the page about Code with a **Code Remotely** button beside the download; it shows
these steps instead of the page, and the browser remembers the choice (`neuralgtr.code.remote` in local storage), so
`/app/code` opens on them from then on (**About NeuralGTR Code** goes back to the page). They list **Your computers** when
the browser is signed in. A device with **Answer and steer** or
**Watch only** stays on the phone page. If the computer is offline, `/app/code` says
it's waiting for it and keeps trying; **Unpair** forgets the pairing in this browser.

## Access levels

Chosen per device when pairing and changeable later in the list (`ACCESS_LEVELS` in `web/src/lib/pairing/pairing.ts`):

| Level | Commands | Calls to the computer |
| --- | --- | --- |
| **Watch only** | none | none |
| **Answer and steer** | `session.steer`, `session.answer`, `session.stop` | none |
| **Full control** | every `session.*` command (start sessions and turns, approve, rewind, review, rename, delete) | the read-only list below |

No level imports sessions or touches automations. Pairings saved before access levels read as **Answer and steer**
when they could act, else **Watch only**.

## Pairing through your account

The account only carries the pairing offer a QR code would show; the pairing itself is the same
([phone.md](phone.md#the-channel)):

- **The standing offer.** With **Connect through your account** on (off by default) and the app signed in, the agent
  host keeps one offer open on the service's relay (`lobby` in `web/src/lib/agent/node/phones.ts`), and the main
  process lists it with `PUT /api/account/computers`: this computer's random id, its name and platform, the room and
  the public key, encrypted with the user's key on the service ([accounts.md](accounts.md#database)).
- **The browser.** **Your computers** (`web/src/components/code/your-computers.tsx`) lists them; **Connect** opens
  `/pair` with the offer, which joins as a scanned code does and shows the six-digit code while it waits.
- **The approval.** A join that proves it holds the offer's key opens a native dialog on the computer
  (`approveBrowser` in `desktop/src/code/agent-host.ts`); the page can't answer it. Until the person chooses, the
  browser gets nothing. Allowed or not, the offer is used up and a new one is listed, so a copied offer is worthless.
  One question at a time; with 10 devices paired, joins are turned down without asking.
- **Signing out** the app ends the session the row belongs to, which removes it; turning the setting off removes it
  too.
- **What you trust:** a QR code hands the computer's key straight to the browser. Through the account the key comes
  from the service, so a malicious or compromised service could swap it. The six-digit code (from both public keys)
  catches mix-ups between requests, but it isn't a proof against such a service; pair with a QR code if that matters
  to you ([decisions.md](../project/decisions.md)).
- **Cost:** the open offer keeps one relay stream on the service while the app runs, like a paired phone
  ([phone.md](phone.md#running-a-relay)).

## How the workspace connects

The Code components talk to the computer through one bridge (`codeCall` and `onCodeEvent` in
`web/src/lib/desktop/desktop-bridge.ts`). In the desktop app the bridge is the window's IPC; in a paired browser
it's the relay connection (`web/src/lib/pairing/remote-bridge.ts`):

- `agent:command` and `agent:snapshot` go to the [SDK client](agent-host.md#sdk)'s commands and view, and the
  session list follows the host's events (`attachRemoteHost` in `web/src/lib/agent/sessions.ts`).
- Every other `code:*` call becomes a protocol `call` message ([agent-host.md](agent-host.md#the-wire)).
- What only makes sense at the computer is hidden in a remote workspace: opening a folder, Show in Finder and Open,
  the terminal, the agent's browser, network and sandbox switches, automations, and removing a project.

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

A server offers remote Code wherever it runs the relay: `NEURALGTR_PHONE_RELAY=on` (on Modal, the secret
`neuralgtr-web`; `/api/remote` reports it). Pairing through the account also needs accounts on
(`NEURALGTR_ACCOUNTS`, [accounts.md](accounts.md)). Every desktop build offers **Full control**.

## Not yet

- A browser that was turned down isn't told: it keeps waiting until you go back and pick the computer again.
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
| Your computers (list, offers, approval) | `web/src/components/code/your-computers.tsx`, `web/src/app/api/account/computers/route.ts`, `web/src/lib/server/accounts/computers.ts`, `desktop/src/code/agent-host.ts` |
| Host side (serving by level, answering calls) | `web/src/lib/agent/node/phones.ts`, `host-process.ts` |
| Main-process check | `desktop/src/code/rules.ts`, `desktop/src/code/host.ts` (`callFromRemote`), `agent-host.ts` |
