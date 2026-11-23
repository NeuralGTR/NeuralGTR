import "server-only";

import { normalizeEmail } from "@/lib/accounts/validate";
import {
  REPORT_REASONS,
  SHARED_MESSAGE_FIELDS,
  SHARE_LIMITS,
  type Report,
  type ReportAction,
  type ReportReason,
  type ReportStatus,
  type SharedChatDetail,
  type SharedChatSummary,
  type SharedLinkView,
  type SharedMember,
  type SharedMessage,
  type SharedRole,
} from "@/lib/sharing/types";
import type { ChatMessage } from "@/types/chat";

import { newId, newToken, sha256 } from "../accounts/crypto";
import { db, transaction } from "../accounts/db";
import { AccountError, audit, getUser, getUserByEmail, type Client, type UserRow } from "../accounts/store";

import { decrypt, encrypt } from "./crypto";
import { publish } from "./events";

/**
 * Shared and group chats (docs/sharing.md). A chat someone shares is copied to the server, where
 * its title and messages are stored encrypted. The owner adds members by account email; every
 * member can read it live and add messages. Each message is written by the browser of the person
 * who sent it (their reply too, so it counts against their limits), and only they can change it.
 * Moderation: members report a chat or message, the owner removes members and messages, admins
 * remove messages or whole chats. There are no content filters here.
 */

interface ChatRow {
  id: string;
  owner_id: string;
  title: string;
  link_hash: string | null;
  link_token: string | null;
  status: "active" | "removed";
  removed_reason: string;
  next_seq: number;
  created_at: number;
  updated_at: number;
}

interface MessageRow {
  chat_id: string;
  id: string;
  seq: number;
  author_id: string | null;
  data: string;
  created_at: number;
  updated_at: number;
  author_name: string | null;
  author_email: string | null;
}

const titleContext = (chatId: string) => `chat:${chatId}:title`;
const linkContext = (chatId: string) => `chat:${chatId}:link`;
const messageContext = (chatId: string, id: string) => `chat:${chatId}:msg:${id}`;
const reportContext = (id: string) => `report:${id}`;

/** A member's display name: their profile name, else the part of the email before the @. */
const displayName = (name: string | null, email: string | null) => name?.trim() || email?.split("@")[0] || "Deleted account";

const chatRow = (id: string) => db().prepare("SELECT * FROM shared_chats WHERE id = ?").get(id) as ChatRow | undefined;

const roleOf = (chatId: string, userId: string) =>
  (db().prepare("SELECT role FROM shared_members WHERE chat_id = ? AND user_id = ?").get(chatId, userId) as { role: SharedRole } | undefined)
    ?.role;

/** The chat and your role in it; 404 when it doesn't exist or you are not in it, 410 once an admin removed it. */
function access(chatId: string, user: UserRow): { chat: ChatRow; role: SharedRole } {
  const chat = typeof chatId === "string" ? chatRow(chatId) : undefined;
  const role = chat && roleOf(chat.id, user.id);
  if (!chat || !role) throw new AccountError("This shared chat doesn't exist, or you are no longer in it.", 404);
  if (chat.status === "removed") throw new AccountError(`An admin removed this chat${chat.removed_reason ? `: ${chat.removed_reason}` : "."}`, 410);
  return { chat, role };
}

function ownerOnly(chatId: string, user: UserRow): ChatRow {
  const { chat, role } = access(chatId, user);
  if (role !== "owner") throw new AccountError("Only the person who shared this chat can do that.", 403);
  return chat;
}

const cleanTitle = (t: unknown) => (typeof t === "string" ? t.trim().replace(/\s+/g, " ").slice(0, 120) : "") || "Shared chat";

// ---------------------------------------------------------------- messages


/** Checks and trims a message the browser sent. */
export function cleanMessage(raw: unknown): ChatMessage {
  const m = raw as Record<string, unknown> | null;
  if (!m || typeof m !== "object") throw new AccountError("A message must be an object.");
  if (typeof m.id !== "string" || !/^[\w-]{1,80}$/.test(m.id)) throw new AccountError("A message needs an id.");
  if (m.role !== "user" && m.role !== "assistant") throw new AccountError("A message is from the user or the assistant.");
  if (typeof m.content !== "string") throw new AccountError("A message needs text content.");
  const out: Record<string, unknown> = {};
  for (const k of SHARED_MESSAGE_FIELDS) if (m[k] !== undefined) out[k] = m[k];
  if (JSON.stringify(out).length > SHARE_LIMITS.messageBytes) throw new AccountError("That message is too large to share (attachments included).", 413);
  return out as unknown as ChatMessage;
}

