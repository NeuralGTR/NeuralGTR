# Account sync

When someone is signed in, their chats, projects, memories, settings and a short copy of their Code sessions are saved to their
account, encrypted, and kept the same on every device they sign in on. Guests keep everything in
the browser as before; signing in is still optional.

Code: `web/src/lib/server/sync/store.ts` (encrypted store), `web/src/app/api/sync/route.ts`
(route), `web/src/lib/sync/` (shared types and the browser-side logic),
`web/src/hooks/use-account-sync.ts` (the sync loop, mounted by `use-chat.ts`), the
**Account sync** row in Settings → Your data.

## Contents

- [What syncs](#what-syncs)
- [Memories](#memories)
- [Code sessions](#code-sessions)
- [Knowledge bases](#knowledge-bases)
- [Encryption at rest](#encryption-at-rest)
- [How it syncs](#how-it-syncs)
- [Signing out](#signing-out)
- [Limits](#limits)
- [API](#api)
- [Not yet](#not-yet)

## What syncs

| Item | Synced | Notes |
| --- | --- | --- |
| Saved chats | yes | with attachments, branches, canvas and memory notes, as stored |
| Projects | yes | |
| Memories | yes, unless **Keep memories** is **Only on each device**; never their use counts | how often and when each was last used stay per device, so using a memory never undoes an edit or a forget made on another device ([memory.md](memory.md#reading-the-memories-that-matter-within-a-budget)) |
| Settings | yes, except the location | the location stays per device (it is where that device is) |
| Preferences | yes | the theme (a built-in one by its name; a plugin's stays on its computer), NeuralGTR Code's settings and its turned-off skills (`web/src/lib/sync/preferences.ts`), except what decides what runs on a computer without asking: your own permission rules, computer access and the default permission mode stay on each computer |
| Model options, helper model | yes (part of settings) | display names, per-model options and raw request fields |
| Provider keys | no | device keys stay in that browser; account keys are kept apart, encrypted ([providers.md](providers.md)) |
| Search engine | no | one kept on a device stays there; one kept in the account is stored apart, encrypted, and used on every device ([search.md](search.md#search-backends)) |
| Private chats | never | they are never saved anywhere |
| Shared and group chats | no | they are already on the server ([sharing.md](sharing.md)) |
| Empty chats | no | a "New chat" with no messages |
| Code sessions | a short copy, from the desktop app | what was asked, the replies and a count of tool calls, to see them in a browser ([Code sessions](#code-sessions)); they still run on their computer |
| Code sessions kept to their computer | never | [desktop.md](code.md#sessions-kept-to-this-computer) |
| Knowledge bases | those with **Keep in my account** on | [Knowledge bases](#knowledge-bases) |
| Automations | no | they run on the computer they belong to |

## Memories

Memories sync by default. **Settings → Memory → Keep memories** (shown while signed in, on the web and in the desktop
app) chooses where they are kept:

| Choice | What happens |
| --- | --- |
| **In my account** (default) | encrypted in the account and the same on every device; each device sends its own when this is chosen again, so none is lost |
| **Only on each device** | each device keeps its own and none are in the account: choosing it deletes the account's copies, never a device's |

The choice is `memorySync` in the synced settings, so it is the account's: choose it on one device and the others
follow. A device that keeps memories to itself ignores the account's memory items, including the deletes another device
sends when it makes that choice, and the settings in the same pull count first (`mergeRemote` in
`web/src/lib/sync/client.ts`), so switching never empties a device. Signed out, memories are on the device either way.

## Code sessions

NeuralGTR Desktop, signed in with sync on, and [`ngtr`](code.md#ngtr-and-your-account), signed in, copy their Code
sessions into the account so `/app/code` in a browser lists every session from every computer and shows what happened
in each, even while that computer is off.

- **What a copy holds** (`web/src/lib/sync/code-sessions.ts`): the session's title, its project's name (never its
  path), the computer's id and name, and the last 40 entries of the transcript: the user's messages, the agent's
  replies (each cut at 2,000 characters) and one line per run of tool calls with how many ran and failed. Never tool
  arguments or output, files, diffs or screenshots. A computer syncs its 30 most recent sessions; helper sessions and
  sessions with no message yet stay out.
- **Who writes it.** Only the computer that runs a session (`web/src/lib/agent/session-sync.ts`, at most every 5
  seconds, after the agent host's sessions have loaded); every other device keeps what it pulls. Deleting a session on
  the computer deletes its copy everywhere.
- **From `ngtr`** (`desktop/cli/session-sync.ts`): signed in, it sends its sessions to `PUT /api/code-sessions`
  under its own computer id (`computer-id.txt` in its folder) at most every 5 seconds and once more before it exits.
  Each run sends only what changed in it, and the sessions it deleted, so several runs on one computer never delete each
  other's; the server keeps each computer's 30 newest. The route takes only `ngtr`'s own session, writes only
  `code-session` items, never one another computer wrote, and reads nothing back, so `ngtr`'s token still can't read
  your chats. `"syncSessions": false` in `~/.neuralgtr/ngtr.json` turns it off; `--standalone` never sends.
- **Kept to the computer.** A session with **Other devices** off in its Inspector isn't synced; turning it off removes
  the copy ([desktop.md](code.md#sessions-kept-to-this-computer)).
- **Only for clients that ask.** `GET /api/sync` leaves `code-session` items out unless the request has `code=1`, so
  apps from before them never read one as something else.
- **Sending a message** goes to the computer, not through sync: with that computer on and listed in the account, the
  session's **Continue on …** pairs the browser with it, after one approval on the computer
  ([remote.md](remote.md#from-your-synced-sessions)).

## Knowledge bases

A knowledge base ([web.md](web.md#knowledge-bases)) syncs only with **Keep in my account** on, which is off for a new one.

- **Two kinds of item.** `knowledge` is the base: its name and the list of its documents. `knowledge-text` is one
  document's text, under its own id, so adding a file doesn't send the others again. A document's text never changes: a
  link read again is a new document.
- **Texts are fetched by id.** A pull never includes them; a device asks for the ones it lacks
  (`GET /api/sync?texts=ID,ID`, `web/src/lib/knowledge/sync.ts`) and is told which are left when they don't fit one answer.
- **The index isn't synced.** Each device makes its own from the text.
- **Turning it off**, removing a document or deleting the base deletes the account's copy; the device you did it on keeps
  its own unless you deleted it there.
- **Signing out** removes the bases kept in the account from the browser, like chats, and leaves the ones kept only on
  this device.

## Encryption at rest

Server-side encryption, the way shared chats are stored ([sharing.md](sharing.md)), with one
more layer:

- Each user gets their own random 256-bit key, made on first sync. It is stored in
  `users.data_key`, encrypted with the server key (`NEURALGTR_DATA_KEY`, AES-256-GCM).
- Each item is one row in `sync_items`, its JSON encrypted with the user's key (AES-256-GCM,
  fresh IV each write). The associated data is `sync:<user>:<kind>:<id>`, so a row copied to
  another user or item fails to decrypt.
- Kind, id, revision and timestamps are plain so they can be queried; titles, messages and
  memory text are not.
- Deleting the account deletes its key and every row (foreign key cascade).

This protects against reading the database file or a backup. It does not hide data from the
running server: it must decrypt to serve the data back, and the same server already sees every
message in plain text while it forwards it to the model. End-to-end encryption (a key only the
user's devices hold) would stop the server from building the account export and would lose
everything with a forgotten password; decisions.md, "Account sync", has the trade-off.

## How it syncs

Every item has a stamp: the time the browser saw it change. **The newest stamp wins**, per item.
The server keeps a revision counter per user and records the revision at which each row was
last written.

Each cycle in the browser (`lib/sync/client.ts`):

1. **Detect.** Hash each item's JSON and compare it with what the browser knows the server has.
   A changed item is queued with the current time as its stamp; an item that disappeared is
   queued as a deletion.
2. **Pull.** `GET /api/sync?since=REV` returns everything written after `REV` (about 8 MB per
   page, `more: true` for the next page). Each item is applied unless a queued local change is
   newer. The chat a reply is streaming into is left alone until the reply ends.
3. **Push.** `POST /api/sync {changes}` in batches of up to 4 MB (and 400 items). The server
   refuses a change when it has a newer stamp for that item and returns its version, which the
   browser applies.

Deletions are kept as tombstones so every device deletes the item. A cycle runs right after
sign-in, 1 second after local changes stop (at most 5 seconds after the first), every
minute while the tab is visible, and when the tab gets focus. **Changes arrive at once:** each signed-in device keeps
`GET /api/sync/events` open (server-sent events, `web/src/lib/server/sync/events.ts`), and every push sends the
account's other devices the new revision, so they pull it straight away; saving or removing a provider or the account's
search engine sends `providers`, and they read their models and search engine again. Only the kind of change and the
revision go out, never the data. A stream that drops reconnects by itself and pulls what it missed; the minute's
poll stays as the fallback. In the desktop app the stream goes through the account forwarding like `/api/sync`. **Sync now** in Settings runs one.
The browser's record (`neuralgtr.sync.v1` in `localStorage`) holds the revision, the hash and
stamp of each item, and the queued changes; no content.

On the first sync after signing in, everything already in the browser is uploaded, so chats from
before the account are kept. If the browser holds another account's data (their session ended
without signing out), it is cleared first and this account's data is pulled.

## Signing out

Signing out syncs once more, then removes the browser's local copies of chats, projects,
memories and settings (they are in the account), so the next person on the computer doesn't see
them. The same happens when a page loads and finds no session, however it ended: the session
expired, was signed out on another device or from **Settings → Devices**, or NeuralGTR Desktop was
signed out. Data that never synced (a guest who never signed in) is left alone.

With [sync turned off](accounts.md#through-your-account) in this browser or app there is no last sync, so signing out keeps
the chats, projects and memories the account doesn't have in their latest version (`paused` in the browser's record) and
removes the rest.

## Limits

| Setting | Default | Env |
| --- | --- | --- |
| One item (a chat with its attachments) | 10 MB | `NEURALGTR_SYNC_ITEM_MB` |
| Everything one account syncs | 500 MB | `NEURALGTR_SYNC_QUOTA_MB` |
| Requests | 240 per minute per account | |
| Changes per push | 500 | |

A chat over the item limit stays in that browser only, and Settings says how many. Going over the
quota refuses the push with a message to delete some chats or attachments.

## API

| Route | Method | Body / query | Answer |
| --- | --- | --- | --- |
| `/api/sync` | GET | `?since=REV&code=1&prefs=1&kb=1` (`code`: include Code sessions; `prefs`: the preferences; `kb`: knowledge bases) | `{rev, items, more, usage: {items, bytes}}` |
| `/api/sync` | GET | `?texts=ID,ID` (up to 50) | `{texts: [{id, text}], left: [ID]}`: the account's own documents, as many as fit one answer |
| `/api/sync` | POST | `{changes: SyncItem[]}` | `{rev, rejected}` |
| `/api/sync/events` | GET | none | server-sent events: `{type: "sync", rev}` after a push, `{type: "providers"}` after a provider or the search engine changed |

`SyncItem` is `{kind: "conversation"|"project"|"memory"|"settings"|"code-session"|"preferences"|"knowledge"|"knowledge-text", id, stamp, deleted?, data?}`;
`GET` includes `code-session` items only with `&code=1`, `preferences` only with `&prefs=1` and `knowledge` only with `&kb=1` (`OPT_IN` in
`web/src/lib/sync/types.ts`), and never `knowledge-text`, so an app from before them never reads one as another kind or deletes it as unknown.
All three routes need a signed-in session (`userHandler`, the same origin checks as every account
route) and answer 404 when accounts are off. The account export (`/api/account/export`) includes
the synced data, decrypted, under `synced`.

## Not yet

- Merging edits to the same chat from two devices at once: the later save wins the whole chat.
  Messages are append-mostly, so per-message merging is the next step if this bites.
- Sending only the changed messages of a long chat instead of the whole chat.
