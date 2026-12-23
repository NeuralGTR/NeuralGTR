/**
 * The keys of the user's other computers (docs/product/local-anywhere.md#on-the-other-device) for the chats' thread, sealed
 * by the system keychain. Only that thread may ask for them: neither the app's window nor another program can. Without
 * a keychain they are kept until the app quits.
 */

import path from "node:path";

import { keychainAvailable, readSealed, writeSealed } from "../keychain.js";

const MOST = 1_000_000;

export function computerKeys(folder: () => string) {
  let unsealed: string | null = null;
  const file = () => path.join(folder(), "computers.bin");
  return {
    read: async (): Promise<string | null> => (keychainAvailable() ? readSealed(file()) : unsealed),
    async write(text: unknown): Promise<void> {
      if (text !== null && (typeof text !== "string" || text.length > MOST)) throw new Error("That can't be kept.");
      if (keychainAvailable()) await writeSealed(file(), text);
      else unsealed = text;
    },
  };
}
