/** The side panel's chats as this browser keeps them (chrome.storage.local), and as the app's own chats for a backup. */

import type { ChatMessage, Conversation } from "@/types/chat";

import type { Chat } from "./panel-machine";

export const CHATS_KEY = "chats";

export async function savedChats(): Promise<Chat[]> {
  return (((await chrome.storage.local.get(CHATS_KEY))[CHATS_KEY] as Chat[]) ?? []).sort((a, b) => b.updated - a.updated);
}

/** A chat as the app's messages: what was asked (with its pictures) and the replies, no tool steps. */
export function chatMessages(c: Chat): ChatMessage[] {
  return c.items.flatMap((it, i): ChatMessage[] => {
    if (it.kind === "user")
      return [{ id: `${c.id}-${i}`, role: "user", content: it.text, attachments: (it.images ?? []).map((dataUrl, j) => ({ id: `${c.id}-${i}-${j}`, name: `image-${j + 1}`, size: dataUrl.length, kind: "image" as const, text: "", truncated: false, dataUrl })) }];
    return it.kind === "reply" && it.text.trim() ? [{ id: `${c.id}-${i}`, role: "assistant", content: it.text }] : [];
  });
}

/** The chats as the app's Import chats reads them (web/src/lib/chat/chat-export.ts `backupJson`). */
export const asConversations = (chats: readonly Chat[]): Conversation[] => chats.map((c) => ({ id: c.id, title: c.title, messages: chatMessages(c), updatedAt: c.updated }));
