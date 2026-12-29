/**
 * What moves from the Electron app's window into the native app (docs/product/desktop-core.md#from-the-electron-app):
 * each thing as an item with an id, read by read.ts and added by merge.ts. What comes in is checked here as a stranger's
 * backup is, since any program of the user could have sent it.
 */

import { isConversation } from "@/lib/chat/chat-export";
import type { Preferences } from "@/lib/sync/preferences";
import type { ChatSettings, Conversation, KnowledgeBase, Memory, Project } from "@/types/chat";

export const ITEM_KINDS = ["chats", "projects", "memories", "knowledge", "files", "settings"] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];

export interface Item {
  kind: ItemKind;
  /** Unique in its kind. Files say which store they are of: `files/…`, `outputs/…`, `texts/…` or `vectors/…`. */
  id: string;
  value: unknown;
}

export const WHYS = ["unreadable", "tooLarge", "full", "shared"] as const;
export type Why = (typeof WHYS)[number];
/** Something that couldn't be read or added. `name` is the user's own name for it, when it has one. */
export interface Missed {
  kind: ItemKind;
  name?: string;
  why: Why;
}

/** The stores of large values: their database, store, and the most characters one may have. */
export const FILE_STORES = {
  files: { db: "neuralgtr-files", store: "texts" },
  outputs: { db: "neuralgtr-outputs", store: "outputs" },
  texts: { db: "neuralgtr-knowledge", store: "texts" },
  vectors: { db: "neuralgtr-knowledge", store: "vectors" },
} as const;
export type FileStore = keyof typeof FILE_STORES;

/** One value may be this long: a made video of the largest size (lib/server/media.ts) as text, and some room. */
export const MAX_FILE_CHARS = 100_000_000;

export interface Setup {
  chat: Partial<ChatSettings>;
  /** Without what decides what runs unasked, which stays (lib/sync/preferences.ts). */
  preferences: Preferences;
  shortcuts: Record<string, unknown>;
  /** The user asked not to be asked for their place. */
  noPlace: boolean;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 300;
const named = (v: unknown): v is { id: string; name: string } => isObj(v) && isId(v.id) && typeof v.name === "string";

export const checks = {
  chats: (v: unknown): v is Conversation => isConversation(v) && isId(v.id) && !v.private,
  projects: (v: unknown): v is Project => named(v) && typeof (v as Partial<Project>).instructions === "string" && Array.isArray((v as Partial<Project>).files),
  memories: (v: unknown): v is Memory => isObj(v) && isId(v.id) && typeof v.text === "string",
  knowledge: (v: unknown): v is KnowledgeBase =>
    named(v) && Array.isArray((v as Partial<KnowledgeBase>).sources) && (v as KnowledgeBase).sources.every((s) => named(s) && typeof (s as { chars?: unknown }).chars === "number"),
};

/**
 * A chat shared with others stays: the user isn't signed in in the native app yet, where what they write in it would be
 * kept as theirs alone and go to everyone at the next sign-in. The account brings it back.
 */
export const isShared = (kind: ItemKind, v: unknown): boolean => kind === "chats" && isObj(v) && !!v.shared;

/** The chat kept ready for the next question, which no count or list shows: the other app has its own. */
export const isBlank = (kind: ItemKind, v: unknown): boolean => kind === "chats" && isObj(v) && Array.isArray(v.messages) && !v.messages.length;

/** What the user calls it, for naming one that couldn't move. */
export function nameOf(v: unknown): string | undefined {
  if (!isObj(v)) return undefined;
  const name = [v.title, v.name].find((n) => typeof n === "string" && n.trim());
  return typeof name === "string" ? name.trim().slice(0, 120) : undefined;
}

/** A file's id as it is in an item: its store, then its own. */
export const fileId = (store: FileStore, id: string) => `${store}/${id}`;
export function fileOf(id: string): { store: FileStore; id: string } | null {
  const at = id.indexOf("/");
  const store = id.slice(0, at);
  const own = id.slice(at + 1);
  return at > 0 && Object.hasOwn(FILE_STORES, store) && isId(own) ? { store: store as FileStore, id: own } : null;
}

/** A stored value as text and numbers only. Null when it isn't what its store keeps. */
export function packFile(store: FileStore, v: unknown): unknown {
  if (store === "files") return typeof v === "string" ? v : null;
  if (!isObj(v) || typeof v.at !== "number") return null;
  if (store === "outputs") return typeof v.text === "string" ? { text: v.text, at: v.at } : null;
  if (store === "texts") return typeof v.value === "string" ? { value: v.value, at: v.at } : null;
  if (!(v.value instanceof Float32Array)) return null;
  const bytes = new Uint8Array(v.value.buffer, v.value.byteOffset, v.value.byteLength);
  let text = "";
  // In parts: a call takes only so many arguments.
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { floats: btoa(text), at: v.at };
}

/** The value as its store keeps it, or null when it isn't one. */
export function unpackFile(store: FileStore, v: unknown): unknown {
  if (store !== "vectors") return packFile(store, v);
  if (!isObj(v) || typeof v.at !== "number" || typeof v.floats !== "string") return null;
  try {
    const bytes = Uint8Array.from(atob(v.floats), (c) => c.charCodeAt(0));
    return bytes.length % 4 ? null : { value: new Float32Array(bytes.buffer), at: v.at };
  } catch {
    return null;
  }
}

/** Its length as it is kept. */
export function fileChars(v: unknown): number {
  if (typeof v === "string") return v.length;
  if (!isObj(v)) return 0;
  return [v.text, v.value, v.floats].reduce((n: number, x) => n + (typeof x === "string" ? x.length : 0), 0);
}
