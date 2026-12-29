import "server-only";

import { cleanSharedSession, SESSION_SHARE_LIMITS, SharedSessionError, type SharedSessionContent } from "@/lib/agent/session-share";
import { translator } from "@/lib/i18n/core";
import type { SharedCodeSession } from "@/lib/sharing/types";

import { newId, newToken, sha256 } from "../accounts/crypto";
import { all, count, get, run, transaction } from "../accounts/db";
import { AccountError, audit, type Client, type UserRow } from "../accounts/store";
import { mailEnabled } from "../mail/mail";

import { decrypt, encrypt, keyedHash } from "./crypto";

const errorText = translator("errors");

/**
 * Code sessions shared as read-only links (docs/product/sharing.md#code-session-links). The app sends the session already
 * stripped (lib/agent/session-share.ts); it is checked and stripped again here, then kept encrypted, bound to its row.
 * One row per session an account shared: sharing it again replaces what the link shows, **New link** replaces the token
 * (the old link stops working) and deleting it ends the link. Anyone with the link reads it and can report it; admins
 * remove it like a shared chat.
 */

interface Row {
  id: string;
  owner_id: string;
  source: string;
  title: string;
  data: string;
  link_hash: string | null;
  link_token: string | null;
  status: "active" | "removed";
  removed_reason: string;
  created_at: number;
  updated_at: number;
}

const titleContext = (id: string) => `code-share:${id}:title`;
const dataContext = (id: string) => `code-share:${id}:data`;
const linkContext = (id: string) => `code-share:${id}:link`;

/** The session's id on the owner's computer, hashed with the data key: the server never keeps it as it is. */
const sourceOf = (user: UserRow, source: unknown) => {
  if (typeof source !== "string" || !/^[\w:-]{1,120}$/.test(source)) throw new AccountError("A shared session needs the session's id.");
  return keyedHash("code-share-source", `${user.id}\0${source}`);
};

