/**
 * This host has the keys of providers and web search until the app quits, whether or not the keychain takes them, so the chats
 * write down none (web/src/lib/desktop/device-keys.ts). What the main process answers about them, with how that went.
 */

import { deviceKeysUnsealed } from "../code/agent-host.js";

export async function heldKeys(channel: string, answer: unknown): Promise<unknown> {
  if (channel !== "agent:providers" && channel !== "agent:providers-get") return answer;
  const why = await deviceKeysUnsealed();
  const held = { sealed: why === null };
  if (channel === "agent:providers-get") return { ...(answer as object), held };
  if (why !== null) console.error(`The keychain didn't take the keys of providers and web search, so they last until the app quits. An unencrypted copy that an earlier version left stays until the keychain takes it: ${why}`);
  return held;
}
