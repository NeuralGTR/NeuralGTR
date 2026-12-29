/**
 * The window's This-device keys as the main process keeps them (docs/product/providers.md#where-keys-are-kept): the
 * provider connections and the search backend, each in the header form the model routes take, in one file encrypted
 * with the OS keychain (agent-host.ts). Older builds kept only the connections, as the bare header value.
 */

export interface DeviceKeys {
  providers: string | null;
  search: string | null;
}

/** A This-device connection list is a few KB; anything far bigger isn't one. */
const MAX_PROVIDERS = 200_000;
const MAX_SEARCH = 2000;

const text = (v: unknown, max: number) => (typeof v === "string" && v && v.length <= max ? v : null);

/** Unknown input (the page's message, the decrypted file) to keys; anything else becomes null. */
export function deviceKeysFrom(input: unknown): DeviceKeys {
  const o = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  return { providers: text(o.providers, MAX_PROVIDERS), search: text(o.search, MAX_SEARCH) };
}

/** The decrypted file: JSON now, the bare connections header before. */
export function parseDeviceKeys(stored: string): DeviceKeys {
  if (!stored.startsWith("{")) return deviceKeysFrom({ providers: stored });
  try {
    return deviceKeysFrom(JSON.parse(stored));
  } catch {
    return deviceKeysFrom(null);
  }
}

/** What to write, or null when there is nothing to keep (the file is removed). */
export const serializeDeviceKeys = (k: DeviceKeys): string | null => (k.providers || k.search ? JSON.stringify(k) : null);
