# Shared and group chats

A signed-in person can share a chat with other NeuralGTR accounts. Everyone in it sees new
messages live, can write, and the model answers each message. A read-only link can also be turned on,
and a NeuralGTR Code session can be shared as a read-only link too.
Sharing needs accounts ([accounts.md](accounts.md)); private chats can't be shared.

## Contents

- [How it works](#how-it-works)
- [Read-only link](#read-only-link)
- [Shared projects](#shared-projects)
- [Code session links](#code-session-links)
- [Shared models](#shared-models)
- [Storage and encryption](#storage-and-encryption)
- [Moderation](#moderation)
- [Limits](#limits)
- [API routes](#api-routes)
- [Privacy](#privacy)

## How it works

- **Share:** the chat's `...` menu in the sidebar → **Share…**, or the **Share** button in the
  header. The dialog says up front what sharing means:
  - everyone added sees the whole chat, attachments included;
  - The model's replies count against the limit of the person who sent the message;
  - the chat is stored on the server, encrypted;
  - memory is off in shared chats;
  - anyone in it can report it.
- **People:** the owner adds people by the email of their account (up to 20) and can remove them.
  Members see the owner's name, not the other members' emails.
- **Writing:** each message, and the model's reply to it, is written by the browser of the person who
  sent it. Only they can change it. Edit and Regenerate are hidden in shared chats; Continue shows
  only on your own replies. Replies are labeled with who they answer ("Answering Name").
- **Queue:** while the model is answering someone else, a new message waits in the queue (see
  [web.md](web.md#message-queue)) and is sent when the reply ends.
- **Live updates:** `GET /api/shared/[id]/events` is a Server-Sent Events stream with a ping every
  25 s. The browser (`hooks/use-shared-sync.ts`) applies the events (messages, deletions, title,
  members, removed) and reconnects when the stream drops. The pub/sub is in memory
  (`lib/server/sharing/events.ts`), which is fine for the single web process; several processes
  would need Redis pub/sub or polling.
- **Leaving and stopping:** a member can leave, which also deletes their copy. Stopping sharing
  deletes the chat from the server for everyone; the owner keeps the browser copy. Deleting a
  shared chat in the sidebar does the same ("Delete for everyone" / "Leave and delete").

## Read-only link

- The owner can create a link `/share/<token>`. Anyone with it can read the chat without signing
  in. They can't write. They can download it (Markdown, JSON) or report a message.
- **New link** replaces the token, so the old link stops working; **Turn off** removes it.
- The server stores the token's SHA-256 (for lookup) and the token itself encrypted (so the
  owner can copy it again).
- The page and its API send `X-Robots-Tag: noindex, nofollow` and `Referrer-Policy: no-referrer`
  (`web/next.config.ts`), so search engines don't list it and the token doesn't leak to the sites
  it links to.
- The link view shows names, but no account ids or emails.

## Shared projects

Off unless the server sets `NEURALGTR_SHARED_PROJECTS=1` (it lands over several changes; the session info's
`sharedProjects` tells the app). A project's **Share** button, or **Invite people** in the **People** panel on its
page, opens the same kind of dialog as a chat's. Where sharing can't happen, the panel says why instead of hiding.

- **What is shared:** the project's name, description, tile (icon and colour), instructions and files. Everyone in it reads and edits them;
  the last change wins (each browser sends its changes about a second after they're made and reads the list when the
  page opens, when the window gets focus and every minute: `hooks/use-shared-projects.ts`). Memories, knowledge
  bases, linked Code folders and chats stay each person's. Files go with the text they carry: the whole text of a big
  file that one browser keeps (`full`) and a file's path never leave it.
- **People:** the owner invites by account email; the first invite shares the project. A member can leave; the owner
  removes people or stops sharing (the project is deleted from the server, they keep theirs, members lose their copy).
- **Chats in a shared project** stay private until someone shares one. A chat's share dialog then offers **Share with
  everyone in {project}**: the chat's members are the project's people, and follow them as they join and leave.
  Someone who leaves loses the project's chats, and the chats they shared with it go back to them alone; when the
  owner stops sharing, every such chat goes back to its owner alone.
- **Code:** a member can link the project to a folder of their own, like any project.
- Store: `lib/server/sharing/projects.ts` (tables `shared_projects`, `shared_project_members` and `shared_chats.project_id`),
  browser side `lib/sharing/projects.ts`.

## Code session links

A Code session can be shared as a read-only link (`/share/<token>`, the same page and the same kind of token as a
chat's link): **Share link…** in the Code Inspector's **Overview** ([desktop.md](desktop.md#exporting-and-importing-a-session)),
or `ngtr session share <id>` (`/share` inside a run) after `ngtr login`. In the desktop app it goes to the account's service, so the link points
there, not at the app; signed out, the dialog offers to sign in.

- **What the link shows:** your messages, the model's replies (and its thinking, folded), its plans, and every step it
  took, folded the way the app folds them (runs of reads, searches and commands as one line; `lib/agent/transcript.ts`).
  Each edit shows which files in the project it changed, with line counts (`+3 -1`).
- **What it leaves out:** the same as **Export to share** (`lib/agent/session-export.ts`): the output of every command
  and tool, the text a write, edit, patch or script call carried, attachments' contents, screenshots and artifacts,
  checkpoints, token counts and costs, which provider connection the model went through, and the computer's folders (the
  project's folder and a worktree's become `<project>`, home folders `~`). Common secret shapes are redacted (API keys
  and tokens, private keys, `password=`/`token=` values, passwords in URLs). Redaction catches the usual shapes, not
  every secret.
- **The changed lines, only if you choose:** **Include the changed lines** (`--diffs` in `ngtr`) adds what each edit
  changed in the project's files, 3 lines around each change, at most 400 lines a file, secrets redacted. Without it no
  line of a file goes. A file outside the project (computer access) never goes, not even its name.
- **Checked twice:** the app makes the copy (`lib/agent/session-share.ts`, it knows the project's folders), and the
  server checks it again before keeping it (`cleanSharedSession`): it keeps only the fields the page shows, strips
  secrets, output, file text and home folders a second time, drops a change outside the project and drops the changed
  lines unless the copy says you chose them.
- **Updating and ending it:** sharing the same session again replaces what its link shows and keeps the link (the dialog
  says when the session changed since). **New link** replaces the token, so the old link stops working; **Delete link**
  (`ngtr session unshare <id>`) deletes the copy from the server. Nothing updates by itself.
- **Moderation:** anyone with the link can report it (the whole session); an admin can remove it like a chat, and the
  owner's dialog then says why. Store: `lib/server/sharing/code-sessions.ts` (table `shared_code_sessions`, reports'
  `code_session_id`).

## Shared models

Off unless the server sets `NEURALGTR_SHARED_MODELS=1` (the session info's `sharedModels` tells the app; it is being tried
before the flag goes, [#89](https://github.com/NeuralGTR/NeuralGTR/issues/89)). Someone who runs a model (their own
server, a business's endpoint, or a provider key) can let other accounts use it without handing out the key:
**Settings → Models → Shared** shares one of the account's connections ([providers.md](providers.md)).

- **Making a share:** pick the connection, give it a name, choose which of its models are shared, a daily limit per person
  (requests a day, 200 by default, 0 for none) and how many people may join (20 by default). The app gives an invite link,
  `/join/models#<token>`: the token is in the part after `#`, so it never reaches a server's logs, and the server keeps
  only its hash. **New link** makes the old one stop working; **Turn off link** stops new people joining.
- **Joining:** the link's page shows what is shared and by whom, asks the person to sign in if they aren't, and
  **Join** adds them. The models then show in their picker as `<name> (shared by <owner>)`, in the browser and in the
  desktop app when signed in. A member can **Leave**; the owner can remove anyone, change the limit or delete the share.
- **The server keeps the rules.** A member's request goes through the owner's connection on the server
  (`lib/server/sharing/model-shares.ts`): the key never reaches the member, only the shared models are allowed, the
  day's count is claimed in one database statement before the request is sent (429 once the limit is reached), and the
  member's per-model provider options are dropped. Shared connections are for chat only: images, video and realtime
  voice refuse them, as does the desktop relay's model listing.
- **Who sees what.** The owner sees members' names, email addresses and today's requests; members see the owner's name.
  Messages go to the owner's provider as the owner's own would, and aren't stored on our server; that provider, and so
  its owner, may see them. Request counts are kept 30 days. Deleting the connection deletes its shares.
- **Limits** (`MODEL_SHARE_LIMITS`, `lib/sharing/model-shares.ts`): 10 shares per owner, 200 people per share, 50 models
  per share. Making a share needs a confirmed email address where the server sends email.
- Store: tables `model_shares`, `model_share_members`, `model_share_usage`; routes in [API routes](#api-routes).

To share a model running on your own computer without an account on either side, use Local Anywhere's guests instead
([local-anywhere.md](local-anywhere.md#sharing-with-other-people)).

## Storage and encryption

- Tables `shared_chats`, `shared_members`, `shared_messages` and `shared_reports` in the
  accounts database (`lib/server/accounts/db.ts` migrations, `lib/server/sharing/store.ts`).
- A Code session's link lives in `shared_code_sessions`: its title, the session's stripped copy and the link token are
  encrypted the same way; the session's id on your computer is kept only as a keyed hash.
- Titles, messages and link tokens are encrypted with AES-256-GCM (`lib/server/sharing/crypto.ts`).
  Each value is bound to its chat (associated data), so a value can't be moved to another row.
- **Key:** `NEURALGTR_DATA_KEY` (at least 32 characters; make one with
  `openssl rand -hex 32`). Without it, a `data.key` file (mode 600) is created next to the
  database, which is fine locally. **Losing the key loses every shared chat**, so keep a copy
  somewhere safe, apart from the database backups.
- This protects a copied database file or backup. It is not end-to-end encryption: the server
  decrypts messages to send them to members and to the model, and admins can read reported chats.

## Moderation

There are no content filters (owner's decision, 2026-11-24). Moderation is done by people:

- **Report:** any member, or anyone with the link, can report a message or the whole chat with a
  reason (illegal content, harassment or threats, private information, spam or scam, something
  else) and details. The report keeps a snapshot of what was reported, so it can still be judged
  after the message is gone.
- **Owner:** removes messages and members.
- **Admins:** Admin → Reports lists reports (open, resolved, dismissed). From each one they can
  dismiss it, remove the message, or remove the whole chat, with a note. A removed chat disappears
  for everyone with the reason shown, and its link stops working. Every action is in the audit log.

## Limits

From `SHARE_LIMITS` in `lib/sharing/types.ts`:

| Limit | Value |
| --- | --- |
| people in a chat | 20 |
| shared chats per owner | 200 |
| messages per chat | 5000 |
| one message (as JSON, images included) | 4 MB |
| messages per write request | 100 |
| people in a shared project (`SHARED_PROJECT_LIMITS`) | 20 |
| shared projects per owner | 50 |
| one shared project (as JSON, files included) | 8 MB |
| Code session links per account (`SESSION_SHARE_LIMITS`, `lib/agent/session-share.ts`) | 200 |
| one shared Code session (as JSON) | 4 MB |
| changed lines per file in a Code session link | 400 |
| sharing or updating Code session links, per account | 60 an hour |
| link views (`/api/share/<token>`), per network address (IPv6 by /64) | 120 a minute |

Messages also count against the normal chat rate limits ([accounts.md](accounts.md#usage-and-limits)).

Where the server sends email, sharing a chat needs a confirmed email address ([mail.md](mail.md#confirming-the-address)):
a share can be opened by anyone with its link, so a throwaway account can't publish pages under an address it doesn't
own. Sharing answers 403 until the address is confirmed.

## API routes

| Route | Methods | What |
| --- | --- | --- |
| `/api/shared` | GET, POST | my shared chats; share a chat (`{title, messages, project?}`; `project` shares it with a shared project) |
| `/api/shared/[id]` | GET, PATCH, DELETE | detail; title or link (`{link: true\|false}`); stop sharing, or leave |
| `/api/shared/[id]/messages` | PUT | add or update my messages |
| `/api/shared/[id]/messages/[messageId]` | DELETE | remove a message (its author or the owner) |
| `/api/shared/[id]/members` | POST | add a person by `{email}` (owner) |
| `/api/shared/[id]/members/[userId]` | DELETE | remove a person (owner) |
| `/api/shared/[id]/events` | GET | live updates (SSE) |
| `/api/share/[token]` | GET | the read-only link view: `{kind: "chat", ...}` or `{kind: "code", session}` |
| `/api/shared-sessions` | GET, POST | my Code session links (`?source=<session id>`: that session's); share a session or update its link (`{source, session}`). The app's session or `ngtr`'s (`ngtr login`), never the browser extension's |
| `/api/shared-sessions/[id]` | PATCH, DELETE | `{link: true}`: a new link; delete the link (yours only; another account's answers 404) |
| `/api/shared-projects` | GET, POST | my shared projects with what they share; share a project (`{project}`) |
| `/api/shared-projects/[id]` | GET, PATCH, DELETE | detail with people; change what it shares (anyone in it); stop sharing (owner) |
| `/api/shared-projects/[id]/members` | POST | add a person by `{email}` (owner) |
| `/api/shared-projects/[id]/members/[userId]` | DELETE | remove a person (owner), or leave (your own id) |
| `/api/model-shares` | GET, POST, PATCH, DELETE | the connections I share (with members and today's use) and the shared models I'm in; share a connection; change one (`{id, name?, models?, perDay?, maxMembers?, link?: "new"\|"off"}`); delete (`?id=`) |
| `/api/model-shares/join` | POST | `{token}`: what an invite link offers; `{token, join: true}`: join it |
| `/api/model-shares/members` | DELETE | `?share=&user=`: remove a person (owner), or leave (your own id) |
| `/api/reports` | POST | report `{chatId\|token, messageId?, reason, details}` (a Code session's link by its `token`) |
| `/api/admin/reports` | GET | reports (`status`) |
| `/api/admin/reports/[id]` | POST | `{action: dismiss\|remove_message\|remove_chat, note}` |

## Privacy

- Your other chats stay in your browser. Only chats and projects you share are on the server.
- A Code session is on the server only while it has a link, and only as the stripped copy above. Your files, command
  output and computer's folders never go; the changed lines only when you include them.
- A shared project never carries anyone's memories, knowledge bases or Code links.
- Memory facts are never sent in shared chats, so others don't see them in the model's answers.
- Deleting an account removes its memberships and deletes the chats it owns. Its messages in other
  people's chats stay, with the account id cleared.
