import "server-only";

import type { SharedEvent } from "@/lib/sharing/types";

/**
 * Live updates for shared chats: an in-memory publish/subscribe per chat. The web app runs as one
 * Node process (docs/operations/hosting.md), so no message broker is needed; running several would need one
 * (Postgres LISTEN/NOTIFY, or Redis pub/sub) in place of this file.
 */
type Listener = (event: SharedEvent) => void;

const g = globalThis as unknown as { __neuralgtrShared?: Map<string, Set<Listener>> };
const channels = () => (g.__neuralgtrShared ??= new Map());

export function subscribe(chatId: string, fn: Listener): () => void {
  const set = channels().get(chatId) ?? new Set<Listener>();
  set.add(fn);
  channels().set(chatId, set);
  return () => {
    set.delete(fn);
    if (!set.size && channels().get(chatId) === set) channels().delete(chatId);
  };
}

export function publish(chatId: string, event: SharedEvent) {
  for (const fn of channels().get(chatId) ?? []) {
    try {
      fn(event);
    } catch (e) {
      console.error(e);
    }
  }
}

/** Open live connections to a chat (tests and the admin view). */
export const listeners = (chatId: string) => channels().get(chatId)?.size ?? 0;
