import "server-only";

import { randomBytes } from "node:crypto";

import { ID_PATTERN, SYNC_KINDS, type PullResponse, type PushResponse, type SyncItem, type SyncKind } from "@/lib/sync/types";

import { db, transaction } from "../accounts/db";
import { AccountError } from "../accounts/store";
import { decrypt, decryptWith, encrypt, encryptWith } from "../sharing/crypto";

/**
 * Account sync storage (docs/sync.md): a signed-in user's chats, projects, memories and settings,
 * one row per item, each encrypted (AES-256-GCM) with the user's own key and the row's identity as
 * associated data. The user key is random, stored encrypted with NEURALGTR_DATA_KEY (envelope
 * encryption), and deleted with the account. Only ids, kinds, revisions, stamps and sizes are plain.
 */

const MB = 1024 * 1024;
/** Largest single item (a chat with images can be big). */
export const ITEM_MAX = (Number(process.env.NEURALGTR_SYNC_ITEM_MB) || 10) * MB;
/** All of one user's synced data. */
export const QUOTA = (Number(process.env.NEURALGTR_SYNC_QUOTA_MB) || 500) * MB;
/** Most data returned by one pull. */
const PULL_MAX = 8 * MB;
const PUSH_MAX_ITEMS = 500;

const keys = new Map<string, Buffer>();

/** The user's data key, made on first use. */
export function userKey(userId: string): Buffer {
  const hit = keys.get(userId);
  if (hit) return hit;
  const ctx = `user-key:${userId}`;
  let row = db().prepare("SELECT data_key FROM users WHERE id = ?").get(userId) as { data_key: string | null } | undefined;
  if (!row) throw new AccountError("No such account.", 404);
  if (!row.data_key) {
    db().prepare("UPDATE users SET data_key = ? WHERE id = ? AND data_key IS NULL").run(encrypt(randomBytes(32).toString("base64"), ctx), userId);
    row = db().prepare("SELECT data_key FROM users WHERE id = ?").get(userId) as { data_key: string };
  }
  const key = Buffer.from(decrypt(row.data_key!, ctx), "base64");
  keys.set(userId, key);
  return key;
}

/** Tests: forget cached user keys. */
export function resetSyncKeysForTests() {
  keys.clear();
}

const context = (userId: string, kind: string, id: string) => `sync:${userId}:${kind}:${id}`;

interface Row {
  kind: SyncKind;
  id: string;
  rev: number;
  stamp: number;
  deleted: number;
  data: string;
}

function toItem(userId: string, r: Row): SyncItem {
  if (r.deleted) return { kind: r.kind, id: r.id, stamp: r.stamp, deleted: true };
  return { kind: r.kind, id: r.id, stamp: r.stamp, data: JSON.parse(decryptWith(userKey(userId), r.data, context(userId, r.kind, r.id))) };
}

const currentRev = (userId: string) => (db().prepare("SELECT sync_rev FROM users WHERE id = ?").get(userId) as { sync_rev: number }).sync_rev;

/** Everything written after revision `since`, oldest first, up to about 8 MB. */
export function pull(userId: string, since: number): PullResponse {
  const rows = db()
    .prepare("SELECT kind, id, rev, stamp, deleted, data FROM sync_items WHERE user_id = ? AND rev > ? ORDER BY rev")
    .iterate(userId, Math.max(0, Math.floor(since) || 0)) as Iterable<Row>;
  const items: SyncItem[] = [];
  let size = 0;
  let last = since;
  let more = false;
  for (const r of rows) {
    if (items.length && size + r.data.length > PULL_MAX) {
      more = true;
      break;
    }
    items.push(toItem(userId, r));
    size += r.data.length;
    last = r.rev;
  }
  return { rev: more ? last : Math.max(last, currentRev(userId)), items, more };
}

