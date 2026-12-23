import { deviceKey, LOCAL_KEYS, onDeviceKeysLoaded, storeDeviceKey } from "@/lib/desktop/device-keys";
import { decodeDeviceConnections, encodeDeviceConnections, normalizeConnection, PROVIDERS_HEADER, type DeviceConnection } from "@/lib/models/providers";
import { searchHeaders } from "@/lib/search/device-search";

/**
 * Provider connections kept on this device (docs/product/providers.md): the key stays here (browser storage, or the
 * system keychain in NeuralGTR Desktop: lib/desktop/device-keys.ts) and goes with each model request in a header; the
 * server never stores it. Guests keep their connections here; signed-in users choose between this and their account.
 */

const KEY = LOCAL_KEYS.providers;
const listeners = new Set<() => void>();

export function deviceConnections(): DeviceConnection[] {
  const kept = deviceKey("providers");
  if (kept !== undefined) return decodeDeviceConnections(kept);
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
  storeDeviceKey("providers", list.length ? encodeDeviceConnections(list) : null, () => {
    try {
      window.localStorage.setItem(KEY, JSON.stringify(list));
    } catch {
      // Storage blocked: connections last until the tab closes (in memory only via the caller).
    }
  });
  for (const fn of listeners) fn();
}

/** Called when this device's connections change, or are first read from the desktop keychain (the model list refreshes). */
export function onDeviceConnections(fn: () => void): () => void {
  listeners.add(fn);
  const off = onDeviceKeysLoaded(fn);
  return () => {
    listeners.delete(fn);
    off();
  };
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