function view(r: Row): SharedCodeSession {
  const content = r.data ? (JSON.parse(decrypt(r.data, dataContext(r.id))) as SharedSessionContent) : null;
  return {
    id: r.id,
    title: decrypt(r.title, titleContext(r.id)),
    link: r.link_token ? decrypt(r.link_token, linkContext(r.id)) : null,
    diffs: content?.diffs ?? false,
    sessionUpdatedAt: content?.updatedAt ?? 0,
    status: r.status,
    removedReason: r.removed_reason,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

async function own(id: unknown, user: UserRow, lock = false): Promise<Row> {
  const r = typeof id === "string" ? await get<Row>(`SELECT * FROM shared_code_sessions WHERE id = ?${lock ? " FOR UPDATE" : ""}`, id) : undefined;
  // Another account's share answers exactly like one that doesn't exist.
  if (!r || r.owner_id !== user.id) throw new AccountError(errorText("sharing.sessionNotFound"), 404);
  return r;
}

function content(raw: unknown): SharedSessionContent {
  try {
    return cleanSharedSession(raw);
  } catch (e) {
    if (e instanceof SharedSessionError)
      throw e.message === "too-large" ? new AccountError(errorText("sharing.sessionTooLarge"), 413) : new AccountError(e.message, 400);
    throw e;
  }
}

/**
 * Shares a session as a link, or, when this account shared it before, replaces what its link shows (the link stays).
 * `session`: the app's `shareSession(...)` output.
 */
export async function shareCodeSession(user: UserRow, input: { source?: unknown; session?: unknown }, client: Client): Promise<SharedCodeSession> {
  // As for a chat: a link anyone can open waits for a confirmed address where the server can confirm one.
  if (mailEnabled() && user.email_verified_at === null) throw new AccountError(errorText("sharing.confirmEmail"), 403);
  const source = sourceOf(user, input.source);
  const s = content(input.session);
  const title = s.title || "Code session";
  const now = Date.now();
  return transaction(async () => {
    const old = await get<Row>("SELECT * FROM shared_code_sessions WHERE owner_id = ? AND source = ? FOR UPDATE", user.id, source);
    if (old) {
      if (old.status === "removed") throw new AccountError(errorText("sharing.sessionRemoved", { reason: old.removed_reason || "none" }), 410);
      await run(
        "UPDATE shared_code_sessions SET title = ?, data = ?, updated_at = ? WHERE id = ?",
        encrypt(title, titleContext(old.id)),
        encrypt(JSON.stringify(s), dataContext(old.id)),
        now,
        old.id,
      );
      await audit("share.code_update", { actor: user.id, target: old.id, ip: client.ip });
      return view((await get<Row>("SELECT * FROM shared_code_sessions WHERE id = ?", old.id))!);
    }
    const owned = await count("SELECT COUNT(*) AS n FROM shared_code_sessions WHERE owner_id = ?", user.id);
    if (owned >= SESSION_SHARE_LIMITS.perOwner) throw new AccountError(errorText("sharing.tooManySessions", { max: SESSION_SHARE_LIMITS.perOwner }), 409);
    const id = newId("cs");
    const token = newToken();
    await run(
      `INSERT INTO shared_code_sessions (id, owner_id, source, title, data, link_hash, link_token, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      user.id,
      source,
      encrypt(title, titleContext(id)),
      encrypt(JSON.stringify(s), dataContext(id)),
      sha256(token),
      encrypt(token, linkContext(id)),
      now,
      now,
    );
    await audit("share.code_create", { actor: user.id, target: id, ip: client.ip });
    return view((await get<Row>("SELECT * FROM shared_code_sessions WHERE id = ?", id))!);
  });
}

/** Your shared sessions, newest first; with `source`, only the one made from that session (or none). */
export async function listCodeShares(user: UserRow, source?: unknown): Promise<SharedCodeSession[]> {
  const rows =
    source === undefined
      ? await all<Row>("SELECT * FROM shared_code_sessions WHERE owner_id = ? ORDER BY updated_at DESC", user.id)
      : await all<Row>("SELECT * FROM shared_code_sessions WHERE owner_id = ? AND source = ?", user.id, sourceOf(user, source));
  return rows.map(view);
}

/** A new token for the link: the old link stops working at once. */
export async function newCodeShareLink(id: unknown, user: UserRow, client: Client): Promise<SharedCodeSession> {
  return transaction(async () => {
    const r = await own(id, user, true);
    if (r.status === "removed") throw new AccountError(errorText("sharing.sessionRemoved", { reason: r.removed_reason || "none" }), 410);
    const token = newToken();
    await run("UPDATE shared_code_sessions SET link_hash = ?, link_token = ? WHERE id = ?", sha256(token), encrypt(token, linkContext(r.id)), r.id);
    await audit("share.code_link", { actor: user.id, target: r.id, ip: client.ip });
    return view((await get<Row>("SELECT * FROM shared_code_sessions WHERE id = ?", r.id))!);
  });
}

/** Ends the link: the shared copy is deleted from the server. */
export async function deleteCodeShare(id: unknown, user: UserRow, client: Client) {
  const r = await own(id, user);
  await run("DELETE FROM shared_code_sessions WHERE id = ?", r.id);
  await audit("share.code_delete", { actor: user.id, target: r.id, ip: client.ip });
}

/** The live share behind a link token, or null (malformed, unknown, replaced, deleted or removed). */
export async function codeShareByToken(token: unknown): Promise<{ id: string; owner: string; content: SharedSessionContent } | null> {
  if (typeof token !== "string" || token.length < 20 || token.length > 100) return null;
  const r = await get<Row>("SELECT * FROM shared_code_sessions WHERE link_hash = ?", sha256(token));
  if (!r || r.status !== "active" || !r.data) return null;
  return { id: r.id, owner: r.owner_id, content: JSON.parse(decrypt(r.data, dataContext(r.id))) as SharedSessionContent };
}

export async function codeShareTitle(id: string): Promise<{ title: string; status: Row["status"]; owner: string } | null> {
  const r = await get<Row>("SELECT * FROM shared_code_sessions WHERE id = ?", id);
  return r ? { title: decrypt(r.title, titleContext(r.id)), status: r.status, owner: r.owner_id } : null;
}

/** An admin takedown: the session's copy and link go; the row keeps the reason, so sharing it again says why. */
export async function adminRemoveCodeShare(id: string, admin: UserRow, reason: string, client: Client) {
  const r = await get<Row>("SELECT id FROM shared_code_sessions WHERE id = ?", id);
  if (!r) throw new AccountError(errorText("sharing.sessionGone"), 409);
  await run(
    "UPDATE shared_code_sessions SET status = 'removed', removed_reason = ?, data = '', link_hash = NULL, link_token = NULL, updated_at = ? WHERE id = ?",
    reason.slice(0, 300),
    Date.now(),
    id,
  );
  await audit("admin.code_share_remove", { actor: admin.id, target: id, ip: client.ip, detail: { reason } });
}
