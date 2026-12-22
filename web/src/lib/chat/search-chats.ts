import type { Conversation } from "@/types/chat";

export interface ChatHit {
  chat: Conversation;
  /** Text around the first match in a message, or null when only the title matched. */
  snippet: { before: string; match: string; after: string } | null;
}

const MAX_RESULTS = 50;

/** Case-insensitive search over chat titles and message text (all local, in this browser). */
export function searchChats(conversations: Conversation[], query: string): ChatHit[] {
  const q = query.trim().toLowerCase();
  const chats = conversations.filter((c) => c.messages.length > 0);
  if (!q) return chats.slice(0, MAX_RESULTS).map((chat) => ({ chat, snippet: null }));
  const hits: ChatHit[] = [];
  for (const chat of chats) {
    let snippet: ChatHit["snippet"] = null;
    for (const m of chat.messages) {
      const i = m.content.toLowerCase().indexOf(q);
      if (i < 0) continue;
      const start = Math.max(0, i - 40);
      snippet = {
        before: (start > 0 ? "…" : "") + m.content.slice(start, i).replace(/\s+/g, " "),
        match: m.content.slice(i, i + q.length),
        after: m.content.slice(i + q.length, i + q.length + 80).replace(/\s+/g, " "),
      };
      break;
    }
    if (snippet || chat.title.toLowerCase().includes(q)) hits.push({ chat, snippet });
    if (hits.length >= MAX_RESULTS) break;
  }
  return hits;
}
