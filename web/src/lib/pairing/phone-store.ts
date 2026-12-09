/**
 * The pairing the phone's page keeps (docs/product/phone.md#the-phone-page): the room and the shared key in
 * IndexedDB. The key is a non-extractable CryptoKey, so even this page's own scripts can't read its bytes out; only
 * this browser can use it, on this site.
 */

export interface KeptPairing {
  room: string;
  key: CryptoKey;
  pairedAt: number;
  /**
   * The computer's id in the account, when it was paired through it (docs/product/remote.md#pairing-through-your-account):
   * asking the same computer again uses this pairing instead of making a new one the computer would have to allow.
   */
  computer?: string;
}

const DB = "neuralgtr-phone";
const STORE = "pairing";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("This browser can't keep the pairing."));
  });
}

async function tx<T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = work(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result as T);
      req.onerror = () => reject(req.error ?? new Error("This browser can't keep the pairing."));
    });
  } finally {
    db.close();
  }
}

export const loadPairing = () => tx<KeptPairing | undefined>("readonly", (s) => s.get("current")).catch(() => undefined);
export const savePairing = (p: KeptPairing) => tx("readwrite", (s) => s.put(p, "current"));
export const clearPairing = () => tx("readwrite", (s) => s.delete("current")).catch(() => {});

/** What the phone calls itself when it joins (the computer shows it in its list; it can rename it there). */
export function deviceName(ua: string): string {
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Android/.test(ua)) return "Android phone";
  return "Phone";
}
