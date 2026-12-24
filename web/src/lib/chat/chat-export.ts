import type { Conversation } from "@/types/chat";
import { translator } from "@/lib/i18n/core";

const BACKUP_KIND = "neuralgtr-chats";
const BACKUP_VERSION = 1;

/** Saves `content` as a file through the browser's normal download flow. */
export function downloadFile(filename: string, content: string, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** A filesystem-safe name from a chat title. */
export function fileSlug(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "chat"
  );
}

/** One chat as readable Markdown (attachments listed by name, not inlined). */
export function conversationToMarkdown(c: Conversation): string {
  const parts = [`# ${c.title}`, ""];
  for (const m of c.messages) {
    if (m.role === "system") continue;
    // Shared chats name who wrote each message; a private copy is "You" and "GTR".
    parts.push(`## ${m.role === "user" ? (c.shared && m.author ? m.author.name : "You") : "Assistant"}`, "");
    if (m.attachments?.length) parts.push(...m.attachments.map((a) => `- Attachment: ${a.name}`), "");
    parts.push(m.content, "");
  }
  return parts.join("\n").trimEnd() + "\n";
}

/** All chats as a JSON backup that `parseBackup` can read back. */
export function backupJson(conversations: Conversation[]): string {
  return JSON.stringify(
    { kind: BACKUP_KIND, version: BACKUP_VERSION, exportedAt: new Date().toISOString(), conversations },
    null,
    2,
  );
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

export function isConversation(v: unknown): v is Conversation {
  return (
    isObj(v) &&
    typeof v.id === "string" &&
    typeof v.title === "string" &&
    typeof v.updatedAt === "number" &&
    Array.isArray(v.messages) &&
    v.messages.every(
      (m) =>
        isObj(m) &&
        typeof m.id === "string" &&
        typeof m.content === "string" &&
        (m.role === "user" || m.role === "assistant" || m.role === "system"),
    )
  );
}

/** Reads a backup file (or a bare array of chats). Throws a readable error if it is not one. */
export function parseBackup(text: string): Conversation[] {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(translator("chat")("backup.notJson"));
  }
  const list = Array.isArray(data) ? data : isObj(data) && data.kind === BACKUP_KIND ? data.conversations : null;
  if (!Array.isArray(list)) throw new Error(translator("chat")("backup.notBackup"));
  const valid = list.filter(isConversation);
  if (!valid.length && list.length) throw new Error(translator("chat")("backup.noChats"));
  return valid;
}
