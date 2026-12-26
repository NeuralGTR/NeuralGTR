# Remote control of Code

Status (2026-11-26): built, wherever the relay runs (`NEURALGTR_PHONE_RELAY=on`). Pair through your account or with a
QR code or link. Experimental, like the [agent protocol](agent-host.md#the-wire) it uses.

This page covers driving NeuralGTR Code on your computer from the web app in any browser: what each access level
allows, how a browser gets the full Code workspace, and what the computer checks before it does anything a remote
device asks. Pairing, the encrypted channel and the relay are the same as for phones ([phone.md](phone.md)). For chats with the
computer's local models instead, see [Local Anywhere](local-anywhere.md).

## Contents

- [Using it](#using-it)
- [From your synced sessions](#from-your-synced-sessions)
- [From ngtr](#from-ngtr)
- [A server: ngtr serve](#a-server-ngtr-serve)
- [Projects over SSH and in WSL](#projects-over-ssh-and-in-wsl)
- [Access levels](#access-levels)
- [Pairing through your account](#pairing-through-your-account)
- [Asking once](#asking-once)
- [How the workspace connects](#how-the-workspace-connects)
- [What the computer checks](#what-the-computer-checks)
- [What stays on the computer](#what-stays-on-the-computer)
- [Turning it on](#turning-it-on)
- [Not yet](#not-yet)
- [Code](#code)

## Using it

Through your account (both signed in to the same NeuralGTR account): open **Code** in the browser. It lists your
synced sessions; pick one and press **Continue on …** ([From your synced sessions](#from-your-synced-sessions)). The
computer asks in a native dialog, showing the browser's name and a six-digit code the browser shows too. Choose what
it may do (**Full control**, **Answer and steer**, **Watch only**) or **Don't allow**.

With a QR code or link (no account needed):

1. In NeuralGTR Desktop, **Settings → Code → Phones and browsers**, type the relay address, choose **Full control**
   and press **Pair a device**.
2. Open the QR code or link on the other device. `/pair` joins, sees that this device has full access and the site
   offers remote Code, and moves to `/app/code`.
3. `/app/code` shows the whole Code workspace: projects, sessions, the transcript, approvals, the Inspector's changes,
   files and skills, the worktree menu, and new sessions and turns, all running on the computer with its models.

A signed-out browser that isn't paired sees the page about Code with a **Code Remotely** button beside the download; it
shows these steps instead of the page, and the browser remembers the choice (`neuralgtr.code.remote` in local storage),
so `/app/code` opens on them from then on (**About NeuralGTR Code** goes back to the page). A signed-in browser sees its
synced sessions instead, with **Pair with a link instead** when it has none. A device with **Answer and steer** or
**Watch only** stays on the phone page. If a paired computer is offline, a signed-out browser's `/app/code` says it's
waiting for it and keeps trying (a signed-in one shows the synced sessions meanwhile); **Unpair** forgets the pairing in
this browser.

## From your synced sessions

A browser signed in to the account opens `/app/code` on the account's Code sessions
([sync.md](sync.md#code-sessions); `web/src/components/code/synced-code.tsx`): grouped by computer, each with a dot
that says whether it's on, and the chosen session's messages, read-only. Where the message box would be, it says what
sending from here needs (`computerReach` in `web/src/lib/pairing/computers.ts`):

| The session's computer | What it shows |
| --- | --- |
| On and listed in the account | **Continue on …**: opens `/pair` with the computer's offer, the computer asks once, and `/app/code` opens the whole workspace on that session |
| On, and this browser is already paired with it | it's connecting, and the workspace opens on the session shown once the computer answers; nothing is asked again |
| Listed, not heard from in 5 minutes | it's off, since when, and to open NeuralGTR on it |
| Not listed | to turn on **Connect through your account** on it |
| This site runs no relay | that messages can't be sent from the browser here |

A listed computer says it's still on every 2 minutes (`LISTED_BEAT_MS` in `web/src/lib/pairing/computers.ts`), and the
list reports `online` for one heard from in the last 5 minutes (`ONLINE_MS` in `web/src/lib/server/accounts/computers.ts`).
The session to open is kept in session storage (`neuralgtr.code.open`) across the trip to `/pair`. A browser pairs with
one computer at a time: continuing a session on another computer pairs with that one instead.

## From ngtr

[`ngtr`](code.md#ngtr), NeuralGTR Code in a terminal, pairs phones and browsers too, through the relay on the server it
uses (`desktop/cli/phones.ts`, the same links as the desktop app: `web/src/lib/agent/node/phones.ts`).

- **`/phone`** shows a QR code in the terminal and the link under it, for **Answer and steer**; `/phone watch` and
  `/phone full` pair with that access. Scan it with the phone, or open the link in a browser: a phone gets the phone
  page, and a browser with full access gets the Code workspace for `ngtr`'s folder. The link works once, for 10
  minutes; the interface says when a device paired.
- **`/phone list`** shows the paired devices, **`/phone remove <name>`** unpairs one.
- **While `ngtr` runs.** Paired devices reach `ngtr` only while it runs; the next run connects them again. Its
  sessions also show, read-only, in the account's Code page when `ngtr` is signed in ([sync.md](sync.md#code-sessions)).
- **One folder.** A device with full access sees `ngtr`'s folder as the computer's one project and gets the same
  remote calls and checks as with the desktop app ([What the computer checks](#what-the-computer-checks)).
- **Kept in `phones.json`** in `ngtr`'s folder, readable only by you (`ngtr` has no keychain; its account session is
  kept the same way). Phones that turned notifications on hear when a session needs an answer or a long turn ends.
- **Through the account.** Signed in (`ngtr login`), with its sessions copied to the account and the full-screen
  interface running, `ngtr` lists itself in the account like the desktop app ([Pairing through your
  account](#pairing-through-your-account)): its computer id (`computer-id.txt` in its folder, the same one its synced
  sessions carry), the computer's name and an offer on the server's relay. A browser of the account then shows
  **Continue on …** on its synced sessions. A browser that joins is asked about in the terminal, with its name and the
  six-digit code its page shows: **Full control**, **Answer and steer**, **Watch only** or **Don't allow** (the
  selection starts on **Don't allow**; Esc is a no). There is no "don't ask again": every new browser is asked. The
  browser's name is shown without control or invisible formatting characters. `ngtr` asks for no local models, and
  takes itself off the list as it ends; `"connectThroughAccount": false` in `ngtr.json` keeps it off
  ([Themes and keybinds](code.md#themes-and-keybinds)). The plain interface (`--plain`, a pipe) isn't listed: there is no question box
  to ask in.
- **Not here yet:** `--standalone` (there is no server to relay through).

## A server: ngtr serve

`ngtr serve` runs the [agent host](agent-host.md) on a computer or server without a window, with the web app's Code
view as its interface. No relay and no account are involved: the browser talks to `ngtr` itself.

```bash
ngtr serve                               # this folder, on http://127.0.0.1:4790
ngtr serve ~/site ~/api --port 5000      # several folders
ngtr serve code                          # a new one-time code, from another terminal
ngtr serve browsers                      # who is let in; ngtr serve remove '<name>' puts one out
ngtr serve key                           # the key for programs (the SDK)
```

1. The terminal shows the address, a one-time code and a link that carries it, the folders, and the browsers let in
   with who is connected now. Press Enter for a new code.
2. Open the address. The page asks for the code (the link fills it in), and then shows the Code workspace. Only Code is
   there, so the sidebar has no chats: **On <computer>** at its foot says which computer it is and opens the page to
   disconnect.
3. The browser stays let in until it is removed, leaves with **Disconnect this browser**, or doesn't come back for 30 days.

| Option | What it does |
| --- | --- |
| `--port <n>` | Another port (default 4790) |
| `--host <ip> --allow-network` | Listens on another address than this computer's own. Both are needed, and the terminal warns that the connection isn't encrypted. |
| `--public-url <https url>` | The address of a reverse proxy with HTTPS in front of it: the one name besides its own addresses it answers to |
| `--new-key` | A new key; every browser pairs again |

To reach it from elsewhere, prefer a tunnel (`ssh -L 4790:127.0.0.1:4790 server`) or a proxy with HTTPS over
`--allow-network`.

**What it checks.**

- **Every request** must name one of its own addresses in `Host`, and in `Origin` when there is one. Another website's
  page, or a name pointed at this computer (DNS rebinding), is refused before anything else is looked at.
- **The code** works once, for 5 minutes, and is gone after 5 wrong tries. The answer never says which it was.
- **The key and tokens.** A browser trades the code for a token of its own and never sees the key. The server keeps only
  the token's hash, in `serve.json` in `ngtr`'s folder, readable by you alone. Secrets travel in a header or the
  WebSocket's subprotocol, never in an address or a cookie. An unreadable file lets nobody in. A browser removed from
  another terminal is cut off within 30 seconds.
- **What a client may do** is what a paired device with **Full control** may ([What the computer
  checks](#what-the-computer-checks)), in the served folders only.
- **Approvals the desktop app keeps native** are asked in the server's terminal (a project's plugins and MCP files) or
  refused (computer access, turning the sandbox off, a project without a terminal to ask in). The page can't answer them.
- **The page itself** comes from the NeuralGTR server `ngtr` uses (`--server`), fetched without your cookies or tokens.
  That server sees a request for the page's files, and nothing of your work.

Not here: worktrees, automations, and sessions kept to the computer.

## Projects over SSH and in WSL

Work on a project that is on another computer, or in a WSL distribution on a Windows PC. The agent, its tools and its
sessions run there, next to the files; this computer shows them.

In the desktop app: **Code → Open on another computer**. Pick a computer (recent ones, the names in your SSH config, your
WSL distributions) or type `user@host`, agree to what is installed, and choose a folder. The sidebar then shows the
computer's name with its connection, **Open a folder there** and **Back to this computer**.

### From a terminal

```bash
ngtr ssh devbox ~/site                   # ngtr there, in this terminal
ngtr wsl Ubuntu ~/site                   # in a WSL distribution (without a name, the default one)
ngtr ssh devbox -- models add mistral    # another of ngtr's commands there
```

### What happens

- **Your own `ssh`.** NeuralGTR runs the system's `ssh`, so your config, agent, keys and known hosts apply. It never turns
  off a host key check and never asks for or keeps a password. In the app, `ssh` fails where it would have asked: a new
  host, a changed key or a password shows as a message with the command to run once in a terminal.
- **What is installed.** One file, `ngtr` in this version (about 4 MB sent), in `~/.neuralgtr/remote/<version>-<hash>/`,
  and a small `~/.neuralgtr/remote/ngtr` that starts it. You are asked first, with the full path; the app asks in a
  native dialog. The file's SHA-256 is checked on arrival and before each start. The other computer needs macOS or Linux
  and Node.js 22 or newer, which NeuralGTR doesn't install. To remove it all, delete `~/.neuralgtr/remote`.
- **Versions always match:** another version of the app is another folder there.
- **Dropped connections.** The agent runs on in the background there, so a turn isn't lost. The app reconnects by itself,
  waiting longer each time, and catches up; `ngtr ssh` offers to connect again and goes on with the session. The
  background agent ends after 15 minutes with nobody connected and nothing running.
- **Models** are the other computer's: its own `ngtr login` or `ngtr models add`. Your keys and account on this computer
  are never sent there.
- **Opening a folder** is confirmed in a native dialog that names it and the computer. The page can't open one through
  the protocol. Your home folder itself and system folders are refused.
- **Refused there:** computer access, and a project's plugins and MCP files, until you approve those by running
  `ngtr ssh` in that folder once.

**If the other computer is hostile,** it can lie about its own files and sessions, but it gets nothing of this one: no key,
no forwarding (`ClearAllForwardings`), and no call into this computer. What it sends is shown as data.

The far side of `ngtr serve`'s protocol listens on a Unix socket in a folder only your user can open, never on a port.

## Access levels

Chosen per device when pairing and changeable later in the list (`ACCESS_LEVELS` in `web/src/lib/pairing/pairing.ts`):

| Level | Commands | Calls to the computer |
| --- | --- | --- |
| **Watch only** | none | none |
| **Answer and steer** | `session.steer`, `session.answer`, `session.stop` | none |
| **Full control** | every `session.*` command (start sessions and turns, approve, compact, rewind, review, rename, delete) | the read-only list below |

No level imports sessions or touches automations, and a [secret](code.md#secrets) a session asks for is typed at the
computer: a device can only decline it. Pairings saved before access levels read as **Answer and steer**
when they could act, else **Watch only**.

## Pairing through your account

The account only carries the pairing offer a QR code would show; the pairing itself is the same
([phone.md](phone.md#the-channel)):

- **The standing offer.** With **Connect through your account** on (on unless turned off; the computer still asks
  before any browser gets in) and the app signed in, the agent
  host keeps one offer open on the service's relay (`lobby` in `web/src/lib/agent/node/phones.ts`), and the main
  process lists it with `PUT /api/account/computers`: this computer's random id, its name and platform, the room and
  the public key, encrypted with the user's key on the service ([accounts.md](accounts.md#database)).
- **The browser.** **Your computers** (`web/src/components/code/your-computers.tsx`) lists them; **Connect** opens
  `/pair` with the offer, which joins as a scanned code does and shows the six-digit code while it waits.
- **Asked once per browser.** The link carries the computer's id (`computer=`, `pairLink` in
  `web/src/lib/pairing/computers.ts`), and the browser keeps it with its pairing (`computer` in
  `web/src/lib/pairing/phone-store.ts`). Asking the same computer again connects with that pairing instead of joining
  anew, so the computer's question comes only the first time (a pairing made before this was kept asks one more time).
- **The approval.** A join that proves it holds the offer's key opens a native dialog on the computer
  (`approveBrowser` in `desktop/src/code/agent-host.ts`); the page can't answer it. Until the person chooses, the
  browser gets nothing. Allowed or not, the offer is used up and a new one is listed, so a copied offer is worthless.
  One question at a time. With 10 devices paired, a new browser replaces the oldest pairing made through the account;
  when all 10 came from scanned links, joins are turned down without asking ([Asking once](#asking-once)).
- **Signing out** the app ends the session the row belongs to, which removes it; turning the setting off removes it
  too.
- **What you trust:** a QR code hands the computer's key straight to the browser. Through the account the key comes
  from the service, so a malicious or compromised service could swap it. The six-digit code (from both public keys)
  catches mix-ups between requests, but it isn't a proof against such a service; pair with a QR code if that matters
  to you ([decisions.md](../project/decisions.md)).
- **Cost:** the open offer keeps one relay stream on the service while the app runs, like a paired phone
  ([phone.md](phone.md#running-a-relay)).

## Asking once

The computer's question is meant to come once per browser, and the setting below can make it never come:

- **The browser keeps its pairing** (above), so continuing a session again connects without a question. A browser
  that lost it (its site data cleared, another browser profile, a private window) joins anew, which is a new browser
  to the computer.
- **Don't ask again.** The question has a **Don't ask again for browsers signed in to my account** box. Ticked, the
  access chosen becomes the answer for every later browser of the account, without the dialog.
- **The setting.** **Settings → Code → Phones and browsers → Browsers signed in to your account** (shown while
  **Connect through your account** is on): **Ask me first** (the default), or **Full control**, **Answer and steer**
  or **Watch only, without asking** (`AccountTrust` in `web/src/lib/pairing/pairing.ts`, kept in
  `account-browsers.txt` in the app's data and decided in the main process, `lobbyDecision`). A browser let in
  without asking shows a system notification on the computer, and it appears in the list like any other, where it can
  be removed or its access changed.
- **What letting browsers in without asking trusts:** whoever can fetch the account's listed offer, which is a
  browser signed in to your account, or the service itself ([Pairing through your account](#pairing-through-your-account)).
  Leave it on **Ask me first** if that matters to you. Pairing with a QR code is never affected.
- **Old pairings don't pile up.** Pairings made through the account are marked (`via: "account"`); with the list
  full, the oldest of them makes room for the new one (`addPairing`), never a device paired from a scanned link.

Whatever the setting: computer access, turning the sandbox off, and approving a project's hooks or MCP files keep
asking in the desktop's native dialog.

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
doesn't have full access, and the page links back to `/pair`. When the relay stream drops, the workspace stays open
as it was (the open session, drafts) with **Reconnecting to your computer…** on top, still attached to the same
client; when that connection is back it carries on, with the SDK catching up from its last event, and nothing is
checked again. Only a new connection or losing the pairing takes the workspace down. Being attached follows the
machine's state (`attachedTo`), so switching to a chat and back to Code attaches again: every message runs on the
computer, never in the page.

The channel is live once the computer answers the browser's `subscribe` with its view, which can take a while through
the relay (every session, sent in 256 KB parts). The browser waits up to 90 seconds for that answer before asking again
(`SUBSCRIBE_MS` in `web/src/hooks/use-phone.ts`): asking every few seconds made the computer start the whole view over
each time, so a large workspace could stay on **Waiting for your computer** for minutes.

## What the computer checks

A remote device is not trusted with anything it sends. Everything is checked on the computer, twice for calls:

- **Commands** go through `serveHost`'s allowlist for the device's level (`commandsFor`).
- **Context is rebuilt.** A full-control device's `session.send`, `session.approve-plan`, `session.rewind`,
  `session.redo` and `session.create` pass through `guardCommand` (`web/src/lib/pairing/remote-guard.ts`) with facts from the desktop:
  the project is looked up by id, the sandbox flag comes from the computer's own setting for that project, the
  platform is the computer's, and extra instructions the device sent are dropped. A project that isn't on the computer
  is refused, and computer access is forced off on create and refused on `session.set`.
- **A yes counts only for what was shown.** The page says with its answer that it showed the whole of the call. A yes without that, as from a page loaded before an update, is refused, and so
  is one to a call that no device can show whole (`keepShown`, same file). The question stays open, and a no is always taken.
- **Calls** are checked in the agent host's process (`remoteCallAllowed` in `pairing.ts`) and again in the main
  process (`remoteCallAllowed` in `desktop/src/code/rules.ts`) before they reach a handler. Only these channels pass:
  `code:models`, `code:projects`, `code:info`, `code:instructions`, `code:custom`, `code:command`, `code:skill-get`,
  the worktree menu's calls (status, create, merge, remove), `code:diff-since`, `code:commit`, and `code:tool` with a read-only tool (`git_status`,
  `git_diff`, `glob`, `read_file`, `list_dir`, `skill`). Writes and commands still run only inside an agent turn, under
  the session's permission mode.
- `code:models` is answered by the host itself from the bundled server, so the list is the computer's models and its
  saved connections. Keys never leave the computer.

## What stays on the computer

A session with **Other devices** off in its Inspector ([desktop.md](code.md#sessions-kept-to-this-computer)) is out of
reach of every paired device, whatever its access: the host leaves it out of the view and events a device is sent
(`RemoteSessions` in `web/src/lib/pairing/remote-guard.ts`), refuses every command for it (`keepLocal`), sends no phone
notification about it, and refuses a device's attempt to change the switch. It isn't synced either.

Whatever the level: computer access (files and terminal outside the project), turning the sandbox off, and approving
a project's hooks or MCP files keep asking in the desktop's native dialog. The relay sees only sealed frames
([phone.md](phone.md#what-the-relay-sees)).

## Turning it on

A server offers remote Code wherever it runs the relay: `NEURALGTR_PHONE_RELAY=on` (on Modal, the secret
`neuralgtr-web`; `/api/remote` reports it). Pairing through the account also needs accounts on
(`NEURALGTR_ACCOUNTS`, [accounts.md](accounts.md)). Every desktop build offers **Full control**.

## Not yet

- A browser that was turned down isn't told: it keeps waiting until you go back and pick the computer again.
- Automations don't sync, and a Code session runs only on its own computer: the account has a read-only copy of it
  ([sync.md](sync.md#code-sessions)).
- While a browser is paired and connected to one computer, its Code view is that computer's workspace; another
  computer's synced sessions show again once it isn't connected.
- **Cloud coding:** the first part is built behind a flag: a tools-only worker in a hosted sandbox, reached over the
  same relay ([cloud-coding.md](cloud-coding.md)).

## Code

| Part | Where |
| --- | --- |
| Access levels, command and call lists | `web/src/lib/pairing/pairing.ts` |
| Guard for full-control commands | `web/src/lib/pairing/remote-guard.ts` |
| Browser bridge, connection state machine | `web/src/lib/pairing/remote-bridge.ts`, `remote-machine.ts`, `web/src/components/code/remote-code.tsx` |
| Is it offered here | `web/src/app/api/remote/route.ts` |
| Your computers (list, offers, approval) | `web/src/components/code/your-computers.tsx`, `web/src/app/api/account/computers/route.ts`, `web/src/lib/server/accounts/computers.ts`, `desktop/src/code/agent-host.ts`, `desktop/src/code/this-computer.ts` |
| Synced sessions in a browser, whether a computer can be reached | `web/src/components/code/synced-code.tsx`, `web/src/lib/pairing/computers.ts` |
| `ngtr`'s pairings and `/phone` | `desktop/cli/phones.ts`, `web/src/lib/pairing/qr-text.ts` |
| Sessions kept to the computer | `web/src/lib/pairing/remote-guard.ts` (`keepLocal`, `RemoteSessions`), `web/src/lib/agent/node/phones.ts` |
| Host side (serving by level, answering calls) | `web/src/lib/agent/node/phones.ts`, `host-process.ts` |
| Main-process check | `desktop/src/code/rules.ts`, `desktop/src/code/host.ts` (`callFromRemote`), `agent-host.ts` |
| `ngtr serve`: who gets in, the server, its command and screen | `desktop/cli/serve-access.ts`, `serve.ts`, `serve-command.ts`, `serve-screen.ts` |
| Its page: pairing, connection, workspace | `web/src/lib/pairing/serve-protocol.ts`, `serve-client.ts`, `serve-machine.ts`, `serve-token.ts`, `web/src/components/pairing/serve-gate.tsx`, `web/src/components/code/serve-code.tsx` |
| What a full-control client gets of a host | `web/src/lib/pairing/full-access.ts` |
| SSH and WSL: targets, lifecycle, the page's side | `web/src/lib/elsewhere/` (`target.ts`, `machine.ts`, `protocol.ts`, `link.ts`), `web/src/components/code/elsewhere.tsx`, `elsewhere-dialog.tsx` |
| SSH and WSL: the native app's side ([desktop-core.md](desktop-core.md#another-computer)) | `desktop/src/app-host/elsewhere.ts`, `app/crates/ngtr-app/src/elsewhere.rs` |
| SSH and WSL: the connection, the first script there, the app's questions | `desktop/src/code/elsewhere.ts`, `elsewhere-script.ts`, `elsewhere-hosts.ts`, `elsewhere-ipc.ts` |
| SSH and WSL: `ngtr ssh` and the host on the other computer | `desktop/cli/elsewhere.ts`, `elsewhere-host.ts` |
