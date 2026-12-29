import "server-only";

/**
 * Live notice of account changes (docs/product/sync.md#how-it-syncs): an in-memory publish/subscribe per account, so
 * a device pulls another one's change at once instead of at its next minute. Only that something changed goes out
 * (and the revision), never the data: the device then pulls it as usual. One Node process (docs/operations/hosting.md),
 * like shared chats' events (lib/server/sharing/events.ts); several would need a broker in place of this file.
 */

export type SyncEvent =
  /** Synced items were written up to `rev`. */
  | { type: "sync"; rev: number }
  /** The account's provider connections or its search engine changed: read the models and the search engine again. */
  | { type: "providers" };

type Listener = (event: SyncEvent) => void;

const g = globalThis as unknown as { __neuralgtrSync?: Map<string, Set<Listener>> };
const channels = () => (g.__neuralgtrSync ??= new Map());

export function subscribeSync(userId: string, fn: Listener): () => void {
  const set = channels().get(userId) ?? new Set<Listener>();
  set.add(fn);
  channels().set(userId, set);
  return () => {
    set.delete(fn);
    if (!set.size && channels().get(userId) === set) channels().delete(userId);
  };
}

export function publishSync(userId: string, event: SyncEvent): void {
  for (const fn of channels().get(userId) ?? []) {
    try {
      fn(event);
    } catch (e) {
      console.error(e);
    }
  }
}
