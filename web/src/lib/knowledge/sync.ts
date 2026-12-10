/**
 * The texts of knowledge bases kept in the account (docs/product/sync.md#knowledge-bases). A base's list of documents
 * syncs like a project (lib/sync/client.ts); its texts, which can be megabytes and never change under their id, go up
 * once and come down once, by id, next to it.
 */

import { api } from "@/lib/accounts/client";
import { TEXTS_KEY } from "@/lib/sync/client";
import { MAX_TEXT_IDS, type PushResponse, type SyncItem, type TextsResponse } from "@/lib/sync/types";
import type { KnowledgeBase } from "@/types/chat";

import { sourceIds } from "./knowledge";
import { getText, putText, textIds } from "./store";

/** Most characters of text in one push. */
const PUSH_CHARS = 4_000_000;
const PUSH_ITEMS = 400;

interface Uploaded {
  userId: string;
  /** Texts this browser knows are in the account. */
  ids: string[];
}

function load(userId: string): Set<string> {
  try {
    const saved = JSON.parse(window.localStorage.getItem(TEXTS_KEY) ?? "null") as Uploaded | null;
    return new Set(saved?.userId === userId ? saved.ids : []);
  } catch {
    return new Set();
  }
}

function save(userId: string, ids: Set<string>): void {
  try {
    window.localStorage.setItem(TEXTS_KEY, JSON.stringify({ userId, ids: [...ids] } satisfies Uploaded));
  } catch {
    // Storage full or blocked: the texts are sent again next time, which changes nothing.
  }
}

const push = (changes: SyncItem[]) => api<PushResponse>("/api/sync", { body: { changes } });

/**
 * Sends the texts the account lacks, deletes those no synced base has any more, and fetches those this device lacks.
 * Returns how many are still missing here (another device is sending them). Throws when the account can't be reached
 * or refuses them (its storage is full).
 */
export async function syncTexts(userId: string, bases: KnowledgeBase[]): Promise<{ missing: number }> {
  const wanted = sourceIds(bases.filter((b) => b.sync));
  const uploaded = load(userId);
  const here = await textIds();

  const gone = [...uploaded].filter((id) => !wanted.has(id));
  for (let i = 0; i < gone.length; i += PUSH_ITEMS) {
    const ids = gone.slice(i, i + PUSH_ITEMS);
    await push(ids.map((id) => ({ kind: "knowledge-text", id, stamp: Date.now(), deleted: true })));
    ids.forEach((id) => uploaded.delete(id));
    save(userId, uploaded);
  }

  let batch: SyncItem[] = [];
  let size = 0;
  const flush = async () => {
    if (!batch.length) return;
    await push(batch);
    batch.forEach((c) => uploaded.add(c.id));
    save(userId, uploaded);
    batch = [];
    size = 0;
  };
  for (const id of wanted) {
    if (uploaded.has(id) || !here.has(id)) continue;
    const text = await getText(id);
    if (text === null) continue;
    if (size + text.length > PUSH_CHARS || batch.length >= PUSH_ITEMS) await flush();
    batch.push({ kind: "knowledge-text", id, stamp: Date.now(), data: { text } });
    size += text.length;
  }
  await flush();

  let ask = [...wanted].filter((id) => !here.has(id));
  let missing = 0;
  while (ask.length) {
    const ids = ask.slice(0, MAX_TEXT_IDS);
    const { texts, left } = await api<TextsResponse>(`/api/sync?texts=${ids.join(",")}`);
    for (const t of texts) {
      await putText(t.id, t.text);
      uploaded.add(t.id);
    }
    save(userId, uploaded);
    missing += ids.length - texts.length - left.length;
    ask = [...left, ...ask.slice(MAX_TEXT_IDS)];
    // Nothing sent though it was named as left: a server that can't, so don't ask forever.
    if (!texts.length && left.length) return { missing: missing + ask.length };
  }
  return { missing };
}
