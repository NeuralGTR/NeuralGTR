/**
 * The documents' texts and their search vectors, kept in this browser (IndexedDB) by source id. A base's list of
 * sources is in localStorage (knowledge.ts). A text never changes under its id, so it is indexed once.
 */

const DB = "neuralgtr-knowledge";
const STORES = ["texts", "vectors"] as const;
type Store = (typeof STORES)[number];

interface Kept<T> {
  value: T;
  at: number;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("This browser has no storage for documents."));
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => STORES.forEach((s) => req.result.createObjectStore(s));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run<T>(store: Store, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const req = fn(tx.objectStore(store));
      // A write counts once its transaction is on disk (a full disk fails there, not at the request).
      if (mode === "readwrite") tx.oncomplete = () => resolve(req.result);
      else req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

const put = <T>(store: Store, id: string, value: T) => run(store, "readwrite", (s) => s.put({ value, at: Date.now() } satisfies Kept<T>, id));
const get = async <T>(store: Store, id: string): Promise<T | null> =>
  (await run<Kept<T> | undefined>(store, "readonly", (s) => s.get(id)).catch(() => undefined))?.value ?? null;

/** Saves a source's text. Rejects when it can't be kept: without its text a source is useless, so it isn't added. */
export const putText = (id: string, text: string) => put("texts", id, text).then(() => undefined);
export const getText = (id: string) => get<string>("texts", id);
/** The ids of every text on this device. */
export async function textIds(): Promise<Set<string>> {
  const keys = await run<IDBValidKey[]>("texts", "readonly", (s) => s.getAllKeys()).catch((): IDBValidKey[] => []);
  return new Set(keys.filter((id): id is string => typeof id === "string"));
}

/** A source's passages as vectors, `VECTOR_DIMS` numbers each, one after another (lib/knowledge/search.ts). */
export const putVectors = (id: string, v: Float32Array) => put("vectors", id, v).then(() => undefined, () => undefined);
export const getVectors = (id: string) => get<Float32Array>("vectors", id);

export async function removeSources(ids: Iterable<string>): Promise<void> {
  for (const id of ids) for (const s of STORES) await run(s, "readwrite", (o) => o.delete(id)).catch(() => undefined);
}

/** Just added in another tab, maybe before its base was saved: not pruned yet. */
const FRESH_MS = 60 * 60_000;

/** Drops the texts and vectors of sources no base has any more. */
export async function pruneSources(keep: ReadonlySet<string>): Promise<void> {
  for (const s of STORES) {
    const ids = await run<IDBValidKey[]>(s, "readonly", (o) => o.getAllKeys()).catch(() => []);
    for (const id of ids) {
      if (typeof id !== "string" || keep.has(id)) continue;
      const kept = await run<Kept<unknown> | undefined>(s, "readonly", (o) => o.get(id)).catch(() => undefined);
      if (kept && Date.now() - kept.at > FRESH_MS) await run(s, "readwrite", (o) => o.delete(id)).catch(() => undefined);
    }
  }
}
