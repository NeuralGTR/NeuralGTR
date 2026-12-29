import { desktopBridge, desktopCall } from "@/lib/desktop/desktop-bridge";
import { encodeDeviceConnections, normalizeConnection, type DeviceConnection } from "@/lib/models/providers";
import { encodeSearchBackend, normalizeSearchBackend } from "@/lib/search/backends";

/**
 * Where This-device keys are kept (docs/product/providers.md#where-keys-are-kept): the provider connections
 * (lib/models/device-providers.ts) and the search backend (lib/search/device-search.ts). In a browser, its storage. In
 * NeuralGTR Desktop, the main process, encrypted with the system keychain (desktop/src/code/agent-host.ts), because
 * Electron writes Local Storage to disk as plain text; a desktop without a keychain keeps them as a browser does. In the
 * native app the host holds them either way (`held`), and one that the keychain doesn't take is written nowhere.
 * Each is held in the header form the model routes take.
 */

export type DeviceKeyName = "providers" | "search";
type Keys = Record<DeviceKeyName, string | null>;

/** The browser storage keys, also where an earlier desktop build left them (moved once into the keychain). */
export const LOCAL_KEYS: Record<DeviceKeyName, string> = { providers: "neuralgtr.providers.v1", search: "neuralgtr.search-backend.v1" };

export type DeviceKeysState = { status: "local" } | { status: "loading" } | { status: "keychain"; keys: Keys; held?: Held };
/** Only from the native app's host (desktop/src/app-host/held-keys.ts), which has the keys until the app quits: whether the keychain has them too. */
type Held = { sealed: boolean };
export type DeviceKeysEvent =
  | { type: "loaded"; keychain: boolean; keys: Keys; held?: Held }
  | { type: "failed" }
  | { type: "held"; held: Held }
  | { type: "set"; name: DeviceKeyName; value: string | null };

export function transition(state: DeviceKeysState, event: DeviceKeysEvent): DeviceKeysState {
  switch (event.type) {
    case "loaded":
      if (state.status !== "loading") return state;
      return event.keychain || event.held ? { status: "keychain", keys: event.keys, ...(event.held && { held: event.held }) } : { status: "local" };
    case "failed":
      return state.status === "loading" ? { status: "local" } : state;
    case "held":
      return state.status === "keychain" ? { ...state, held: event.held } : state;
    case "set":
      if (state.status !== "keychain" || state.keys[event.name] === event.value) return state;
      return { ...state, keys: { ...state.keys, [event.name]: event.value } };
  }
}

/** The Local Storage value in header form, or null: an earlier build's, or that of a desktop without a keychain. */
function legacyKey(name: DeviceKeyName): string | null {
  try {
    const raw = window.localStorage.getItem(LOCAL_KEYS[name]);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (name === "search") {
      const b = normalizeSearchBackend(parsed);
      return b ? encodeSearchBackend(b) : null;
    }
    const list: DeviceConnection[] = [];
    for (const item of Array.isArray(parsed) ? parsed : []) {
      try {
        list.push(normalizeConnection(item, { requireKey: false }));
      } catch {
        // skipped, as when reading them
      }
    }
    return list.length ? encodeDeviceConnections(list) : null;
  } catch {
    return null;
  }
}

let state: DeviceKeysState | null = null;
let ready: Promise<void> = Promise.resolve();
const listeners = new Set<() => void>();

const push = (k: Keys) => desktopCall<true | Held>("agent:providers", { value: k.providers, search: k.search });
const heldIn = (said: true | Held | null): Held | undefined => (said && said !== true ? { sealed: said.sealed } : undefined);

const NAMES = Object.keys(LOCAL_KEYS) as DeviceKeyName[];
const dropPlain = (names = NAMES) => names.forEach((name) => window.localStorage.removeItem(LOCAL_KEYS[name]));

