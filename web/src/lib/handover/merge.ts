/**
 * Adding what came from the Electron app to what the native app keeps (docs/product/desktop-core.md#from-the-electron-app),
 * before its chats start: one transaction on their file, so either all of it is there or nothing changed. What is here
 * stays as it is. Ids brought once are remembered: a second time adds only what is new, and what the user deleted here
 * since doesn't come back.
 */

import type { DatabaseSync } from "node:sqlite";

import { cleanSettings, currentDefaults, DEFAULT_SETTINGS } from "@/lib/chat/conversation-store";
import { LOCATION_ASK_KEY } from "@/lib/chat/location";
import { MAX_MEMORIES } from "@/lib/chat/memory";
import { MAX_BASES } from "@/lib/knowledge/knowledge";
import { SHORTCUTS_KEY } from "@/lib/shortcuts";
import { openTables, packRecord } from "@/lib/workspace/page/storage";

import { checks, FILE_STORES, fileChars, fileOf, isShared, ITEM_KINDS, MAX_FILE_CHARS, nameOf, unpackFile, type Item, type ItemKind, type Missed, type Setup } from "./items";

/** The look and Code's settings, for the page to take once it runs (preferences.ts). */
export const PREFERENCES_KEY = "neuralgtr.handover.v1";

const LISTS = {
  chats: { key: "neuralgtr.conversations.v1", most: Infinity },
  projects: { key: "neuralgtr.projects.v1", most: Infinity },
  memories: { key: "neuralgtr.memory.v1", most: MAX_MEMORIES },
  knowledge: { key: "neuralgtr.knowledge.v1", most: MAX_BASES },
} as const;
const SETTINGS_KEY = "neuralgtr.settings.v1";

export interface Merged {
  added: { kind: ItemKind; count: number }[];
  /** Here before, and left as they were. */
  already: { kind: ItemKind; count: number }[];
  missed: Missed[];
}

/** Nothing changed: `full` when the disk is. */
export class HandoverError extends Error {
  readonly why: "full" | "other";
  constructor(why: "full" | "other", cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.why = why;
  }
}

const SQLITE_FULL = 13;
const isFull = (e: unknown) => {
  const { errcode, code } = (e ?? {}) as { errcode?: number; code?: string };
  return (errcode !== undefined && (errcode & 0xff) === SQLITE_FULL) || code === "ENOSPC";
};
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** What is unset here comes from there: a setting that is still the default, and each of a list's or a record's own parts. */
export function mergeSettings(here: Record<string, unknown>, there: Record<string, unknown>): Record<string, unknown> {
  const mine = cleanSettings(currentDefaults(here)) as unknown as Record<string, unknown>;
  const theirs = cleanSettings(currentDefaults(there)) as unknown as Record<string, unknown>;
  const defaults = cleanSettings({}) as unknown as Record<string, unknown>;
  const out = { ...mine };
  for (const key of Object.keys({ ...DEFAULT_SETTINGS, ...defaults })) {
    const [a, b] = [mine[key], theirs[key]];
    if (b === undefined) continue;
    if (Array.isArray(a) && Array.isArray(b)) {
      const idOf = (x: unknown) => (isObj(x) && typeof x.id === "string" ? x.id : JSON.stringify(x));
      const known = new Set(a.map(idOf));
      out[key] = [...a, ...b.filter((x) => !known.has(idOf(x)))];
    } else if (isObj(a) && isObj(b)) out[key] = { ...b, ...a };
    else if (same(a, defaults[key])) out[key] = b;
  }
  return out;
}

/** `items` come one at a time, as they are read from where they were put down. */
export async function mergeHandover(file: string, items: AsyncIterable<Item> | Iterable<Item>): Promise<Merged> {
  const db = openTables(file);
  try {
    db.exec("CREATE TABLE IF NOT EXISTS taken (kind TEXT NOT NULL, id TEXT NOT NULL, PRIMARY KEY (kind, id)) STRICT, WITHOUT ROWID");
    db.exec("BEGIN IMMEDIATE");
    try {
      const done = await add(db, items);
      db.exec("COMMIT");
      return done;
    } catch (e) {
      // SQLite ends a transaction itself on some errors, a full disk among them.
      if (db.isTransaction) db.exec("ROLLBACK");
      throw e;
    }
  } catch (e) {
    throw new HandoverError(isFull(e) ? "full" : "other", e);
  } finally {
    db.close();
  }
}

