import "server-only";

import { keyHint, MAX_CONNECTIONS, normalizeConnection, PROVIDERS, type AccountConnection, type ResolvedConnection } from "@/lib/providers";

import { db } from "../accounts/db";
import { AccountError, audit } from "../accounts/store";
import { decryptWith, encryptWith } from "../sharing/crypto";
import { userKey } from "../sync/store";

/**
 * Provider connections kept in an account (docs/providers.md). The API key is encrypted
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

const rows = (userId: string) =>
  db().prepare("SELECT * FROM provider_keys WHERE user_id = ? ORDER BY created_at").all(userId) as unknown as Row[];

/** The account's connections, without keys. */
export function listConnections(userId: string): AccountConnection[] {
  return rows(userId).map(toConnection);
}

/** Adds a connection (or replaces one with the same id). */
export function saveConnection(userId: string, input: unknown, ip = ""): AccountConnection {
  let c: ReturnType<typeof normalizeConnection>;
  try {
    c = normalizeConnection(input, { requireKey: false });
  } catch (e) {
    throw new AccountError(e instanceof Error ? e.message : String(e));
  }
  const existing = db().prepare("SELECT key, key_hint, headers, header_names FROM provider_keys WHERE user_id = ? AND id = ?").get(userId, c.id) as
    | { key: string; key_hint: string; headers: string; header_names: string }
    | undefined;
  if (!existing && rows(userId).length >= MAX_CONNECTIONS) throw new AccountError(`You can connect up to ${MAX_CONNECTIONS} providers.`);
  if (!c.key && !existing && !PROVIDERS[c.kind].keyOptional) throw new AccountError(`Paste your ${PROVIDERS[c.kind].label} API key.`);
  // Editing a connection without retyping the key keeps the saved one.
  const key = c.key || !existing ? encryptWith(userKey(userId), c.key, context(userId, c.id)) : existing.key;
  const hint = c.key || !existing ? keyHint(c.key) : existing.key_hint;
  // Header values can be secrets too: encrypted like the key. `keepHeaders` keeps the saved ones.
  const keep = existing && (input as { keepHeaders?: unknown })?.keepHeaders === true;
  const headers = keep ? existing.headers : encryptWith(userKey(userId), JSON.stringify(c.headers), context(userId, `${c.id}:headers`));
  const headerNames = keep ? existing.header_names : JSON.stringify(Object.keys(c.headers));
  db()
    .prepare(
      `INSERT INTO provider_keys (user_id, id, kind, label, base_url, models, key, key_hint, headers, header_names, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (user_id, id) DO UPDATE SET kind = excluded.kind, label = excluded.label, base_url = excluded.base_url,
         models = excluded.models, key = excluded.key, key_hint = excluded.key_hint, headers = excluded.headers,
         header_names = excluded.header_names`,
    )
    .run(userId, c.id, c.kind, c.label, c.baseUrl, JSON.stringify(c.models), key, hint, headers, headerNames, Date.now());
  // The audit log records that a provider was connected, never the key or the address's path.
  audit(existing ? "provider.update" : "provider.add", { actor: userId, target: userId, ip, detail: { kind: c.kind, host: new URL(c.baseUrl).host } });
  return listConnections(userId).find((x) => x.id === c.id)!;
}

export function deleteConnection(userId: string, id: string, ip = ""): void {
  const res = db().prepare("DELETE FROM provider_keys WHERE user_id = ? AND id = ?").run(userId, id);
  if (!res.changes) throw new AccountError("No such provider.", 404);
  audit("provider.remove", { actor: userId, target: userId, ip });
}

/** The account's connections with their keys, for one model request. */
export function accountConnections(userId: string): ResolvedConnection[] {
  return rows(userId).map((r) => ({
    ...toConnection(r),
    key: decryptWith(userKey(userId), r.key, context(userId, r.id)),
    headers: JSON.parse(decryptWith(userKey(userId), r.headers, context(userId, `${r.id}:headers`))) as Record<string, string>,
    where: "account" as const,
  }));
}
