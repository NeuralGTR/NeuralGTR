# Shared and group chats

A signed-in person can share a chat with other NeuralGTR accounts. Everyone in it sees new
messages live, can write, and the model answers each message. A read-only link can also be turned on.
Sharing needs accounts ([accounts.md](accounts.md)); private chats can't be shared.

## Contents

- [How it works](#how-it-works)
- [Read-only link](#read-only-link)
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

Messages also count against the normal chat rate limits ([accounts.md](accounts.md#usage-and-limits)).

Where the server sends email, sharing a chat needs a confirmed email address ([mail.md](mail.md#confirming-the-address)):
a share can be opened by anyone with its link, so a throwaway account can't publish pages under an address it doesn't
own. Sharing answers 403 until the address is confirmed.

## API routes

| Route | Methods | What |
| --- | --- | --- |
| `/api/shared` | GET, POST | my shared chats; share a chat (`{title, messages}`) |
| `/api/shared/[id]` | GET, PATCH, DELETE | detail; title or link (`{link: true\|false}`); stop sharing, or leave |
| `/api/shared/[id]/messages` | PUT | add or update my messages |
| `/api/shared/[id]/messages/[messageId]` | DELETE | remove a message (its author or the owner) |
| `/api/shared/[id]/members` | POST | add a person by `{email}` (owner) |
| `/api/shared/[id]/members/[userId]` | DELETE | remove a person (owner) |
| `/api/shared/[id]/events` | GET | live updates (SSE) |
| `/api/share/[token]` | GET | the read-only link view |
| `/api/reports` | POST | report `{chatId\|token, messageId?, reason, details}` |
| `/api/admin/reports` | GET | reports (`status`) |
| `/api/admin/reports/[id]` | POST | `{action: dismiss\|remove_message\|remove_chat, note}` |

## Privacy

- Your other chats stay in your browser. Only chats you share are on the server.
- Memory facts are never sent in shared chats, so others don't see them in the model's answers.
- Deleting an account removes its memberships and deletes the chats it owns. Its messages in other
  people's chats stay, with the account id cleared.