function validate(raw: unknown): SyncItem & { json: string } {
  const c = (raw ?? {}) as Record<string, unknown>;
  if (typeof c.kind !== "string" || !(SYNC_KINDS as readonly string[]).includes(c.kind)) throw new AccountError("Unknown item kind.", 400);
  if (typeof c.id !== "string" || !ID_PATTERN.test(c.id)) throw new AccountError("Bad item id.", 400);
  const stamp = Number(c.stamp);
  if (!Number.isFinite(stamp) || stamp < 0) throw new AccountError("Bad item stamp.", 400);
  const deleted = c.deleted === true;
  const json = deleted ? "" : JSON.stringify(c.data ?? null);
  if (!deleted && (c.data === null || typeof c.data !== "object")) throw new AccountError("Item data must be an object.", 400);
  if (json.length > ITEM_MAX) throw new AccountError(`An item is larger than ${ITEM_MAX / MB} MB.`, 413);
  return { kind: c.kind as SyncKind, id: c.id, stamp: Math.floor(stamp), deleted, json };
}

/**
 * Saves changes. Each is kept unless the server already has a newer stamp for that item, in which
 * case it is refused and the newer version is returned. All or nothing; over quota refuses all.
 */
export function push(userId: string, changes: unknown): PushResponse {
  if (!Array.isArray(changes)) throw new AccountError("changes must be a list.", 400);
  if (changes.length > PUSH_MAX_ITEMS) throw new AccountError(`At most ${PUSH_MAX_ITEMS} changes at a time.`, 400);
  const list = changes.map(validate);
  const key = userKey(userId);
  return transaction(() => {
    const get = db().prepare("SELECT kind, id, rev, stamp, deleted, data FROM sync_items WHERE user_id = ? AND kind = ? AND id = ?");
    const put = db().prepare(
      `INSERT INTO sync_items (user_id, kind, id, rev, stamp, deleted, data) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (user_id, kind, id) DO UPDATE SET rev = excluded.rev, stamp = excluded.stamp, deleted = excluded.deleted, data = excluded.data`,
    );
    let used = (db().prepare("SELECT COALESCE(SUM(LENGTH(data)), 0) AS n FROM sync_items WHERE user_id = ?").get(userId) as { n: number }).n;
    let rev = currentRev(userId);
    const rejected: SyncItem[] = [];
    for (const c of list) {
      const old = get.get(userId, c.kind, c.id) as Row | undefined;
      if (old && old.stamp > c.stamp) {
        rejected.push(toItem(userId, old));
        continue;
      }
      const data = c.deleted ? "" : encryptWith(key, c.json, context(userId, c.kind, c.id));
      used += data.length - (old?.data.length ?? 0);
      if (used > QUOTA) throw new AccountError(`Your synced data would pass ${QUOTA / MB} MB. Delete some chats or attachments.`, 413);
      put.run(userId, c.kind, c.id, ++rev, c.stamp, c.deleted ? 1 : 0, data);
    }
    db().prepare("UPDATE users SET sync_rev = ? WHERE id = ?").run(rev, userId);
    return { rev, rejected };
  });
}

/** How much the user has synced (bytes as stored). */
export function syncUsage(userId: string): { items: number; bytes: number } {
  return db()
    .prepare("SELECT COUNT(*) AS items, COALESCE(SUM(LENGTH(data)), 0) AS bytes FROM sync_items WHERE user_id = ? AND deleted = 0")
    .get(userId) as { items: number; bytes: number };
}

/** All of the user's synced data, decrypted (the account export). */
export function exportSync(userId: string): Record<SyncKind, unknown[]> {
  const out: Record<SyncKind, unknown[]> = { conversation: [], project: [], memory: [], settings: [] };
  const rows = db().prepare("SELECT kind, id, rev, stamp, deleted, data FROM sync_items WHERE user_id = ? AND deleted = 0 ORDER BY kind, id").all(userId) as unknown as Row[];
  for (const r of rows) out[r.kind].push(toItem(userId, r).data);
  return out;
}

/** Deletes all of the user's synced data (the account keeps working; the next sync starts over). */
export function clearSync(userId: string): void {
  transaction(() => {
    db().prepare("DELETE FROM sync_items WHERE user_id = ?").run(userId);
    db().prepare("UPDATE users SET sync_rev = sync_rev + 1 WHERE id = ?").run(userId);
  });
}
