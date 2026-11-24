import "server-only";

import { AsyncLocalStorage } from "node:async_hooks";

import { decodeDeviceConnections, PROVIDERS_HEADER, type ResolvedConnection } from "@/lib/providers";

import type { UserRow } from "../accounts/store";
import { accountConnections } from "./store";

/**
 * The provider connections of the request being handled. Model routes (chat, title, memory,
 * summary, models) run inside `withConnections`, so `chatCompletions` and `askModel` reach
 * external models wherever they are called from (the search layer included) without passing keys
 * around. Keys stay in memory for the request only.
 */
const store = new AsyncLocalStorage<ResolvedConnection[]>();

/** This request's connections: the account's (when signed in), then this device's. */
export function requestConnections(request: Request, user: Pick<UserRow, "id"> | null): ResolvedConnection[] {
  const account = user ? safe(() => accountConnections(user.id)) : [];
  const ids = new Set(account.map((c) => c.id));
  const device = decodeDeviceConnections(request.headers.get(PROVIDERS_HEADER))
    .filter((c) => !ids.has(c.id))
    .map((c) => ({ ...c, headers: c.headers ?? {}, where: "device" as const }));
  return [...account, ...device];
}

function safe(fn: () => ResolvedConnection[]): ResolvedConnection[] {
  try {
    return fn();
  } catch {
    // An account key that can't be decrypted (the server key changed) must not break GTR chats.
    return [];
  }
}

export function withConnections<T>(request: Request, user: Pick<UserRow, "id"> | null, fn: () => T): T {
  return store.run(requestConnections(request, user), fn);
}

export const currentConnections = (): ResolvedConnection[] => store.getStore() ?? [];