async function add(db: DatabaseSync, items: AsyncIterable<Item> | Iterable<Item>): Promise<Merged> {
  const sql = {
    local: db.prepare("SELECT value FROM local WHERE key = ?"),
    keep: db.prepare("INSERT INTO local (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value"),
    wasTaken: db.prepare("SELECT 1 FROM taken WHERE kind = ? AND id = ?"),
    take: db.prepare("INSERT OR IGNORE INTO taken (kind, id) VALUES (?, ?)"),
    has: db.prepare("SELECT 1 FROM records WHERE db = ? AND store = ? AND key = ?"),
    record: db.prepare("INSERT INTO records (db, store, key, value) VALUES (?, ?, ?, ?)"),
  };
  const saved = (key: string): unknown => {
    const row = sql.local.get(key);
    if (!row) return undefined;
    try {
      return JSON.parse(String(row.value));
    } catch {
      return undefined;
    }
  };
  const save = (key: string, value: unknown) => void sql.keep.run(key, JSON.stringify(value));

  const added = new Map<ItemKind, number>();
  const already = new Map<ItemKind, number>();
  const missed: Missed[] = [];
  const count = (m: Map<ItemKind, number>, kind: ItemKind) => m.set(kind, (m.get(kind) ?? 0) + 1);

  type ListKind = keyof typeof LISTS;
  const lists = new Map<ListKind, { all: unknown[]; ids: Set<string>; grew: boolean }>();
  const listOf = (kind: ListKind) => {
    let l = lists.get(kind);
    if (!l) {
      const v = saved(LISTS[kind].key);
      const all = Array.isArray(v) ? (v as unknown[]) : [];
      l = { all, ids: new Set(all.map((x) => (isObj(x) ? String(x.id) : ""))), grew: false };
      lists.set(kind, l);
    }
    return l;
  };

  for await (const { kind, id, value } of items) {
    if (kind === "settings") {
      if (id === "setup" && isObj(value)) takeSetup(value as unknown as Partial<Setup>);
      else missed.push({ kind, why: "unreadable" });
      continue;
    }
    if (kind === "files") {
      const at = fileOf(id);
      const unpacked = at && unpackFile(at.store, value);
      if (!at || unpacked === null) missed.push({ kind, why: "unreadable" });
      else if (fileChars(value) > MAX_FILE_CHARS) missed.push({ kind, why: "tooLarge" });
      else {
        const { db: name, store } = FILE_STORES[at.store];
        if (sql.has.get(name, store, at.id)) count(already, kind);
        else {
          // One whose chat was deleted here is dropped at the next start, as any file no chat has.
          sql.record.run(name, store, at.id, packRecord(unpacked));
          count(added, kind);
        }
      }
      continue;
    }
    if (!Object.hasOwn(LISTS, kind) || !checks[kind](value) || value.id !== id) {
      missed.push({ kind, name: nameOf(value), why: "unreadable" });
      continue;
    }
    if (isShared(kind, value)) {
      missed.push({ kind, name: nameOf(value), why: "shared" });
      continue;
    }
    const list = listOf(kind);
    if (list.ids.has(id)) count(already, kind);
    else if (sql.wasTaken.get(kind, id)) continue;
    else if (list.all.length >= LISTS[kind].most) {
      missed.push({ kind, name: nameOf(value), why: "full" });
      continue;
    } else {
      list.all.push(value);
      list.ids.add(id);
      list.grew = true;
      count(added, kind);
    }
    sql.take.run(kind, id);
  }

  function takeSetup(s: Partial<Setup>): void {
    let changed = false;
    const put = (key: string, value: string) => {
      if (sql.local.get(key)?.value === value) return;
      sql.keep.run(key, value);
      changed = true;
    };
    if (isObj(s.chat)) {
      const here = saved(SETTINGS_KEY);
      const own = isObj(here) ? here : {};
      // As the app itself reads them: an older form of the same settings is no change.
      const next = mergeSettings(own, s.chat);
      if (!same(next, mergeSettings(own, {}))) put(SETTINGS_KEY, JSON.stringify(next));
    }
    if (isObj(s.shortcuts)) {
      const own = Object.entries(s.shortcuts).filter(([, keys]) => keys === null || (typeof keys === "string" && keys.length <= 100));
      const here = saved(SHORTCUTS_KEY);
      const mine = isObj(here) ? here : {};
      if (own.some(([id]) => !(id in mine))) put(SHORTCUTS_KEY, JSON.stringify({ ...Object.fromEntries(own), ...mine }));
    }
    // Kept as the word itself, not as JSON.
    if (s.noPlace === true) put(LOCATION_ASK_KEY, "never");
    if (isObj(s.preferences) && !sql.wasTaken.get("settings", "preferences")) {
      put(PREFERENCES_KEY, JSON.stringify(s.preferences));
      sql.take.run("settings", "preferences");
    }
    if (changed) count(added, "settings");
  }

  for (const [kind, l] of lists) if (l.grew) save(LISTS[kind].key, l.all);
  const counts = (m: Map<ItemKind, number>) => ITEM_KINDS.flatMap((kind) => (m.has(kind) ? [{ kind, count: m.get(kind)! }] : []));
  return { added: counts(added), already: counts(already), missed };
}

/** What needn't be sent: the large values that are here. */
export function filesHere(file: string): Set<string> {
  const db = openTables(file);
  try {
    const keys = db.prepare("SELECT key FROM records WHERE db = ? AND store = ?");
    return new Set(Object.entries(FILE_STORES).flatMap(([name, at]) => keys.all(at.db, at.store).map((r) => `${name}/${String(r.key)}`)));
  } finally {
    db.close();
  }
}