async function load(): Promise<void> {
  let got: Keys & { keychain: boolean; held?: Held };
  try {
    got = await desktopCall<Keys & { keychain: boolean; held?: Held }>("agent:providers-get");
  } catch {
    state = transition(state!, { type: "failed" });
    return void listeners.forEach((fn) => fn());
  }
  const keys: Keys = { providers: got.providers, search: got.search };
  let held = got.held;
  let moved = false;
  if (got.keychain || held) {
    for (const name of NAMES) {
      const old = keys[name] ? null : legacyKey(name);
      if (old) [keys[name], moved] = [old, true];
    }
  }
  try {
    if (moved) held = heldIn(await push(keys)) ?? held;
    // Only once the keychain has them, or without one the host: the plain copies go.
    if (held ? held.sealed || !got.keychain : got.keychain) dropPlain();
  } catch {
    // Not moved this time: the plain copies stay and are tried again next launch.
    if (held) held = { sealed: false };
  }
  state = transition(state!, { type: "loaded", keychain: got.keychain, keys, ...(held && { held }) });
  listeners.forEach((fn) => fn());
}

function current(): DeviceKeysState {
  if (!state) {
    // Claimed before the first await, so every caller shares one load.
    state = desktopBridge() ? { status: "loading" } : { status: "local" };
    if (state.status === "loading") ready = load();
  }
  return state;
}

/** The key in header form; `undefined` when it lives in browser storage (the caller reads that). Empty while loading. */
export function deviceKey(name: DeviceKeyName): string | null | undefined {
  if (typeof window === "undefined") return null;
  const s = current();
  return s.status === "local" ? undefined : s.status === "keychain" ? s.keys[name] : null;
}

/** Whether the keychain is still being read, so the keys aren't known yet. */
export const deviceKeysLoading = (): boolean => typeof window !== "undefined" && current().status === "loading";

/** Resolves, in the native app, once it is known whether the keychain took the keys; answers whether they last only until the app quits. */
export async function deviceKeysUnsealed(): Promise<boolean> {
  await deviceKeysReady();
  await kept;
  const s = current();
  return s.status === "keychain" ? s.held?.sealed === false : !!desktopBridge();
}

/** The newest save, once the host said how it went. */
let kept: Promise<void> = Promise.resolve();

async function keep(keys: Keys): Promise<void> {
  const held = await push(keys).then(heldIn, (): Held => ({ sealed: false }));
  if (state?.status !== "keychain" || !state.held || !held) return;
  // A newer one says it for itself.
  if (state.keys === keys) state = transition(state, { type: "held", held });
  if (held.sealed) dropPlain();
}

/** Saves the key in header form, or runs `local` where it lives in browser storage. */
export function storeDeviceKey(name: DeviceKeyName, value: string | null, local: () => void): void {
  const s = current();
  if (s.status === "local") return local();
  if (s.status === "loading") return void ready.then(() => storeDeviceKey(name, value, local));
  const next = transition(s, { type: "set", name, value });
  state = next;
  if (next === s || next.status !== "keychain") return;
  // A plain copy that the keychain didn't take is of the key before this one: it must not come back.
  if (next.held) dropPlain([name]);
  kept = keep(next.keys);
}

/** Resolves once it's known where the keys live (at once outside the desktop app). */
export function deviceKeysReady(): Promise<void> {
  current();
  return ready;
}

/** Without a keychain only this window has the keys: the main process, which names them in a handover, hears of them here. */
export async function tellDeviceKeys(): Promise<void> {
  const got = await desktopCall<{ keychain: boolean; held?: Held }>("agent:providers-get");
  if (!got.keychain && !got.held) await push({ providers: legacyKey("providers"), search: legacyKey("search") });
}

/**
 * Reads the keychain again, for a window that doesn't have the settings and so isn't told when they change: a Code
 * window asks as it comes to the front (docs/product/desktop.md#windows).
 */
export async function rereadDeviceKeys(): Promise<void> {
  await deviceKeysReady();
  const got = await desktopCall<Keys>("agent:providers-get").catch(() => null);
  if (!got || state?.status !== "keychain") return;
  const before = state;
  for (const name of NAMES) state = transition(state, { type: "set", name, value: got[name] });
  if (state !== before) listeners.forEach((fn) => fn());
}

/** Called when the keys are loaded, or read again and changed. */
export function onDeviceKeysLoaded(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
