import { encodeSearchBackend, normalizeSearchBackend, SEARCH_HEADER, type SearchBackend } from "./backends";

/**
 * The search backend kept in this browser (docs/product/search.md#search-backends): its key stays in this device's
 * storage and goes with requests in a header, never stored on the server. None saved: SearXNG.
 */

const KEY = "neuralgtr.search-backend.v1";
const listeners = new Set<() => void>();

export function deviceSearchBackend(): SearchBackend | null {
  try {
    const raw = window.localStorage.getItem(KEY);
    return raw ? normalizeSearchBackend(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function setDeviceSearchBackend(b: SearchBackend | null): void {
  try {
    if (b) window.localStorage.setItem(KEY, JSON.stringify(b));
    else window.localStorage.removeItem(KEY);
  } catch {
    // Storage blocked: nothing is kept, searches use SearXNG.
  }
  for (const fn of listeners) fn();
}

export function onDeviceSearchBackend(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** The header that carries this device's search backend; empty when it uses SearXNG. */
export function searchHeaders(): Record<string, string> {
  if (typeof window === "undefined") return {};
  const b = deviceSearchBackend();
  return b ? { [SEARCH_HEADER]: encodeSearchBackend(b) } : {};
}
