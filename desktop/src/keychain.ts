/**
 * The system keychain (Electron's `safeStorage`, async API) for the secrets the main process writes down: the account
 * session, This-device keys, phone pairings, MCP secrets and sign-ins, the local API's key.
 *
 * Whether the keychain works is asked once at startup (`startKeychain`, after `ready`) and kept, so the places that
 * only report it stay synchronous. Writes to one file run in the order they were asked for, so a "forget" that follows a
 * "save" is never overtaken by it.
 */
import { rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { safeStorage } from "./app-host/system.js";

let available = false;

export async function startKeychain(): Promise<void> {
  available = await safeStorage.isAsyncEncryptionAvailable().catch(() => false);
}

export const keychainAvailable = (): boolean => available;

export const seal = (text: string): Promise<Buffer> => safeStorage.encryptStringAsync(text);

export async function unseal(data: Buffer): Promise<string> {
  return (await safeStorage.decryptStringAsync(data)).result;
}

/** A sealed file's text, or null when there is none, no keychain, or it can't be decrypted. */
export async function readSealed(file: string): Promise<string | null> {
  if (!available) return null;
  try {
    return await unseal(await readFile(file));
  } catch {
    return null;
  }
}

const queues = new Map<string, Promise<void>>();

/** Writes `text` sealed to `file` (`null` removes it), after any earlier write to it. Rejects without the keychain. */
export function writeSealed(file: string, text: string | null): Promise<void> {
  const next = (queues.get(file) ?? Promise.resolve()).catch(() => undefined).then(async () => {
    if (text === null) return rmSync(file, { force: true });
    if (!available) throw new Error("The system keychain isn't available.");
    writeFileSync(file, await seal(text), { mode: 0o600 });
  });
  queues.set(file, next);
  void next.finally(() => queues.get(file) === next && queues.delete(file)).catch(() => undefined);
  return next;
}
