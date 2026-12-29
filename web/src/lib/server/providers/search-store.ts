import "server-only";

import { normalizeSearchBackend, type SearchBackend, type SearchBackendKind } from "@/lib/search/backends";
import { keyHint } from "@/lib/models/providers";

import { get, run } from "../accounts/db";
import { AccountError, audit } from "../accounts/store";
import { decryptWith, encryptWith } from "../sharing/crypto";
import { userKey } from "../sync/store";
import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");

/**
 * The search engine kept in an account (docs/product/search.md#search-backends), so every device signed in to it
 * searches with it. Stored like a provider key (store.ts): the backend, key or address included, encrypted with the
 * user's own key; listing returns only its kind and a hint. Only `accountSearchBackend` decrypts it, for a search on
 * the server.
 */

export interface AccountSearch {
  kind: SearchBackendKind | "searxng";
  /** A key's last four characters, or the SearXNG host. */
  hint: string;
  updatedAt: number;
}

interface Row {
  kind: AccountSearch["kind"];
  secret: string;
  hint: string;
  updated_at: number;
}

const context = (userId: string) => `search:${userId}`;

export async function getAccountSearch(userId: string): Promise<AccountSearch | null> {
  const r = await get<Row>("SELECT kind, hint, updated_at FROM search_backends WHERE user_id = ?", userId);
  return r ? { kind: r.kind, hint: r.hint, updatedAt: r.updated_at } : null;
}

export async function saveAccountSearch(userId: string, input: unknown, ip = ""): Promise<AccountSearch> {
  const b = normalizeSearchBackend(input);
  if (!b) throw new AccountError(errorText("providers.chooseSearch"));
  const hint = b.kind === "searxng" ? new URL(b.url).host : keyHint(b.key);
  const now = Date.now();
  await run(
    `INSERT INTO search_backends (user_id, kind, secret, hint, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (user_id) DO UPDATE SET kind = excluded.kind, secret = excluded.secret, hint = excluded.hint, updated_at = excluded.updated_at`,
    userId,
    b.kind,
    encryptWith(await userKey(userId), JSON.stringify(b), context(userId)),
    hint,
    now,
  );
  // The audit log records which engine, never the key or the address.
  await audit("search.save", { actor: userId, target: userId, ip, detail: { kind: b.kind } });
  return { kind: b.kind, hint, updatedAt: now };
}

export async function deleteAccountSearch(userId: string, ip = ""): Promise<void> {
  if (await run("DELETE FROM search_backends WHERE user_id = ?", userId)) await audit("search.remove", { actor: userId, target: userId, ip });
}

/** The account's search engine with its key, for one search request; null when it has none (or it can't be read). */
export async function accountSearchBackend(userId: string): Promise<SearchBackend | null> {
  const r = await get<Row>("SELECT kind, secret, hint, updated_at FROM search_backends WHERE user_id = ?", userId);
  if (!r) return null;
  try {
    return normalizeSearchBackend(JSON.parse(decryptWith(await userKey(userId), r.secret, context(userId))));
  } catch {
    // The server key changed: search with SearXNG rather than fail every chat.
    return null;
  }
}
