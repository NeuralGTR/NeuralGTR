import { api } from "@/lib/accounts/client";

import type { SearchBackend, SearchBackendKind } from "./backends";

/**
 * The search engine kept in the account, from the browser (docs/product/search.md#search-backends): saved once, used
 * on every device signed in to it. The key goes in and never comes back: the view is its kind and a hint. One kept on
 * this device (device-search.ts) wins over it there.
 */

export interface AccountSearchView {
  kind: SearchBackendKind | "searxng";
  /** A key's last four characters, or the SearXNG host. */
  hint: string;
  updatedAt: number;
}

const listeners = new Set<() => void>();

/** The account's engine; null when it has none. Throws when it can't be asked (signed out, offline). */
export async function loadAccountSearch(): Promise<AccountSearchView | null> {
  return (await api<{ search: AccountSearchView | null }>("/api/providers/search")).search;
}

export async function saveAccountSearch(b: SearchBackend): Promise<void> {
  await api("/api/providers/search", { method: "PUT", body: b });
  notifyAccountSearch();
}

export async function removeAccountSearch(): Promise<void> {
  await api("/api/providers/search", { method: "DELETE" });
  notifyAccountSearch();
}

/** The account's engine changed (here, or on another device: GET /api/sync/events): read it again. */
export function notifyAccountSearch(): void {
  for (const fn of listeners) fn();
}

export function onAccountSearch(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
