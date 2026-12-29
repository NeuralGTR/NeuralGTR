/**
 * What a page keeps, in one SQLite file: `localStorage`, and the part of IndexedDB the app's stores use (a database of
 * stores with keys and values, no indexes). For the app's own code running without a page (page.ts).
 */

import type { DatabaseSync } from "node:sqlite";
import { deserialize, serialize } from "node:v8";

import { LOCAL_KEYS } from "@/lib/desktop/device-keys";

const { DatabaseSync: Database } = process.getBuiltinModule("node:sqlite");

/**
 * Provider and search keys are the host's to keep (lib/desktop/device-keys.ts): none is written here. A copy that an earlier
 * build wrote is read, and goes for good once the host has it.
 */
const UNSEALED: ReadonlySet<string> = new Set(Object.values(LOCAL_KEYS));

/** A chat being written is saved many times a second: the file hears of it this often at most. */
const FLUSH_MS = 300;
/** How long after a save that failed the next one is tried. */
const RETRY_MS = 5000;

/** The file's tables, made when they aren't there. */
export function openTables(file: string): DatabaseSync {
  const db: DatabaseSync = new Database(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS local (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT, WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS stores (db TEXT NOT NULL, store TEXT NOT NULL, key_path TEXT, PRIMARY KEY (db, store)) STRICT, WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS records (db TEXT NOT NULL, store TEXT NOT NULL, key TEXT NOT NULL, value BLOB NOT NULL, PRIMARY KEY (db, store, key)) STRICT;
  `);
  return db;
}

/** A record as its store reads it. */
export const packRecord = (value: unknown): Uint8Array => serialize(value);

/** `heard` is told why what changed can't be saved, once, and null when it is saved again. */
export function openStorage(file: string, heard: (error: string | null) => void = () => undefined) {
  const db = openTables(file);
  const local = keptLocally(db, heard);
  return {
    local: local.storage,
    indexedDB: indexedIn(db),
    /** Writes what is waiting, and closes the file. */
    close() {
      local.flush();
      local.wipe();
      db.close();
    },
  };
}

/** `Storage` over a map; `changed` hears each key that changes. */
export function storageOver(kept: Map<string, string>, changed: (key: string) => void = () => undefined): Storage {
  return {
    get length() {
      return kept.size;
    },
    key: (i) => [...kept.keys()][i] ?? null,
    getItem: (key) => kept.get(String(key)) ?? null,
    setItem(key, value) {
      if (kept.get(String(key)) === String(value)) return;
      kept.set(String(key), String(value));
      changed(String(key));
    },
    removeItem(key) {
      if (kept.delete(String(key))) changed(String(key));
    },
    clear() {
      const keys = [...kept.keys()];
      kept.clear();
      keys.forEach(changed);
    },
  };
}

function keptLocally(db: DatabaseSync, heard: (error: string | null) => void) {
  const kept = new Map(db.prepare("SELECT key, value FROM local").all().map((r) => [String(r.key), String(r.value)]));
  const put = db.prepare("INSERT INTO local (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value");
  const drop = db.prepare("DELETE FROM local WHERE key = ?");
  const waiting = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let traces = false;
  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (!waiting.size) return;
    const secret = [...waiting].some((key) => UNSEALED.has(key));
    // What is deleted is overwritten too, which SQLite otherwise leaves for later.
    if (secret) db.exec("PRAGMA secure_delete = ON");
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const key of waiting) {
        const value = kept.get(key);
        if (value === undefined || UNSEALED.has(key)) drop.run(key);
        else put.run(key, value);
      }
      db.exec("COMMIT");
      waiting.clear();
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    } finally {
      if (secret) db.exec("PRAGMA secure_delete = OFF");
    }
    traces ||= secret;
  };
  /** Empties the log beside the file, which still has what was deleted. Not while something else reads there: then it is tried again. */
  const wipe = () => {
    if (!traces) return true;
    // It doesn't wait for the other: the chats would stand still.
    db.exec("PRAGMA busy_timeout = 0");
    try {
      traces = db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get()?.busy !== 0;
    } finally {
      db.exec("PRAGMA busy_timeout = 5000");
    }
    return !traces;
  };
  let failing = false;
  /** A full disk or a locked file: said once, and what is waiting is tried again until it is saved. */
  const later = () => {
    try {
      flush();
      if (failing) heard(null);
      failing = false;
      if (!wipe()) timer = setTimeout(later, RETRY_MS);
    } catch (e) {
      timer = setTimeout(later, RETRY_MS);
      if (failing) return;
      failing = true;
      const why = e instanceof Error ? e.message : String(e);
      console.error(`Chats and settings couldn't be saved: ${why}`);
      heard(why);
    }
  };
  const storage = storageOver(kept, (key) => {
    waiting.add(key);
    timer ??= setTimeout(later, FLUSH_MS);
  });
  return { storage, flush, wipe };
}