function toShared(row: MessageRow): SharedMessage {
  const m = JSON.parse(decrypt(row.data, messageContext(row.chat_id, row.id))) as ChatMessage;
  return {
    ...m,
    author: { id: row.author_id, name: displayName(row.author_name, row.author_email) },
    seq: row.seq,
    updatedAt: row.updated_at,
  };
}

const SELECT_MESSAGES = `
  SELECT m.*, u.name AS author_name, u.email AS author_email
  FROM shared_messages m LEFT JOIN users u ON u.id = m.author_id`;

function messagesOf(chatId: string): SharedMessage[] {
  return (db().prepare(`${SELECT_MESSAGES} WHERE m.chat_id = ? ORDER BY m.seq`).all(chatId) as unknown as MessageRow[]).map(toShared);
}

function messageById(chatId: string, id: string): SharedMessage | null {
  const row = db().prepare(`${SELECT_MESSAGES} WHERE m.chat_id = ? AND m.id = ?`).get(chatId, id) as MessageRow | undefined;
  return row ? toShared(row) : null;
}

/** Adds or updates messages; new ones get the next place in the chat. Only the author can change a message. */
function upsert(chat: ChatRow, user: UserRow, messages: ChatMessage[]): string[] {
  const now = Date.now();
  const count = (db().prepare("SELECT COUNT(*) AS n FROM shared_messages WHERE chat_id = ?").get(chat.id) as { n: number }).n;
  let seq = chat.next_seq;
  let added = 0;
  const ids: string[] = [];
  for (const m of messages) {
    const existing = db().prepare("SELECT author_id FROM shared_messages WHERE chat_id = ? AND id = ?").get(chat.id, m.id) as
      | { author_id: string | null }
      | undefined;
    const data = encrypt(JSON.stringify(m), messageContext(chat.id, m.id));
    if (existing) {
      if (existing.author_id !== user.id) throw new AccountError("You can only change your own messages.", 403);
      db().prepare("UPDATE shared_messages SET data = ?, updated_at = ? WHERE chat_id = ? AND id = ?").run(data, now, chat.id, m.id);
    } else {
      if (count + added >= SHARE_LIMITS.messagesPerChat) throw new AccountError("This shared chat is full. Start a new one.", 409);
      db()
        .prepare("INSERT INTO shared_messages (chat_id, id, seq, author_id, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(chat.id, m.id, seq++, user.id, data, now, now);
      added++;
    }
    ids.push(m.id);
  }
  db().prepare("UPDATE shared_chats SET next_seq = ?, updated_at = ? WHERE id = ?").run(seq, now, chat.id);
  return ids;
}

/** Saves your new or changed messages and sends them to everyone in the chat. */
export function putMessages(chatId: string, user: UserRow, raw: unknown): SharedMessage[] {
  if (!Array.isArray(raw)) throw new AccountError("Send a list of messages.");
  if (raw.length > SHARE_LIMITS.messagesPerRequest) throw new AccountError("Too many messages at once.", 413);
  const messages = raw.map(cleanMessage);
  const saved = transaction(() => {
    const { chat } = access(chatId, user);
    return upsert(chat, user, messages).map((id) => messageById(chat.id, id)!);
  });
  if (saved.length) publish(chatId, { type: "messages", messages: saved });
  return saved;
}

/** Removes a message: its author, the owner, or (with `admin`) an admin. */
export function deleteMessage(chatId: string, user: UserRow, messageId: string, opts: { admin?: boolean; client?: Client } = {}) {
  transaction(() => {
    const row = db().prepare("SELECT author_id FROM shared_messages WHERE chat_id = ? AND id = ?").get(chatId, messageId) as
      | { author_id: string | null }
      | undefined;
    if (opts.admin) {
      if (!chatRow(chatId)) throw new AccountError("No such chat.", 404);
    } else {
      const { role } = access(chatId, user);
      if (row && row.author_id !== user.id && role !== "owner") throw new AccountError("Only the author or the chat's owner can remove a message.", 403);
    }
    if (!row) throw new AccountError("No such message.", 404);
    db().prepare("DELETE FROM shared_messages WHERE chat_id = ? AND id = ?").run(chatId, messageId);
    if (opts.admin) audit("admin.shared_message_remove", { actor: user.id, target: chatId, ip: opts.client?.ip, detail: { message: messageId } });
  });
  publish(chatId, { type: "deleted", id: messageId });
}

// ---------------------------------------------------------------- chats

function membersOf(chatId: string, viewerIsOwner: boolean): SharedMember[] {
  const rows = db()
    .prepare(
      `SELECT u.id, u.name, u.email, m.role, m.added_at FROM shared_members m JOIN users u ON u.id = m.user_id
       WHERE m.chat_id = ? ORDER BY m.role = 'owner' DESC, m.added_at`,
    )
    .all(chatId) as { id: string; name: string; email: string; role: SharedRole; added_at: number }[];
  return rows.map((r) => ({ id: r.id, name: displayName(r.name, r.email), email: viewerIsOwner ? r.email : "", role: r.role, addedAt: r.added_at }));
}

function detail(chat: ChatRow, user: UserRow, role: SharedRole): SharedChatDetail {
  const owner = getUser(chat.owner_id);
  return {
    id: chat.id,
    title: decrypt(chat.title, titleContext(chat.id)),
    role,
    owner: { id: chat.owner_id, name: displayName(owner?.name ?? null, owner?.email ?? null) },
    members: membersOf(chat.id, role === "owner"),
    messages: messagesOf(chat.id),
    link: role === "owner" && chat.link_token ? decrypt(chat.link_token, linkContext(chat.id)) : null,
    linkOn: !!chat.link_hash,
    updatedAt: chat.updated_at,
  };
}

/** Shares a chat: copies its title and messages to the server, with you as its owner. */
export function createShared(user: UserRow, input: { title?: unknown; messages?: unknown }, client: Client): SharedChatDetail {
  const raw = Array.isArray(input.messages) ? input.messages : [];
  if (raw.length > SHARE_LIMITS.messagesPerChat) throw new AccountError("That chat is too long to share.", 413);
  const messages = raw.map(cleanMessage);
  const id = newId("shc");
  return transaction(() => {
    const owned = (db().prepare("SELECT COUNT(*) AS n FROM shared_chats WHERE owner_id = ?").get(user.id) as { n: number }).n;
    if (owned >= SHARE_LIMITS.chatsPerOwner) throw new AccountError(`You can share up to ${SHARE_LIMITS.chatsPerOwner} chats. Stop sharing some first.`, 409);
    const now = Date.now();
    db()
      .prepare("INSERT INTO shared_chats (id, owner_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
      .run(id, user.id, encrypt(cleanTitle(input.title), titleContext(id)), now, now);
    db().prepare("INSERT INTO shared_members (chat_id, user_id, role, added_by, added_at) VALUES (?, ?, 'owner', ?, ?)").run(id, user.id, user.id, now);
    upsert(chatRow(id)!, user, messages);
    audit("share.create", { actor: user.id, target: id, ip: client.ip });
    return detail(chatRow(id)!, user, "owner");
  });
}

export function getShared(chatId: string, user: UserRow): SharedChatDetail {
  const { chat, role } = access(chatId, user);
  return detail(chat, user, role);
}

/** Your shared chats (yours and the ones you were added to), newest first. Removed ones are left out. */
export function listShared(user: UserRow): SharedChatSummary[] {
  const rows = db()
    .prepare(
      `SELECT c.*, m.role,
         (SELECT COUNT(*) FROM shared_members x WHERE x.chat_id = c.id) AS members,
         o.name AS owner_name, o.email AS owner_email
       FROM shared_members m JOIN shared_chats c ON c.id = m.chat_id JOIN users o ON o.id = c.owner_id
       WHERE m.user_id = ? AND c.status = 'active' ORDER BY c.updated_at DESC`,
    )
    .all(user.id) as unknown as (ChatRow & { role: SharedRole; members: number; owner_name: string; owner_email: string })[];
  return rows.map((r) => ({
    id: r.id,
    title: decrypt(r.title, titleContext(r.id)),
    role: r.role,
    owner: { id: r.owner_id, name: displayName(r.owner_name, r.owner_email) },
    members: r.members,
    link: !!r.link_hash,
    updatedAt: r.updated_at,
  }));
}

export function renameShared(chatId: string, user: UserRow, title: unknown): string {
  const chat = ownerOnly(chatId, user);
  const t = cleanTitle(title);
  db().prepare("UPDATE shared_chats SET title = ?, updated_at = ? WHERE id = ?").run(encrypt(t, titleContext(chat.id)), Date.now(), chat.id);
  publish(chat.id, { type: "chat", title: t });
  return t;
}

/** Stops sharing: deletes the chat and its messages from the server for everyone (the owner keeps their local copy). */
export function deleteShared(chatId: string, user: UserRow, client: Client) {
  const chat = ownerOnly(chatId, user);
  db().prepare("DELETE FROM shared_chats WHERE id = ?").run(chat.id);
  audit("share.delete", { actor: user.id, target: chat.id, ip: client.ip });
  publish(chat.id, { type: "removed", reason: "" });
}

// ---------------------------------------------------------------- members

/** The owner adds someone by the email of their account. */
export function addMember(chatId: string, user: UserRow, email: unknown, client: Client): SharedMember[] {
  const members = transaction(() => {
    const chat = ownerOnly(chatId, user);
    const address = normalizeEmail(email);
    if (!address) throw new AccountError("Enter the email of their NeuralGTR account.");
    const target = getUserByEmail(address);
    // The same answer for "no account" and "suspended": this must not tell who has an account.
    if (!target || target.status !== "active") throw new AccountError("No active account uses that email. They need to sign up first.", 404);
    if (roleOf(chat.id, target.id)) throw new AccountError("They are already in this chat.", 409);
    const n = (db().prepare("SELECT COUNT(*) AS n FROM shared_members WHERE chat_id = ?").get(chat.id) as { n: number }).n;
    if (n >= SHARE_LIMITS.members) throw new AccountError(`A shared chat can have up to ${SHARE_LIMITS.members} people.`, 409);
    db().prepare("INSERT INTO shared_members (chat_id, user_id, role, added_by, added_at) VALUES (?, ?, 'member', ?, ?)").run(chat.id, target.id, user.id, Date.now());
    audit("share.member_add", { actor: user.id, target: chat.id, ip: client.ip, detail: { member: target.id } });
    return membersOf(chat.id, true);
  });
  publish(chatId, { type: "members", members: members.length });
  return members;
}

/** The owner removes someone, or a member leaves (removes themselves). The owner can't leave: they stop sharing instead. */
export function removeMember(chatId: string, user: UserRow, memberId: string, client: Client) {
  const count = transaction(() => {
    const { chat, role } = access(chatId, user);
    if (memberId !== user.id && role !== "owner") throw new AccountError("Only the person who shared this chat can remove people.", 403);
    if (memberId === chat.owner_id) throw new AccountError("The owner can't leave. Stop sharing the chat instead.", 409);
    if (!roleOf(chat.id, memberId)) throw new AccountError("They are not in this chat.", 404);
    db().prepare("DELETE FROM shared_members WHERE chat_id = ? AND user_id = ?").run(chat.id, memberId);
    audit(memberId === user.id ? "share.leave" : "share.member_remove", { actor: user.id, target: chat.id, ip: client.ip, detail: { member: memberId } });
    return (db().prepare("SELECT COUNT(*) AS n FROM shared_members WHERE chat_id = ?").get(chat.id) as { n: number }).n;
  });
  publish(chatId, { type: "members", members: count });
}

/** Is this account still in the chat (live connections check after every membership change)? */
export const isMember = (chatId: string, userId: string) => {
  const chat = chatRow(chatId);
  return !!chat && chat.status === "active" && !!roleOf(chatId, userId);
};

// ---------------------------------------------------------------- read-only links

/** Turns the read-only link on (a new unguessable token; an old link stops working) or off. */
export function setLink(chatId: string, user: UserRow, on: boolean, client: Client): string | null {
  const chat = ownerOnly(chatId, user);
  const token = on ? newToken() : null;
  db()
    .prepare("UPDATE shared_chats SET link_hash = ?, link_token = ? WHERE id = ?")
    .run(token && sha256(token), token && encrypt(token, linkContext(chat.id)), chat.id);
  audit(on ? "share.link_on" : "share.link_off", { actor: user.id, target: chat.id, ip: client.ip });
  return token;
}

function chatByToken(token: unknown): ChatRow | null {
  if (typeof token !== "string" || token.length < 20 || token.length > 100) return null;
  const chat = db().prepare("SELECT * FROM shared_chats WHERE link_hash = ?").get(sha256(token)) as ChatRow | undefined;
  return chat && chat.status === "active" ? chat : null;
}

/** What a read-only link shows: the title and messages with first names only (no emails, no ids). */
export function linkView(token: unknown): SharedLinkView {
  const chat = chatByToken(token);
  if (!chat) throw new AccountError("This link doesn't work any more. Ask whoever shared it for a new one.", 404);
  return {
    title: decrypt(chat.title, titleContext(chat.id)),
    messages: messagesOf(chat.id).map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        ...(m.attachments ? { attachments: m.attachments } : {}),
        ...(m.search ? { search: m.search } : {}),
        ...(m.codeRun ? { codeRun: m.codeRun } : {}),
        ...(m.createdAt ? { createdAt: m.createdAt } : {}),
        author: m.role === "user" && m.author.id ? m.author.name.split(" ")[0] : m.role === "user" ? "Member" : "GTR",
      })),
    updatedAt: chat.updated_at,
  };
}

