import "server-only";

import { normalizeEmail } from "@/lib/accounts/validate";
import {
  isReportReason,
  reportReasonLabel,
  SHARED_MESSAGE_FIELDS,
  shareableField,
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
import { all, count, get, run, transaction } from "../accounts/db";
import { AccountError, audit, getUser, getUserByEmail, type Client, type UserRow } from "../accounts/store";
import { mailEnabled } from "../mail/mail";

import { adminRemoveCodeShare, codeShareByToken, codeShareTitle } from "./code-sessions";
import { decrypt, encrypt } from "./crypto";
import { publish } from "./events";
import { projectPeople } from "./projects";
import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");

/**
 * Shared and group chats (docs/product/sharing.md). A chat someone shares is copied to the server, where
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
  project_id?: string | null;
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

/** The chat's row; `lock` (inside a transaction) holds it until the transaction ends, so writes to one chat queue up. */
const chatRow = (id: string, lock = false) => get<ChatRow>(`SELECT * FROM shared_chats WHERE id = ?${lock ? " FOR UPDATE" : ""}`, id);

const roleOf = async (chatId: string, userId: string) =>
  (await get<{ role: SharedRole }>("SELECT role FROM shared_members WHERE chat_id = ? AND user_id = ?", chatId, userId))?.role;

/** The chat and your role in it; 404 when it doesn't exist or you are not in it, 410 once an admin removed it. */
async function access(chatId: string, user: UserRow, lock = false): Promise<{ chat: ChatRow; role: SharedRole }> {
  const chat = typeof chatId === "string" ? await chatRow(chatId, lock) : undefined;
  const role = chat && (await roleOf(chat.id, user.id));
  if (!chat || !role) throw new AccountError(errorText("sharing.notFound"), 404);
  if (chat.status === "removed") throw new AccountError(errorText("sharing.removed", { reason: chat.removed_reason || "none" }), 410);
  return { chat, role };
}

async function ownerOnly(chatId: string, user: UserRow, lock = false): Promise<ChatRow> {
  const { chat, role } = await access(chatId, user, lock);
  if (role !== "owner") throw new AccountError(errorText("sharing.ownerOnly"), 403);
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
  for (const k of SHARED_MESSAGE_FIELDS) if (m[k] !== undefined) out[k] = shareableField(k, m[k]);
  if (JSON.stringify(out).length > SHARE_LIMITS.messageBytes) throw new AccountError(errorText("sharing.messageTooLarge"), 413);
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

async function messagesOf(chatId: string): Promise<SharedMessage[]> {
  return (await all<MessageRow>(`${SELECT_MESSAGES} WHERE m.chat_id = ? ORDER BY m.seq`, chatId)).map(toShared);
}

async function messageById(chatId: string, id: string): Promise<SharedMessage | null> {
  const row = await get<MessageRow>(`${SELECT_MESSAGES} WHERE m.chat_id = ? AND m.id = ?`, chatId, id);
  return row ? toShared(row) : null;
}

/**
 * Adds or updates messages; new ones get the next place in the chat. Only the author can change a
 * message. Call it in a transaction with the chat row locked (`access(..., true)`), so two writers
 * never take the same place.
 */
async function upsert(chat: ChatRow, user: UserRow, messages: ChatMessage[]): Promise<string[]> {
  const now = Date.now();
  const total = await count("SELECT COUNT(*) AS n FROM shared_messages WHERE chat_id = ?", chat.id);
  let seq = chat.next_seq;
  let added = 0;
  const ids: string[] = [];
  for (const m of messages) {
    const existing = await get<{ author_id: string | null }>("SELECT author_id FROM shared_messages WHERE chat_id = ? AND id = ?", chat.id, m.id);
    const data = encrypt(JSON.stringify(m), messageContext(chat.id, m.id));
    if (existing) {
      if (existing.author_id !== user.id) throw new AccountError(errorText("sharing.ownMessagesOnly"), 403);
      await run("UPDATE shared_messages SET data = ?, updated_at = ? WHERE chat_id = ? AND id = ?", data, now, chat.id, m.id);
    } else {
      if (total + added >= SHARE_LIMITS.messagesPerChat) throw new AccountError(errorText("sharing.full"), 409);
      await run(
        "INSERT INTO shared_messages (chat_id, id, seq, author_id, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        chat.id,
        m.id,
        seq++,
        user.id,
        data,
        now,
        now,
      );
      added++;
    }
    ids.push(m.id);
  }
  await run("UPDATE shared_chats SET next_seq = ?, updated_at = ? WHERE id = ?", seq, now, chat.id);
  return ids;
}

/** Saves your new or changed messages and sends them to everyone in the chat. */
export async function putMessages(chatId: string, user: UserRow, raw: unknown): Promise<SharedMessage[]> {
  if (!Array.isArray(raw)) throw new AccountError("Send a list of messages.");
  if (raw.length > SHARE_LIMITS.messagesPerRequest) throw new AccountError("Too many messages at once.", 413);
  const messages = raw.map(cleanMessage);
  const saved = await transaction(async () => {
    const { chat } = await access(chatId, user, true);
    const ids = await upsert(chat, user, messages);
    const out: SharedMessage[] = [];
    for (const id of ids) out.push((await messageById(chat.id, id))!);
    return out;
  });
  if (saved.length) publish(chatId, { type: "messages", messages: saved });
  return saved;
}

/** Removes a message: its author, the owner, or (with `admin`) an admin. */
export async function deleteMessage(chatId: string, user: UserRow, messageId: string, opts: { admin?: boolean; client?: Client } = {}) {
  await transaction(async () => {
    const row = await get<{ author_id: string | null }>("SELECT author_id FROM shared_messages WHERE chat_id = ? AND id = ?", chatId, messageId);
    if (opts.admin) {
      if (!(await chatRow(chatId))) throw new AccountError(errorText("sharing.noSuchChat"), 404);
    } else {
      const { role } = await access(chatId, user);
      if (row && row.author_id !== user.id && role !== "owner") throw new AccountError(errorText("sharing.removeMessageDenied"), 403);
    }
    if (!row) throw new AccountError(errorText("sharing.noSuchMessage"), 404);
    await run("DELETE FROM shared_messages WHERE chat_id = ? AND id = ?", chatId, messageId);
    if (opts.admin) await audit("admin.shared_message_remove", { actor: user.id, target: chatId, ip: opts.client?.ip, detail: { message: messageId } });
  });
  publish(chatId, { type: "deleted", id: messageId });
}

// ---------------------------------------------------------------- chats

async function membersOf(chatId: string, viewerIsOwner: boolean): Promise<SharedMember[]> {
  const rows = await all<{ id: string; name: string; email: string; role: SharedRole; added_at: number }>(
    `SELECT u.id, u.name, u.email, m.role, m.added_at FROM shared_members m JOIN users u ON u.id = m.user_id
     WHERE m.chat_id = ? ORDER BY m.role = 'owner' DESC, m.added_at`,
    chatId,
  );
  return rows.map((r) => ({ id: r.id, name: displayName(r.name, r.email), email: viewerIsOwner ? r.email : "", role: r.role, addedAt: r.added_at }));
}

async function detail(chat: ChatRow, user: UserRow, role: SharedRole): Promise<SharedChatDetail> {
  const owner = await getUser(chat.owner_id);
  return {
    id: chat.id,
    title: decrypt(chat.title, titleContext(chat.id)),
    role,
    owner: { id: chat.owner_id, name: displayName(owner?.name ?? null, owner?.email ?? null) },
    members: await membersOf(chat.id, role === "owner"),
    messages: await messagesOf(chat.id),
    link: role === "owner" && chat.link_token ? decrypt(chat.link_token, linkContext(chat.id)) : null,
    linkOn: !!chat.link_hash,
    updatedAt: chat.updated_at,
  };
}

/** Shares a chat: copies its title and messages to the server, with you as its owner. */
export async function createShared(user: UserRow, input: { title?: unknown; messages?: unknown; project?: unknown }, client: Client): Promise<SharedChatDetail> {
  // A share can be opened by anyone with its link, so it waits for a confirmed address where the server can confirm one
  // (docs/product/mail.md#confirming-the-address): a throwaway account can't publish pages under someone else's email.
  if (mailEnabled() && user.email_verified_at === null) {
    throw new AccountError(errorText("sharing.confirmEmail"), 403);
  }
  const raw = Array.isArray(input.messages) ? input.messages : [];
  if (raw.length > SHARE_LIMITS.messagesPerChat) throw new AccountError(errorText("sharing.chatTooLong"), 413);
  const messages = raw.map(cleanMessage);
  const id = newId("shc");
  // Shared with a project (docs/product/sharing.md#shared-projects): its people are the chat's members.
  const project = typeof input.project === "string" && input.project ? input.project : null;
  return transaction(async () => {
    // The owner's row is locked so two shares at once can't both pass the limit.
    await run("SELECT id FROM users WHERE id = ? FOR UPDATE", user.id);
    const owned = await count("SELECT COUNT(*) AS n FROM shared_chats WHERE owner_id = ?", user.id);
    if (owned >= SHARE_LIMITS.chatsPerOwner) throw new AccountError(errorText("sharing.tooManyChats", { max: SHARE_LIMITS.chatsPerOwner }), 409);
    const now = Date.now();
    await run(
      "INSERT INTO shared_chats (id, owner_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
      id,
      user.id,
      encrypt(cleanTitle(input.title), titleContext(id)),
      now,
      now,
    );
    await run("INSERT INTO shared_members (chat_id, user_id, role, added_by, added_at) VALUES (?, ?, 'owner', ?, ?)", id, user.id, user.id, now);
    if (project) {
      const people = await projectPeople(project, user);
      await run("UPDATE shared_chats SET project_id = ? WHERE id = ?", project, id);
      for (const p of people) await run("INSERT INTO shared_members (chat_id, user_id, role, added_by, added_at) VALUES (?, ?, 'member', ?, ?)", id, p, user.id, now);
    }
    await upsert((await chatRow(id))!, user, messages);
    await audit("share.create", { actor: user.id, target: id, ip: client.ip });
    return detail((await chatRow(id))!, user, "owner");
  });
}

export async function getShared(chatId: string, user: UserRow): Promise<SharedChatDetail> {
  const { chat, role } = await access(chatId, user);
  return detail(chat, user, role);
}

/** Your shared chats (yours and the ones you were added to), newest first. Removed ones are left out. */
export async function listShared(user: UserRow): Promise<SharedChatSummary[]> {
  const rows = await all<ChatRow & { role: SharedRole; members: number; owner_name: string; owner_email: string }>(
    `SELECT c.*, m.role,
       (SELECT COUNT(*) FROM shared_members x WHERE x.chat_id = c.id) AS members,
       o.name AS owner_name, o.email AS owner_email
     FROM shared_members m JOIN shared_chats c ON c.id = m.chat_id JOIN users o ON o.id = c.owner_id
     WHERE m.user_id = ? AND c.status = 'active' ORDER BY c.updated_at DESC`,
    user.id,
  );
  return rows.map((r) => ({
    id: r.id,
    title: decrypt(r.title, titleContext(r.id)),
    role: r.role,
    owner: { id: r.owner_id, name: displayName(r.owner_name, r.owner_email) },
    members: r.members,
    link: !!r.link_hash,
    updatedAt: r.updated_at,
    project: r.project_id ?? null,
  }));
}

export async function renameShared(chatId: string, user: UserRow, title: unknown): Promise<string> {
  const chat = await ownerOnly(chatId, user);
  const t = cleanTitle(title);
  await run("UPDATE shared_chats SET title = ?, updated_at = ? WHERE id = ?", encrypt(t, titleContext(chat.id)), Date.now(), chat.id);
  publish(chat.id, { type: "chat", title: t });
  return t;
}

/** Stops sharing: deletes the chat and its messages from the server for everyone (the owner keeps their local copy). */
export async function deleteShared(chatId: string, user: UserRow, client: Client) {
  const chat = await ownerOnly(chatId, user);
  await run("DELETE FROM shared_chats WHERE id = ?", chat.id);
  await audit("share.delete", { actor: user.id, target: chat.id, ip: client.ip });
  publish(chat.id, { type: "removed", reason: "" });
}

// ---------------------------------------------------------------- members

/** The owner adds someone by the email of their account. */
export async function addMember(chatId: string, user: UserRow, email: unknown, client: Client): Promise<SharedMember[]> {
  const members = await transaction(async () => {
    const chat = await ownerOnly(chatId, user, true);
    const address = normalizeEmail(email);
    if (!address) throw new AccountError(errorText("sharing.enterEmail"));
    const target = await getUserByEmail(address);
    // The same answer for "no account" and "suspended": this must not tell who has an account.
    if (!target || target.status !== "active") throw new AccountError(errorText("sharing.noAccount"), 404);
    if (await roleOf(chat.id, target.id)) throw new AccountError(errorText("sharing.alreadyMember"), 409);
    const n = await count("SELECT COUNT(*) AS n FROM shared_members WHERE chat_id = ?", chat.id);
    if (n >= SHARE_LIMITS.members) throw new AccountError(errorText("sharing.tooManyMembers", { max: SHARE_LIMITS.members }), 409);
    await run("INSERT INTO shared_members (chat_id, user_id, role, added_by, added_at) VALUES (?, ?, 'member', ?, ?)", chat.id, target.id, user.id, Date.now());
    await audit("share.member_add", { actor: user.id, target: chat.id, ip: client.ip, detail: { member: target.id } });
    return membersOf(chat.id, true);
  });
  publish(chatId, { type: "members", members: members.length });
  return members;
}

/** The owner removes someone, or a member leaves (removes themselves). The owner can't leave: they stop sharing instead. */
export async function removeMember(chatId: string, user: UserRow, memberId: string, client: Client) {
  const left = await transaction(async () => {
    const { chat, role } = await access(chatId, user, true);
    if (memberId !== user.id && role !== "owner") throw new AccountError(errorText("sharing.removePeopleDenied"), 403);
    if (memberId === chat.owner_id) throw new AccountError(errorText("sharing.ownerCantLeave"), 409);
    if (!(await roleOf(chat.id, memberId))) throw new AccountError(errorText("sharing.notMember"), 404);
    await run("DELETE FROM shared_members WHERE chat_id = ? AND user_id = ?", chat.id, memberId);
    await audit(memberId === user.id ? "share.leave" : "share.member_remove", { actor: user.id, target: chat.id, ip: client.ip, detail: { member: memberId } });
    return count("SELECT COUNT(*) AS n FROM shared_members WHERE chat_id = ?", chat.id);
  });
  publish(chatId, { type: "members", members: left });
}

/** Is this account still in the chat (live connections check after every membership change)? */
export const isMember = async (chatId: string, userId: string) => {
  const chat = await chatRow(chatId);
  return !!chat && chat.status === "active" && !!(await roleOf(chatId, userId));
};

// ---------------------------------------------------------------- read-only links

/** Turns the read-only link on (a new unguessable token; an old link stops working) or off. */
export async function setLink(chatId: string, user: UserRow, on: boolean, client: Client): Promise<string | null> {
  const chat = await ownerOnly(chatId, user);
  const token = on ? newToken() : null;
  await run("UPDATE shared_chats SET link_hash = ?, link_token = ? WHERE id = ?", token && sha256(token), token && encrypt(token, linkContext(chat.id)), chat.id);
  await audit(on ? "share.link_on" : "share.link_off", { actor: user.id, target: chat.id, ip: client.ip });
  return token;
}

async function chatByToken(token: unknown): Promise<ChatRow | null> {
  if (typeof token !== "string" || token.length < 20 || token.length > 100) return null;
  const chat = await get<ChatRow>("SELECT * FROM shared_chats WHERE link_hash = ?", sha256(token));
  return chat && chat.status === "active" ? chat : null;
}

/** What a read-only link shows: the title and messages with first names only (no emails, no ids). */
export async function linkView(token: unknown): Promise<SharedLinkView> {
  const chat = await chatByToken(token);
  if (!chat) throw new AccountError(errorText("sharing.linkGone"), 404);
  return {
    title: decrypt(chat.title, titleContext(chat.id)),
    messages: (await messagesOf(chat.id)).map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        ...(m.attachments ? { attachments: m.attachments } : {}),
        ...(m.search ? { search: m.search } : {}),
        ...(m.codeRun ? { codeRun: m.codeRun } : {}),
        ...(m.createdAt ? { createdAt: m.createdAt } : {}),
        author: m.role === "user" && m.author.id ? m.author.name.split(" ")[0] : m.role === "user" ? "Member" : "Assistant",
      })),
    updatedAt: chat.updated_at,
  };
}