/** A request that answers in a moment, as IndexedDB's do. */
function request<T>(work: () => T, done: (error: DOMException | null) => void = () => undefined): IDBRequest<T> {
  const req = { result: undefined, error: null, onsuccess: null, onerror: null } as unknown as { -readonly [K in keyof IDBRequest<T>]: IDBRequest<T>[K] };
  queueMicrotask(() => {
    try {
      req.result = work();
    } catch (e) {
      req.error = e instanceof DOMException ? e : new DOMException(e instanceof Error ? e.message : String(e), "UnknownError");
      req.onerror?.(new Event("error"));
      return done(req.error);
    }
    req.onsuccess?.(new Event("success"));
    done(null);
  });
  return req as IDBRequest<T>;
}

function indexedIn(db: DatabaseSync): IDBFactory {
  const sql = {
    stores: db.prepare("SELECT store, key_path FROM stores WHERE db = ?"),
    make: db.prepare("INSERT OR IGNORE INTO stores (db, store, key_path) VALUES (?, ?, ?)"),
    get: db.prepare("SELECT value FROM records WHERE db = ? AND store = ? AND key = ?"),
    all: db.prepare("SELECT value FROM records WHERE db = ? AND store = ? ORDER BY key"),
    keys: db.prepare("SELECT key FROM records WHERE db = ? AND store = ? ORDER BY key"),
    put: db.prepare("INSERT INTO records (db, store, key, value) VALUES (?, ?, ?, ?) ON CONFLICT (db, store, key) DO UPDATE SET value = excluded.value"),
    delete: db.prepare("DELETE FROM records WHERE db = ? AND store = ? AND key = ?"),
  };
  const read = (row: Record<string, unknown> | undefined): unknown => (row ? deserialize(row.value as Uint8Array) : undefined);

  function connection(name: string) {
    const paths = new Map(sql.stores.all(name).map((r) => [String(r.store), r.key_path === null ? null : String(r.key_path)]));
    const objectStore = (store: string, done?: (error: DOMException | null) => void) => {
      const path = paths.get(store);
      if (path === undefined) throw new DOMException(`No store called ${store}`, "NotFoundError");
      return {
        get: (key: string) => request(() => read(sql.get.get(name, store, key)), done),
        getAll: () => request(() => sql.all.all(name, store).map(read), done),
        getAllKeys: () => request(() => sql.keys.all(name, store).map((r) => r.key), done),
        put: (value: unknown, key?: string) =>
          request(() => {
            const at = path === null ? key : (value as Record<string, unknown>)[path];
            if (typeof at !== "string") throw new DOMException("Not a key", "DataError");
            sql.put.run(name, store, at, packRecord(value));
            return at;
          }, done),
        delete: (key: string) => request(() => void sql.delete.run(name, store, key), done),
      };
    };
    return {
      createObjectStore(store: string, options?: { keyPath?: string }) {
        const path = options?.keyPath ?? null;
        sql.make.run(name, store, path);
        paths.set(store, path);
        return objectStore(store);
      },
      /** Each write is on disk as its request is answered, so the transaction is over then. */
      transaction() {
        const tx = {
          error: null as DOMException | null,
          oncomplete: null as (() => void) | null,
          onabort: null as (() => void) | null,
          onerror: null as (() => void) | null,
          objectStore: (store: string) =>
            objectStore(store, (error) => {
              tx.error = error;
              if (!error) return tx.oncomplete?.();
              tx.onerror?.();
              tx.onabort?.();
            }),
        };
        return tx;
      },
      close: () => undefined,
      made: paths.size > 0,
    };
  }

  return {
    open(name: string) {
      const req = { result: undefined, error: null, onsuccess: null, onerror: null, onupgradeneeded: null } as unknown as Record<"onsuccess" | "onerror" | "onupgradeneeded", ((e: Event) => void) | null> & { result: unknown; error: unknown };
      queueMicrotask(() => {
        try {
          const made = connection(name);
          req.result = made;
          if (!made.made) req.onupgradeneeded?.(new Event("upgradeneeded"));
        } catch (e) {
          req.error = e;
          return req.onerror?.(new Event("error"));
        }
        req.onsuccess?.(new Event("success"));
      });
      return req;
    },
  } as unknown as IDBFactory;
}
