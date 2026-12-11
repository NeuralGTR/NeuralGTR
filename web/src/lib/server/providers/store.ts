import "server-only";

import { keyHint, MAX_CONNECTIONS, normalizeConnection, PROVIDERS, type AccountConnection, type ResolvedConnection } from "@/lib/models/providers";

import { all, get, run } from "../accounts/db";
import { AccountError, audit } from "../accounts/store";
import { decryptWith, encryptWith } from "../sharing/crypto";
import { userKey } from "../sync/store";
import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");

/**
 * Provider connections kept in an account (docs/product/providers.md). The API key is encrypted
 * (AES-256-GCM) with the user's own key, the one account sync uses, with the row's identity as
 * associated data. Listing never returns keys; only `resolvedConnections` decrypts them, for a
 * model request on the server.
 */

interface Row {
  id: string;
  kind: AccountConnection["kind"];
  label: string;
  base_url: string;
  models: string;
  key: string;
  key_hint: string;
  headers: string;
  header_names: string;
  created_at: number;
}

const context = (userId: string, id: string) => `provider:${userId}:${id}`;

const toConnection = (r: Row): AccountConnection => ({
  id: r.id,
  kind: r.kind,
  label: r.label,
  baseUrl: r.base_url,
  models: JSON.parse(r.models) as string[],
  keyHint: r.key_hint,
  headerNames: JSON.parse(r.header_names) as string[],
  createdAt: r.created_at,
});

const rows = (userId: string) => all<Row>("SELECT * FROM provider_keys WHERE user_id = ? ORDER BY created_at", userId);

/** The account's connections, without keys. */
export async function listConnections(userId: string): Promise<AccountConnection[]> {
  return (await rows(userId)).map(toConnection);
}

/** Adds a connection (or replaces one with the same id). */
export async function saveConnection(userId: string, input: unknown, ip = ""): Promise<AccountConnection> {
  let c: ReturnType<typeof normalizeConnection>;
  try {
    c = normalizeConnection(input, { requireKey: false });
  } catch (e) {
    throw new AccountError(e instanceof Error ? e.message : String(e));
  }
  const existing = await get<{ key: string; key_hint: string; headers: string; header_names: string }>(
    "SELECT key, key_hint, headers, header_names FROM provider_keys WHERE user_id = ? AND id = ?",
    userId,
    c.id,
  );
  if (!existing && (await rows(userId)).length >= MAX_CONNECTIONS) throw new AccountError(errorText("providers.tooMany", { max: MAX_CONNECTIONS }));
  if (!c.key && !existing && !PROVIDERS[c.kind].keyOptional) throw new AccountError(errorText("providers.pasteKey", { provider: PROVIDERS[c.kind].label }));
  const userSecret = await userKey(userId);
  // Editing a connection without retyping the key keeps the saved one.
  const key = c.key || !existing ? encryptWith(userSecret, c.key, context(userId, c.id)) : existing.key;
  const hint = c.key || !existing ? keyHint(c.key) : existing.key_hint;
  // Header values can be secrets too: encrypted like the key. `keepHeaders` keeps the saved ones.
  const keep = existing && (input as { keepHeaders?: unknown })?.keepHeaders === true;
  const headers = keep ? existing.headers : encryptWith(userSecret, JSON.stringify(c.headers), context(userId, `${c.id}:headers`));
  const headerNames = keep ? existing.header_names : JSON.stringify(Object.keys(c.headers));
  await run(
    `INSERT INTO provider_keys (user_id, id, kind, label, base_url, models, key, key_hint, headers, header_names, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (user_id, id) DO UPDATE SET kind = excluded.kind, label = excluded.label, base_url = excluded.base_url,
       models = excluded.models, key = excluded.key, key_hint = excluded.key_hint, headers = excluded.headers,
       header_names = excluded.header_names`,
    userId,
    c.id,
    c.kind,
    c.label,
    c.baseUrl,
    JSON.stringify(c.models),
    key,
    hint,
    headers,
    headerNames,
    Date.now(),
  );
  // The audit log records that a provider was connected, never the key or the address's path.
  await audit(existing ? "provider.update" : "provider.add", { actor: userId, target: userId, ip, detail: { kind: c.kind, host: new URL(c.baseUrl).host } });
  return (await listConnections(userId)).find((x) => x.id === c.id)!;
}

export async function deleteConnection(userId: string, id: string, ip = ""): Promise<void> {
  if (!(await run("DELETE FROM provider_keys WHERE user_id = ? AND id = ?", userId, id))) throw new AccountError(errorText("providers.noSuch"), 404);
  await audit("provider.remove", { actor: userId, target: userId, ip });
}

/** The account's connections with their keys, for one model request. */
export async function accountConnections(userId: string): Promise<ResolvedConnection[]> {
  const list = await rows(userId);
  if (!list.length) return [];
  const key = await userKey(userId);
  return list.map((r) => ({
    ...toConnection(r),
    key: decryptWith(key, r.key, context(userId, r.id)),
    headers: JSON.parse(decryptWith(key, r.headers, context(userId, `${r.id}:headers`))) as Record<string, string>,
    where: "account" as const,
  }));
}
