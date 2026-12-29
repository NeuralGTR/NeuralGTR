/**
 * Reading what this window keeps, to bring it to the native app (docs/product/desktop-core.md#from-the-electron-app).
 * Only reads: nothing here is changed, and a store that was never used isn't made. Keys, sign-ins, pairings and what
 * sync remembers are never read (`STAYS`).
 */

import { loadSettings } from "@/lib/chat/conversation-store";
import { LOCATION_ASK_KEY } from "@/lib/chat/location";
import { savedShortcuts } from "@/lib/shortcuts";
import { readPreferences } from "@/lib/sync/preferences";

import { FILE_STORES, MAX_FILE_CHARS, checks, fileChars, fileId, isBlank, isShared, nameOf, packFile, type FileStore, type Item, type ItemKind, type Missed, type Setup } from "./items";

const LISTS = {
  projects: "neuralgtr.projects.v1",
  knowledge: "neuralgtr.knowledge.v1",
  memories: "neuralgtr.memory.v1",
  chats: "neuralgtr.conversations.v1",
} as const;

/** A list as it is saved, or null when it can't be read. */
function list(key: string): unknown[] | null {
  try {
    const v: unknown = JSON.parse(window.localStorage.getItem(key) ?? "[]");
    return Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

/** The database, or null when this window never made it. */
function open(name: string): Promise<IDBDatabase | null> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name);
    let none = false;
    req.onupgradeneeded = () => {
      none = true;
      req.transaction?.abort();
    };
    req.onsuccess = () => resolve(none ? null : req.result);
    req.onerror = () => (none ? resolve(null) : reject(req.error));
  });
}

const answer = <T>(req: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

async function fileKeys(store: FileStore): Promise<string[]> {
  const at = FILE_STORES[store];
  const db = await open(at.db);
  if (!db) return [];
  try {
    return (await answer(db.transaction(at.store, "readonly").objectStore(at.store).getAllKeys())).filter((k): k is string => typeof k === "string");
  } finally {
    db.close();
  }
}

function setup(): Setup {
  let shortcuts: Setup["shortcuts"] = {};
  try {
    const v: unknown = JSON.parse(savedShortcuts());
    if (v && typeof v === "object" && !Array.isArray(v)) shortcuts = v as Setup["shortcuts"];
  } catch {
    // Unreadable shortcuts are the defaults, here too.
  }
  return { chat: loadSettings(), preferences: readPreferences(), shortcuts, noPlace: window.localStorage.getItem(LOCATION_ASK_KEY) === "never" };
}

const STORES = Object.keys(FILE_STORES) as FileStore[];

/** How many there are of each. */
export async function planHandover(): Promise<Record<ItemKind, number>> {
  const count = (key: string) => list(key)?.length ?? 0;
  let files = 0;
  for (const store of STORES) files += (await fileKeys(store).catch(() => [])).length;
  const chats = (list(LISTS.chats) ?? []).filter((c) => !isShared("chats", c) && !isBlank("chats", c)).length;
  return { chats, projects: count(LISTS.projects), memories: count(LISTS.memories), knowledge: count(LISTS.knowledge), files, settings: 1 };
}

/**
 * Everything, one item at a time: the next is read only when it is asked for, so a slow reader never fills the memory.
 * `has` leaves out a large value the other app has. What can't be read is told to `missed`, and the rest goes on.
 */
export async function* readHandover(missed: (m: Missed) => void, has: (kind: ItemKind, id: string) => boolean | Promise<boolean> = () => false): AsyncGenerator<Item> {
  yield { kind: "settings", id: "setup", value: setup() };
  for (const [kind, key] of Object.entries(LISTS) as [keyof typeof LISTS, string][]) {
    const all = list(key);
    if (!all) missed({ kind, why: "unreadable" });
    for (const value of all ?? []) {
      if (isBlank(kind, value)) continue;
      if (isShared(kind, value)) missed({ kind, name: nameOf(value), why: "shared" });
      else if (checks[kind](value)) yield { kind, id: value.id, value };
      else missed({ kind, name: nameOf(value), why: "unreadable" });
    }
  }
  for (const store of STORES) {
    const at = FILE_STORES[store];
    let ids: string[];
    try {
      ids = await fileKeys(store);
    } catch {
      missed({ kind: "files", why: "unreadable" });
      continue;
    }
    if (!ids.length) continue;
    const db = await open(at.db);
    if (!db) continue;
    try {
      for (const own of ids) {
        const id = fileId(store, own);
        if (await has("files", id)) continue;
        let value: unknown = null;
        try {
          value = packFile(store, await answer(db.transaction(at.store, "readonly").objectStore(at.store).get(own)));
        } catch {
          // One that can't be read is told of below.
        }
        if (value === null) missed({ kind: "files", why: "unreadable" });
        else if (fileChars(value) > MAX_FILE_CHARS) missed({ kind: "files", why: "tooLarge" });
        else yield { kind: "files", id, value };
      }
    } finally {
      db.close();
    }
  }
}

/**
 * What this window keeps and doesn't hand over, and why. A key that is neither read above nor named here fails a test
 * (read.test.ts), so a new one is decided on.
 */
export const STAYS: Record<string, string> = {
  "neuralgtr.providers.v1": "keys",
  "neuralgtr.search-backend.v1": "keys",
  "neuralgtr.serve.token": "keys",
  "neuralgtr-anywhere": "paired computers, with their keys",
  "neuralgtr-phone": "paired phones, with their keys",
  "neuralgtr.code.remote": "a computer Code is connected to",
  "neuralgtr.sync.v1": "sync starts over and finds the same ids",
  "neuralgtr.knowledge-sync.v1": "sync starts over and finds the same ids",
  "neuralgtr.code-sessions.v1": "the account's copy, which sync brings",
  "neuralgtr-code": "sessions of before they were files, moved long ago",
  "neuralgtr.code.imported": "about those sessions",
  "neuralgtr.schedules.v1": "what was seen, by account",
  "neuralgtr.signupNudge": "a hint about signing up",
  "neuralgtr.welcome": "the native app has its own first start",
  "neuralgtr.setup": "the native app has its own first start",
  "neuralgtr-local-setup-dismissed": "a hint about local models",
  "neuralgtr.modelInvite": "a link being opened now",
  "neuralgtr.model-active": "when a local model last answered",
  "neuralgtr.model.pick": "the model picked in another window",
  "neuralgtr.location-skip": "for one visit only",
  "neuralgtr.sidebar": "how this window was left",
  "neuralgtr.code.open": "how this window was left",
  "neuralgtr.code.model": "how this window was left",
  "neuralgtr.skills.mine": "skills of the website; the desktop app's are files both apps read",
};
