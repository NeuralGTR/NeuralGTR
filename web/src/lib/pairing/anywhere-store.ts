/**
 * The computers this device may use for Local Anywhere (docs/product/local-anywhere.md#on-the-other-device): each one's room,
 * key and relay, and the models it last said it has, so the picker lists them before the computer is reached. A page
 * (the browser app, the desktop app's window, the extension's panel) keeps them in IndexedDB with a non-extractable key,
 * like the phone page's pairing (phone-store.ts); `ngtr` puts its own file store in with `setComputerStore`.
 */

import type { AnywhereComputer } from "@/lib/models/anywhere";

export interface KeptComputer extends AnywhereComputer {
  room: string;
  key: CryptoKey;
  pairedAt: number;
  /** Its id in the account, when it was paired through it. */
  account?: string;
  /** The relay it is reached through, when not the page's own origin (the extension's server, `ngtr`'s). */
  relay?: string;
}

/** Where the computers are kept. */
export interface ComputerStore {
  list(): Promise<KeptComputer[]>;
  get(id: string): Promise<KeptComputer | undefined>;
  put(c: KeptComputer): Promise<void>;
  delete(id: string): Promise<void>;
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

const indexedStore: ComputerStore = {
  list: () => (typeof indexedDB === "undefined" ? Promise.resolve([]) : tx<KeptComputer[]>("readonly", (s) => s.getAll()).catch(() => [])),
  get: (id) => (typeof indexedDB === "undefined" ? Promise.resolve(undefined) : tx<KeptComputer | undefined>("readonly", (s) => s.get(id)).catch(() => undefined)),
  put: (c) => tx<void>("readwrite", (s) => s.put(c)),
  delete: (id) => tx<void>("readwrite", (s) => s.delete(id)).catch(() => undefined),
};
let store: ComputerStore = indexedStore;

/** Keeps the computers somewhere else than IndexedDB: a program without a page (`ngtr`). */
export function setComputerStore(s: ComputerStore): void {
  store = s;
}

/** The computers, the first connected first; none where the device keeps nothing (or has no IndexedDB). */
export const keptComputers = async (): Promise<KeptComputer[]> => (await store.list()).sort((a, b) => a.pairedAt - b.pairedAt);
export const keptComputer = (id: string) => store.get(id);
export async function keepComputer(c: KeptComputer): Promise<void> {
  await store.put(c);
  changed();
}
export async function dropComputer(id: string): Promise<void> {
  await store.delete(id);
  changed();
}

/** Called when a computer is added, removed or lists other models, in this tab or another. */
export function onComputers(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
