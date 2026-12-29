import { deviceKey, LOCAL_KEYS, onDeviceKeysLoaded, storeDeviceKey } from "@/lib/desktop/device-keys";

import { decodeSearchBackend, encodeSearchBackend, normalizeSearchBackend, SEARCH_HEADER, type SearchBackend } from "./backends";

/**
 * The search backend kept on this device (docs/product/search.md#search-backends): its key stays here (browser
 * storage, or the system keychain in NeuralGTR Desktop: lib/desktop/device-keys.ts) and goes with requests in a
 * header, never stored on the server. None saved: SearXNG.
 */

const KEY = LOCAL_KEYS.search;
const listeners = new Set<() => void>();

export function deviceSearchBackend(): SearchBackend | null {
  const kept = deviceKey("search");
  if (kept !== undefined) return decodeSearchBackend(kept);
  try {
    const raw = window.localStorage.getItem(KEY);
    return raw ? normalizeSearchBackend(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function setDeviceSearchBackend(b: SearchBackend | null): void {
  storeDeviceKey("search", b ? encodeSearchBackend(b) : null, () => {
    try {
      if (b) window.localStorage.setItem(KEY, JSON.stringify(b));
      else window.localStorage.removeItem(KEY);
    } catch {
      // Storage blocked: nothing is kept, searches use SearXNG.
    }
  });
  for (const fn of listeners) fn();
}

/** Called when the backend changes, or is first read from the desktop keychain. */
export function onDeviceSearchBackend(fn: () => void): () => void {
  listeners.add(fn);
  const off = onDeviceKeysLoaded(fn);
  return () => {
    listeners.delete(fn);
    off();
  };
}

/** The header that carries this device's search backend; empty when it uses SearXNG. */
export function searchHeaders(): Record<string, string> {
  if (typeof window === "undefined") return {};
  const b = deviceSearchBackend();
  return b ? { [SEARCH_HEADER]: encodeSearchBackend(b) } : {};
}
