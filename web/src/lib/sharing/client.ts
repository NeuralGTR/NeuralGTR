import type { SharedSessionContent } from "@/lib/agent/session-share";
import { api } from "@/lib/accounts/client";
import type { ChatMessage, Conversation, SharedInfo } from "@/types/chat";

import { SHARED_MESSAGE_FIELDS, shareableField, type SharedChatDetail, type SharedChatSummary, type SharedCodeSession, type SharedMessage } from "./types";

/**
 * The browser side of shared chats (docs/product/sharing.md): calls to /api/shared and the pure merge
 * rules the live sync uses. Messages you wrote are yours to send; everyone else's come from the
 * server and replace what this browser had.
 */

/** A message as the server stores it: the shared fields only (no author, place or branches). */
export function pushable(m: ChatMessage): ChatMessage {
  const out: Record<string, unknown> = {};
  for (const k of SHARED_MESSAGE_FIELDS) if (m[k] !== undefined) out[k] = shareableField(k, m[k]);
  return out as unknown as ChatMessage;
}

/** Written in this browser by `meId` (a message with no author yet was just written here). */
export const isMine = (m: ChatMessage, meId: string) => !m.author || m.author.id === meId;

const bySeq = (a: ChatMessage, b: ChatMessage) => (a.seq ?? Infinity) - (b.seq ?? Infinity);

/**
 * Merges messages from the server into this browser's list. Your own messages keep their local
 * content (you may still be writing them) and only take the server's place and author; other
 * people's replace the local copy. With `full` (a complete load), messages the server no longer
 * has are dropped, except your own that were not sent yet.
 */
export function mergeMessages(local: ChatMessage[], remote: SharedMessage[], meId: string, full = false): ChatMessage[] {
  const incoming = new Map(remote.map((m) => [m.id, m]));
  const out: ChatMessage[] = [];
  const seen = new Set<string>();
  for (const m of local) {
    const r = incoming.get(m.id);
    seen.add(m.id);
    if (r) out.push(isMine(m, meId) && r.author.id === meId ? { ...m, author: r.author, seq: r.seq, updatedAt: r.updatedAt } : r);
    else if (!full || (isMine(m, meId) && m.seq === undefined)) out.push(m);
  }
  for (const r of remote) if (!seen.has(r.id)) out.push(r);
  // Stable sort: messages not on the server yet (no seq) stay last, in the order they were written.
  return out.sort(bySeq);
}

export const sharedInfo = (d: SharedChatDetail | SharedChatSummary): SharedInfo => ({
  id: d.id,
  role: d.role,
  members: Array.isArray(d.members) ? d.members.length : d.members,
  ownerName: d.owner.name,
  linkOn: "linkOn" in d ? d.linkOn : d.link,
});

/** A shared chat someone added you to, before its messages are loaded. */
export const stubConversation = (s: SharedChatSummary): Conversation => ({
  id: s.id,
  title: s.title,
  messages: [],
  updatedAt: s.updatedAt,
  named: true,
  shared: sharedInfo(s),
});

export const shareApi = {
  list: () => api<{ items: SharedChatSummary[] }>("/api/shared").then((r) => r.items),
  get: (id: string) => api<SharedChatDetail>(`/api/shared/${id}`),
  create: (title: string, messages: ChatMessage[], project?: string) =>
    api<SharedChatDetail>("/api/shared", { body: { title, messages: messages.map(pushable), ...(project ? { project } : {}) } }),
  put: (id: string, messages: ChatMessage[]) =>
    api<{ messages: SharedMessage[] }>(`/api/shared/${id}/messages`, { method: "PUT", body: { messages: messages.map(pushable) } }).then((r) => r.messages),
  removeMessage: (id: string, messageId: string) => api(`/api/shared/${id}/messages/${encodeURIComponent(messageId)}`, { method: "DELETE" }),
  update: (id: string, patch: { title?: string; link?: boolean }) => api<SharedChatDetail>(`/api/shared/${id}`, { method: "PATCH", body: patch }),
  stop: (id: string) => api(`/api/shared/${id}`, { method: "DELETE" }),
  addMember: (id: string, email: string) => api(`/api/shared/${id}/members`, { body: { email } }),
  removeMember: (id: string, userId: string) => api(`/api/shared/${id}/members/${encodeURIComponent(userId)}`, { method: "DELETE" }),
  report: (target: { chatId?: string; token?: string; messageId?: string }, reason: string, details: string) =>
    api("/api/reports", { body: { ...target, reason, details } }),
};

/** The full address of a read-only link. */
/** The read-only page's address: on the service the chat lives on (`base`, NeuralGTR Desktop's account server), else this site. */
export const shareUrl = (token: string, base?: string) => `${base || (typeof window === "undefined" ? "" : window.location.origin)}/share/${token}`;

/** Code sessions shared as links (docs/product/sharing.md#code-session-links). `source`: the session's id on this computer. */
export const codeShareApi = {
  find: (source: string) => api<{ items: SharedCodeSession[] }>(`/api/shared-sessions?source=${encodeURIComponent(source)}`).then((r) => r.items[0] ?? null),
  share: (source: string, session: SharedSessionContent) => api<SharedCodeSession>("/api/shared-sessions", { body: { source, session } }),
  newLink: (id: string) => api<SharedCodeSession>(`/api/shared-sessions/${encodeURIComponent(id)}`, { method: "PATCH", body: { link: true } }),
  remove: (id: string) => api(`/api/shared-sessions/${encodeURIComponent(id)}`, { method: "DELETE" }),
};
