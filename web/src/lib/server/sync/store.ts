import "server-only";

import { randomBytes } from "node:crypto";

import { ID_PATTERN, MAX_TEXT_IDS, OPT_IN, SYNC_KINDS, type PullResponse, type PushResponse, type SyncItem, type SyncKind, type TextsResponse } from "@/lib/sync/types";

import { all, count, get, run, transaction } from "../accounts/db";
import { AccountError } from "../accounts/store";
import { decrypt, decryptWith, encrypt, encryptWith } from "../sharing/crypto";
import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");

/**
 * Account sync storage (docs/product/sync.md): a signed-in user's chats, projects, memories and settings,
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
export async function userKey(userId: string): Promise<Buffer> {
  const hit = keys.get(userId);
  if (hit) return hit;
  const ctx = `user-key:${userId}`;
  let row = await get<{ data_key: string | null }>("SELECT data_key FROM users WHERE id = ?", userId);
  if (!row) throw new AccountError(errorText("accounts.noSuchAccount"), 404);
  if (!row.data_key) {
    // Only the first writer's key sticks (`data_key IS NULL`); everyone then reads that one.
    await run("UPDATE users SET data_key = ? WHERE id = ? AND data_key IS NULL", encrypt(randomBytes(32).toString("base64"), ctx), userId);
    row = (await get<{ data_key: string }>("SELECT data_key FROM users WHERE id = ?", userId))!;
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

function toItem(key: Buffer, userId: string, r: Row): SyncItem {
  if (r.deleted) return { kind: r.kind, id: r.id, stamp: r.stamp, deleted: true };
  return { kind: r.kind, id: r.id, stamp: r.stamp, data: JSON.parse(decryptWith(key, r.data, context(userId, r.kind, r.id))) };
}

const currentRev = async (userId: string) => (await get<{ sync_rev: number }>("SELECT sync_rev FROM users WHERE id = ?", userId))!.sync_rev;

/** Rows read per query while pulling (the 8 MB cap usually ends a pull first). */
const PULL_BATCH = 100;

/**
 * Everything written after revision `since`, oldest first, up to about 8 MB. The `OPT_IN` kinds only when in `extra`:
 * clients from before them would read one as some other kind. Knowledge texts never (`pullTexts`).
 */
export async function pull(userId: string, since: number, extra: readonly SyncKind[] = []): Promise<PullResponse> {
  const left: SyncKind[] = ["knowledge-text", ...(Object.keys(OPT_IN) as SyncKind[]).filter((k) => !extra.includes(k))];
  const skip = ` AND kind NOT IN (${left.map(() => "?").join(", ")})`;
  const key = await userKey(userId);
  const items: SyncItem[] = [];
  let size = 0;
  let last = Math.max(0, Math.floor(since) || 0);
  let more = false;
  // Read in batches rather than all at once, so a large account doesn't load every row into memory.
  outer: for (;;) {
    const rows = await all<Row>(
      `SELECT kind, id, rev, stamp, deleted, data FROM sync_items WHERE user_id = ? AND rev > ?${skip} ORDER BY rev LIMIT ?`,
      userId,
      last,
      ...left,
      PULL_BATCH,
    );
    for (const r of rows) {
      if (items.length && size + r.data.length > PULL_MAX) {
        more = true;
        break outer;
      }
      items.push(toItem(key, userId, r));
      size += r.data.length;
      last = r.rev;
    }
    if (rows.length < PULL_BATCH) break;
  }
  return { rev: more ? last : Math.max(last, await currentRev(userId)), items, more };
}

/** The texts of knowledge base documents by id, up to about 8 MB (at least one); the rest are named in `left`. */
export async function pullTexts(userId: string, ids: string[]): Promise<TextsResponse> {
  if (!ids.length || ids.length > MAX_TEXT_IDS || !ids.every((id) => ID_PATTERN.test(id))) throw new AccountError(`Ask for 1-${MAX_TEXT_IDS} texts.`, 400);
  const key = await userKey(userId);
  const texts: TextsResponse["texts"] = [];
  const left: string[] = [];
  let size = 0;
  for (const id of new Set(ids)) {
    if (size > PULL_MAX) {
      left.push(id);
      continue;
    }
    const row = await get<Row>("SELECT kind, id, rev, stamp, deleted, data FROM sync_items WHERE user_id = ? AND kind = 'knowledge-text' AND id = ? AND deleted = 0", userId, id);
    if (!row) continue;
    size += row.data.length;
    const { text } = toItem(key, userId, row).data as { text?: unknown };
    if (typeof text === "string") texts.push({ id, text });
  }
  return { texts, left };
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
  if (json.length > ITEM_MAX) throw new AccountError(errorText("sync.itemTooLarge", { mb: ITEM_MAX / MB }), 413);
  return { kind: c.kind as SyncKind, id: c.id, stamp: Math.floor(stamp), deleted, json };
}

