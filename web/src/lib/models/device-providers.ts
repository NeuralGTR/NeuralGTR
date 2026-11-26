import { encodeDeviceConnections, normalizeConnection, PROVIDERS_HEADER, type DeviceConnection } from "@/lib/models/providers";
import { searchHeaders } from "@/lib/search/device-search";

/**
 * Provider connections kept in this browser (docs/product/providers.md): the key stays in this device's
 * storage and goes with each model request in a header; the server never stores it. Guests keep
 * their connections here; signed-in users choose between this and their account.
 */

const KEY = "neuralgtr.providers.v1";
const listeners = new Set<() => void>();

export function deviceConnections(): DeviceConnection[] {
  try {
    const raw = window.localStorage.getItem(KEY);
    const list = raw ? (JSON.parse(raw) as unknown[]) : [];
    const out: DeviceConnection[] = [];
    for (const item of Array.isArray(list) ? list : []) {
      try {
        out.push(normalizeConnection(item, { requireKey: false }));
      } catch {
        // A stored entry that no longer checks out is skipped.
      }
    }
    return out;
  } catch {
    return [];
  }
}

export function setDeviceConnections(list: DeviceConnection[]): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // Storage blocked: connections last until the tab closes (in memory only via the caller).
  }
  for (const fn of listeners) fn();
}

/** Called when this device's connections change (the model list refreshes). */
export function onDeviceConnections(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/**
 * The headers that carry this device's connections and its search backend (lib/search/device-search.ts: the search
 * layer runs inside the model routes); empty when there are none.
 */
export function providerHeaders(): Record<string, string> {
  if (typeof window === "undefined") return {};
  const list = deviceConnections();
  return { ...(list.length ? { [PROVIDERS_HEADER]: encodeDeviceConnections(list) } : {}), ...searchHeaders() };
}
