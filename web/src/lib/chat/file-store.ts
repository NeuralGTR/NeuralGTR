/**
 * The full text of big attached documents, kept in this browser (IndexedDB) by attachment id.
 *
 * A message keeps only the first `MAX_CHARS_PER_FILE` characters of a document (saved chats live
 * in localStorage, which holds a few MB in all). The whole text is kept here instead, so document
 * search (lib/chat/retrieval.ts) can look through all of a 6 MB chat export, not just its opening.
 * Attached videos are kept here too, as their `data:` URL (lib/chat/attachments.ts `withVideos`): a saved chat
 * holds only a video's name, size and length.
 * It never leaves the browser: it is not synced to the account or shared; other devices only
 * have the opening part (and no video). Texts of chats that are gone (deleted, private) are pruned on load.
 */

import type { ChatMessage, Conversation, Project } from "@/types/chat";

const DB = "neuralgtr-files";
const STORE = "texts";

/** This page's copy: works where IndexedDB is blocked (some private windows) and saves a read. */
const memory = new Map<string, string>();

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("no IndexedDB"));
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = fn(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

/** Keeps a document's full text. Never throws: without storage, the page's copy still works. */
export async function putFullText(id: string, text: string): Promise<void> {
  memory.set(id, text);
  await run("readwrite", (s) => s.put(text, id)).catch(() => undefined);
}

/** A document's full text, or null when this browser doesn't have it. */
export async function getFullText(id: string): Promise<string | null> {
  const hit = memory.get(id);
  if (hit !== undefined) return hit;
  const text = await run<unknown>("readonly", (s) => s.get(id)).catch(() => undefined);
  if (typeof text !== "string") return null;
  memory.set(id, text);
  return text;
}

/** The files saved chats and projects have, the other versions of an edited or regenerated message included. */
export function keptFiles(chats: Pick<Conversation, "messages">[], projects: Pick<Project, "files">[]): Set<string> {
  const keep = new Set(projects.flatMap((p) => p.files?.map((f) => f.id) ?? []));
  const see = (messages: ChatMessage[]): void => {
    for (const m of messages) {
      m.attachments?.forEach((a) => keep.add(a.id));
      if (m.codeRun?.media) keep.add(m.codeRun.media.id);
      m.branches?.tails.forEach(see);
    }
  };
  for (const c of chats) see(c.messages);
  return keep;
}

/** Drops the texts of attachments no longer in any saved chat or project. */
export async function pruneFullTexts(keep: Set<string>): Promise<void> {
  const ids = await run<IDBValidKey[]>("readonly", (s) => s.getAllKeys()).catch(() => [] as IDBValidKey[]);
  const gone = ids.filter((id) => typeof id === "string" && !keep.has(id) && !memory.has(id));
  for (const id of gone) await run("readwrite", (s) => s.delete(id)).catch(() => undefined);
}