/**
 * Saves changes. Each is kept unless the server already has a newer stamp for that item, in which
 * case it is refused and the newer version is returned. All or nothing; over quota refuses all.
 */
export async function push(userId: string, changes: unknown): Promise<PushResponse> {
  if (!Array.isArray(changes)) throw new AccountError("changes must be a list.", 400);
  if (changes.length > PUSH_MAX_ITEMS) throw new AccountError(`At most ${PUSH_MAX_ITEMS} changes at a time.`, 400);
  const list = changes.map(validate);
  const key = await userKey(userId);
  return transaction(async () => {
    // The user's row is locked first, so two devices pushing at once take turns: revisions stay in
    // order and the quota can't be passed by both together.
    let rev = (await get<{ sync_rev: number }>("SELECT sync_rev FROM users WHERE id = ? FOR UPDATE", userId))!.sync_rev;
    let used = await count("SELECT COALESCE(SUM(LENGTH(data)), 0) AS n FROM sync_items WHERE user_id = ?", userId);
    const rejected: SyncItem[] = [];
    for (const c of list) {
      const old = await get<Row>("SELECT kind, id, rev, stamp, deleted, data FROM sync_items WHERE user_id = ? AND kind = ? AND id = ?", userId, c.kind, c.id);
      if (old && old.stamp > c.stamp) {
        rejected.push(toItem(key, userId, old));
        continue;
      }
      const data = c.deleted ? "" : encryptWith(key, c.json, context(userId, c.kind, c.id));
      used += data.length - (old?.data.length ?? 0);
      if (used > QUOTA) throw new AccountError(errorText("sync.quota", { mb: QUOTA / MB }), 413);
      await run(
        `INSERT INTO sync_items (user_id, kind, id, rev, stamp, deleted, data) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (user_id, kind, id) DO UPDATE SET rev = excluded.rev, stamp = excluded.stamp, deleted = excluded.deleted, data = excluded.data`,
        userId,
        c.kind,
        c.id,
        ++rev,
        c.stamp,
        c.deleted ? 1 : 0,
        data,
      );
    }
    await run("UPDATE users SET sync_rev = ? WHERE id = ?", rev, userId);
    return { rev, rejected };
  });
}

/** The account's Code session copies (`code-session`, not deleted): each id with the computer that wrote it and when it last changed. */
export async function codeSessionOwners(userId: string): Promise<Map<string, { computer: string; updatedAt: number }>> {
  const rows = await all<Row>("SELECT kind, id, rev, stamp, deleted, data FROM sync_items WHERE user_id = ? AND kind = 'code-session' AND deleted = 0", userId);
  if (!rows.length) return new Map();
  const key = await userKey(userId);
  return new Map(
    rows.map((r) => {
      const d = (toItem(key, userId, r).data ?? {}) as { computer?: { id?: unknown }; updatedAt?: unknown };
      return [r.id, { computer: String(d.computer?.id ?? ""), updatedAt: Number(d.updatedAt) || 0 }];
    }),
  );
}

/** How much the user has synced (bytes as stored). */
export async function syncUsage(userId: string): Promise<{ items: number; bytes: number }> {
  return (await get<{ items: number; bytes: number }>(
    "SELECT COUNT(*) AS items, COALESCE(SUM(LENGTH(data)), 0) AS bytes FROM sync_items WHERE user_id = ? AND deleted = 0",
    userId,
  ))!;
}

/** All of the user's synced data, decrypted (the account export). */
export async function exportSync(userId: string): Promise<Record<SyncKind, unknown[]>> {
  const out: Record<SyncKind, unknown[]> = { conversation: [], project: [], memory: [], settings: [], "code-session": [], preferences: [], knowledge: [], "knowledge-text": [] };
  const rows = await all<Row>("SELECT kind, id, rev, stamp, deleted, data FROM sync_items WHERE user_id = ? AND deleted = 0 ORDER BY kind, id", userId);
  if (!rows.length) return out;
  const key = await userKey(userId);
  // A text names its document, so the export's reader can match it to its base's list.
  for (const r of rows) out[r.kind].push(r.kind === "knowledge-text" ? { id: r.id, ...(toItem(key, userId, r).data as object) } : toItem(key, userId, r).data);
  return out;
}

/** Deletes all of the user's synced data (the account keeps working; the next sync starts over). */
export async function clearSync(userId: string): Promise<void> {
  await transaction(async () => {
    await run("DELETE FROM sync_items WHERE user_id = ?", userId);
    await run("UPDATE users SET sync_rev = sync_rev + 1 WHERE id = ?", userId);
  });
}
