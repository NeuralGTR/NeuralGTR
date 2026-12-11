# Shared and group chats

A signed-in person can share a chat with other NeuralGTR accounts. Everyone in it sees new
messages live, can write, and the model answers each message. A read-only link can also be turned on.
Sharing needs accounts ([accounts.md](accounts.md)); private chats can't be shared.

## Contents

- [How it works](#how-it-works)
- [Read-only link](#read-only-link)
- [Shared projects](#shared-projects)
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

## Storage and encryption

- Tables `shared_chats`, `shared_members`, `shared_messages` and `shared_reports` in the
  accounts database (`lib/server/accounts/db.ts` migrations, `lib/server/sharing/store.ts`).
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
| `/api/share/[token]` | GET | the read-only link view |
| `/api/shared-projects` | GET, POST | my shared projects with what they share; share a project (`{project}`) |
| `/api/shared-projects/[id]` | GET, PATCH, DELETE | detail with people; change what it shares (anyone in it); stop sharing (owner) |
| `/api/shared-projects/[id]/members` | POST | add a person by `{email}` (owner) |
| `/api/shared-projects/[id]/members/[userId]` | DELETE | remove a person (owner), or leave (your own id) |
| `/api/reports` | POST | report `{chatId\|token, messageId?, reason, details}` |
| `/api/admin/reports` | GET | reports (`status`) |
| `/api/admin/reports/[id]` | POST | `{action: dismiss\|remove_message\|remove_chat, note}` |

## Privacy

- Your other chats stay in your browser. Only chats and projects you share are on the server.
- A shared project never carries anyone's memories, knowledge bases or Code links.
- Memory facts are never sent in shared chats, so others don't see them in the model's answers.
- Deleting an account removes its memberships and deletes the chats it owns. Its messages in other
  people's chats stay, with the account id cleared.