// ---------------------------------------------------------------- reports and moderation

interface ReportRow {
  id: string;
  chat_id: string | null;
  message_id: string | null;
  reporter_id: string | null;
  reason: ReportReason;
  details: string;
  snapshot: string;
  status: ReportStatus;
  resolution: string;
  created_at: number;
  resolved_at: number | null;
}

/**
 * Files a report about a chat (or one message in it). A member reports from the chat; anyone
 * with a read-only link can report through it (`token`), signed in or not.
 */
export function createReport(
  input: { chatId?: unknown; token?: unknown; messageId?: unknown; reason?: unknown; details?: unknown },
  reporter: UserRow | null,
  client: Client,
): string {
  const reason = typeof input.reason === "string" && input.reason in REPORT_REASONS ? (input.reason as ReportReason) : null;
  if (!reason) throw new AccountError("Pick a reason.");
  const details = typeof input.details === "string" ? input.details.trim().slice(0, 2000) : "";
  let chat: ChatRow | null = null;
  if (input.token !== undefined) chat = chatByToken(input.token);
  else if (reporter && typeof input.chatId === "string") chat = access(input.chatId, reporter).chat;
  if (!chat) throw new AccountError("That chat can't be reported from here.", 404);
  const messageId = typeof input.messageId === "string" ? input.messageId : null;
  // A copy of what was reported, so the report still makes sense after the chat changes or goes.
  const all = messagesOf(chat.id);
  const at = messageId ? all.findIndex((m) => m.id === messageId) : -1;
  if (messageId && at < 0) throw new AccountError("No such message.", 404);
  const picked = at >= 0 ? all.slice(Math.max(0, at - 2), at + 1) : all.slice(-6);
  const snapshot = picked.map((m) => ({ author: m.role === "user" ? m.author.name : "GTR", role: m.role, content: m.content.slice(0, 4000) }));
  const id = newId("rep");
  db()
    .prepare(
      `INSERT INTO reports (id, chat_id, message_id, reporter_id, reporter_ip, reason, details, snapshot, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(id, chat.id, messageId, reporter?.id ?? null, client.ip, reason, details, encrypt(JSON.stringify(snapshot), reportContext(id)), Date.now());
  audit("share.report", { actor: reporter?.id ?? null, target: chat.id, ip: client.ip, detail: { report: id, reason } });
  return id;
}

export function listReports(status: unknown = "open"): Report[] {
  const s = status === "resolved" || status === "dismissed" || status === "all" ? status : "open";
  const rows = db()
    .prepare(`SELECT * FROM reports ${s === "all" ? "" : "WHERE status = ?"} ORDER BY created_at DESC LIMIT 200`)
    .all(...(s === "all" ? [] : [s])) as unknown as ReportRow[];
  return rows.map((r) => {
    const chat = r.chat_id ? chatRow(r.chat_id) : undefined;
    const owner = chat ? getUser(chat.owner_id) : undefined;
    const reporter = r.reporter_id ? getUser(r.reporter_id) : undefined;
    return {
      id: r.id,
      chatId: r.chat_id,
      chatTitle: chat ? decrypt(chat.title, titleContext(chat.id)) : "(deleted chat)",
      chatStatus: chat ? chat.status : "gone",
      owner: owner ? { id: owner.id, email: owner.email } : null,
      messageId: r.message_id,
      snapshot: r.snapshot ? JSON.parse(decrypt(r.snapshot, reportContext(r.id))) : [],
      reporter: reporter ? { id: reporter.id, email: reporter.email } : null,
      reason: r.reason,
      details: r.details,
      status: r.status,
      resolution: r.resolution,
      createdAt: r.created_at,
      resolvedAt: r.resolved_at,
    };
  });
}

/** Removes a chat for everyone (an admin takedown): its messages and members go; a stub keeps the reason. */
export function adminRemoveChat(chatId: string, admin: UserRow, reason: string, client: Client) {
  transaction(() => {
    if (!chatRow(chatId)) throw new AccountError("No such chat.", 404);
    db().prepare("DELETE FROM shared_messages WHERE chat_id = ?").run(chatId);
    db().prepare("DELETE FROM shared_members WHERE chat_id = ? AND role = 'member'").run(chatId);
    db()
      .prepare("UPDATE shared_chats SET status = 'removed', removed_reason = ?, link_hash = NULL, link_token = NULL, updated_at = ? WHERE id = ?")
      .run(reason.slice(0, 300), Date.now(), chatId);
    audit("admin.shared_chat_remove", { actor: admin.id, target: chatId, ip: client.ip, detail: { reason } });
  });
  publish(chatId, { type: "removed", reason });
}

/** Closes a report: dismiss it, or act on it (remove the message, or the whole chat). */
export function resolveReport(id: string, admin: UserRow, action: unknown, note: unknown, client: Client) {
  const r = db().prepare("SELECT * FROM reports WHERE id = ?").get(id) as ReportRow | undefined;
  if (!r) throw new AccountError("No such report.", 404);
  if (r.status !== "open") throw new AccountError("That report is already closed.", 409);
  const a = action as ReportAction;
  if (a !== "dismiss" && a !== "remove_message" && a !== "remove_chat") throw new AccountError("Unknown action.");
  const text = typeof note === "string" ? note.trim().slice(0, 300) : "";
  if (a === "remove_message") {
    if (!r.chat_id || !r.message_id) throw new AccountError("This report is about a whole chat, not one message.");
    deleteMessage(r.chat_id, admin, r.message_id, { admin: true, client });
  } else if (a === "remove_chat") {
    if (!r.chat_id) throw new AccountError("That chat is already gone.", 409);
    adminRemoveChat(r.chat_id, admin, text || REPORT_REASONS[r.reason], client);
  }
  const status: ReportStatus = a === "dismiss" ? "dismissed" : "resolved";
  // Acting on one report closes the other open reports about the same thing.
  const same =
    a === "remove_chat"
      ? db().prepare("SELECT id FROM reports WHERE chat_id = ? AND status = 'open'").all(r.chat_id)
      : a === "remove_message"
        ? db().prepare("SELECT id FROM reports WHERE chat_id = ? AND message_id = ? AND status = 'open'").all(r.chat_id, r.message_id)
        : [{ id }];
  const resolution = `${a}${text ? `: ${text}` : ""}`;
  for (const { id: rid } of same as { id: string }[]) {
    db()
      .prepare("UPDATE reports SET status = ?, resolution = ?, resolved_by = ?, resolved_at = ? WHERE id = ?")
      .run(status, resolution, admin.id, Date.now(), rid);
  }
  audit("admin.report_resolve", { actor: admin.id, target: r.chat_id, ip: client.ip, detail: { report: id, action: a } });
}