// ---------------------------------------------------------------- reports and moderation

interface ReportRow {
  id: string;
  chat_id: string | null;
  code_session_id: string | null;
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
 * with a read-only link can report through it (`token`), signed in or not. A Code session's link
 * (docs/product/sharing.md#code-session-links) is reported whole, through its token.
 */
export async function createReport(
  input: { chatId?: unknown; token?: unknown; messageId?: unknown; reason?: unknown; details?: unknown },
  reporter: UserRow | null,
  client: Client,
): Promise<string> {
  const reason = isReportReason(input.reason) ? input.reason : null;
  if (!reason) throw new AccountError(errorText("sharing.pickReason"));
  const details = typeof input.details === "string" ? input.details.trim().slice(0, 2000) : "";
  let chat: ChatRow | null = null;
  if (input.token !== undefined) {
    const code = await codeShareByToken(input.token);
    if (code) return reportCodeShare(code, reason, details, reporter, client);
    chat = await chatByToken(input.token);
  }
  else if (reporter && typeof input.chatId === "string") chat = (await access(input.chatId, reporter)).chat;
  if (!chat) throw new AccountError(errorText("sharing.cantReport"), 404);
  const messageId = typeof input.messageId === "string" ? input.messageId : null;
  // A copy of what was reported, so the report still makes sense after the chat changes or goes.
  const list = await messagesOf(chat.id);
  const at = messageId ? list.findIndex((m) => m.id === messageId) : -1;
  if (messageId && at < 0) throw new AccountError(errorText("sharing.noSuchMessage"), 404);
  const picked = at >= 0 ? list.slice(Math.max(0, at - 2), at + 1) : list.slice(-6);
  const snapshot = picked.map((m) => ({ author: m.role === "user" ? m.author.name : "Assistant", role: m.role, content: m.content.slice(0, 4000) }));
  const id = newId("rep");
  await run(
    `INSERT INTO reports (id, chat_id, message_id, reporter_id, reporter_ip, reason, details, snapshot, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    chat.id,
    messageId,
    reporter?.id ?? null,
    client.ip,
    reason,
    details,
    encrypt(JSON.stringify(snapshot), reportContext(id)),
    Date.now(),
  );
  await audit("share.report", { actor: reporter?.id ?? null, target: chat.id, ip: client.ip, detail: { report: id, reason } });
  return id;
}

/** A report about a shared Code session: the whole link, with the last few messages as the snapshot. */
async function reportCodeShare(
  code: NonNullable<Awaited<ReturnType<typeof codeShareByToken>>>,
  reason: ReportReason,
  details: string,
  reporter: UserRow | null,
  client: Client,
): Promise<string> {
  const snapshot = code.content.items
    .flatMap((it) => (it.kind === "user" && !it.auto ? [{ author: "Owner", role: "user", content: it.text.slice(0, 4000) }] : it.kind === "assistant" && it.text ? [{ author: "Assistant", role: "assistant", content: it.text.slice(0, 4000) }] : []))
    .slice(-6);
  const id = newId("rep");
  await run(
    `INSERT INTO reports (id, code_session_id, reporter_id, reporter_ip, reason, details, snapshot, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    code.id,
    reporter?.id ?? null,
    client.ip,
    reason,
    details,
    encrypt(JSON.stringify(snapshot), reportContext(id)),
    Date.now(),
  );
  await audit("share.report", { actor: reporter?.id ?? null, target: code.id, ip: client.ip, detail: { report: id, reason } });
  return id;
}

export async function listReports(status: unknown = "open"): Promise<Report[]> {
  const s = status === "resolved" || status === "dismissed" || status === "all" ? status : "open";
  const rows = await all<ReportRow>(
    `SELECT * FROM reports ${s === "all" ? "" : "WHERE status = ?"} ORDER BY created_at DESC LIMIT 200`,
    ...(s === "all" ? [] : [s]),
  );
  const out: Report[] = [];
  for (const r of rows) {
    const chat = r.chat_id ? await chatRow(r.chat_id) : undefined;
    const code = r.code_session_id ? await codeShareTitle(r.code_session_id) : null;
    const owner = chat ? await getUser(chat.owner_id) : code ? await getUser(code.owner) : undefined;
    const reporter = r.reporter_id ? await getUser(r.reporter_id) : undefined;
    out.push({
      id: r.id,
      kind: r.code_session_id ? "code" : "chat",
      chatId: r.chat_id ?? r.code_session_id,
      chatTitle: chat ? decrypt(chat.title, titleContext(chat.id)) : code ? code.title : "(deleted chat)",
      chatStatus: chat ? chat.status : code ? code.status : "gone",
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
    });
  }
  return out;
}

/** Removes a chat for everyone (an admin takedown): its messages and members go; a stub keeps the reason. */
export async function adminRemoveChat(chatId: string, admin: UserRow, reason: string, client: Client) {
  await transaction(async () => {
    if (!(await chatRow(chatId, true))) throw new AccountError(errorText("sharing.noSuchChat"), 404);
    await run("DELETE FROM shared_messages WHERE chat_id = ?", chatId);
    await run("DELETE FROM shared_members WHERE chat_id = ? AND role = 'member'", chatId);
    await run(
      "UPDATE shared_chats SET status = 'removed', removed_reason = ?, link_hash = NULL, link_token = NULL, updated_at = ? WHERE id = ?",
      reason.slice(0, 300),
      Date.now(),
      chatId,
    );
    await audit("admin.shared_chat_remove", { actor: admin.id, target: chatId, ip: client.ip, detail: { reason } });
  });
  publish(chatId, { type: "removed", reason });
}

/** Closes a report: dismiss it, or act on it (remove the message, or the whole chat). */
export async function resolveReport(id: string, admin: UserRow, action: unknown, note: unknown, client: Client) {
  const r = await get<ReportRow>("SELECT * FROM reports WHERE id = ?", id);
  if (!r) throw new AccountError(errorText("sharing.noSuchReport"), 404);
  if (r.status !== "open") throw new AccountError(errorText("sharing.reportClosed"), 409);
  const a = action as ReportAction;
  if (a !== "dismiss" && a !== "remove_message" && a !== "remove_chat") throw new AccountError("Unknown action.");
  const text = typeof note === "string" ? note.trim().slice(0, 300) : "";
  if (a === "remove_message") {
    if (!r.chat_id || !r.message_id) throw new AccountError(errorText("sharing.reportWholeChat"));
    await deleteMessage(r.chat_id, admin, r.message_id, { admin: true, client });
  } else if (a === "remove_chat" && r.code_session_id) {
    await adminRemoveCodeShare(r.code_session_id, admin, text || reportReasonLabel(r.reason), client);
  } else if (a === "remove_chat") {
    if (!r.chat_id) throw new AccountError(errorText("sharing.chatGone"), 409);
    await adminRemoveChat(r.chat_id, admin, text || reportReasonLabel(r.reason), client);
  }
  const status: ReportStatus = a === "dismiss" ? "dismissed" : "resolved";
  // Acting on one report closes the other open reports about the same thing.
  const same =
    a === "remove_chat" && r.code_session_id
      ? await all<{ id: string }>("SELECT id FROM reports WHERE code_session_id = ? AND status = 'open'", r.code_session_id)
      : a === "remove_chat"
      ? await all<{ id: string }>("SELECT id FROM reports WHERE chat_id = ? AND status = 'open'", r.chat_id)
      : a === "remove_message"
        ? await all<{ id: string }>("SELECT id FROM reports WHERE chat_id = ? AND message_id = ? AND status = 'open'", r.chat_id, r.message_id)
        : [{ id }];
  const resolution = `${a}${text ? `: ${text}` : ""}`;
  for (const { id: rid } of same) {
    await run("UPDATE reports SET status = ?, resolution = ?, resolved_by = ?, resolved_at = ? WHERE id = ?", status, resolution, admin.id, Date.now(), rid);
  }
  await audit("admin.report_resolve", { actor: admin.id, target: r.chat_id ?? r.code_session_id, ip: client.ip, detail: { report: id, action: a } });
}

