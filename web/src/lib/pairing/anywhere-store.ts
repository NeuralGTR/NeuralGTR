/**
 * The computers this browser may use for Local Anywhere (docs/product/local-anywhere.md#in-the-browser), in IndexedDB:
 * each one's room and non-extractable key, like the phone page's pairing (phone-store.ts), and the models it last
 * said it has, so the picker lists them before the computer is reached.
 */

import type { AnywhereComputer } from "@/lib/models/anywhere";

export interface KeptComputer extends AnywhereComputer {
  room: string;
  key: CryptoKey;
  pairedAt: number;
  /** Its id in the account, when it was paired through it. */
  account?: string;
}

const DB = "neuralgtr-anywhere";
const STORE = "computers";
const listeners = new Set<() => void>();
/** Other tabs hear of a change too. */
const channel = typeof BroadcastChannel === "undefined" || typeof window === "undefined" ? null : new BroadcastChannel(DB);
channel?.addEventListener("message", () => listeners.forEach((fn) => fn()));

async function tx<T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB"));
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = work(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result as T);
      req.onerror = () => reject(req.error ?? new Error("IndexedDB"));
    });
  } finally {
    db.close();
  }
}

const changed = () => {
  listeners.forEach((fn) => fn());
  channel?.postMessage("changed");
};

/** The computers, the first connected first; none where the browser keeps nothing (or has no IndexedDB). */
export const keptComputers = async (): Promise<KeptComputer[]> => {
  if (typeof indexedDB === "undefined") return [];
  const list = await tx<KeptComputer[]>("readonly", (s) => s.getAll()).catch(() => []);
  return list.sort((a, b) => a.pairedAt - b.pairedAt);
};
export const keptComputer = (id: string) => tx<KeptComputer | undefined>("readonly", (s) => s.get(id)).catch(() => undefined);
export async function keepComputer(c: KeptComputer): Promise<void> {
  await tx("readwrite", (s) => s.put(c));
  changed();
}
export async function dropComputer(id: string): Promise<void> {
  await tx("readwrite", (s) => s.delete(id)).catch(() => undefined);
  changed();
}

/** Called when a computer is added, removed or lists other models, in this tab or another. */
export function onComputers(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
