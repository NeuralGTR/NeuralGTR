import "server-only";

import { translator } from "@/lib/i18n/core";
import { connectionId, PROVIDERS, type ResolvedConnection } from "@/lib/models/providers";
import { MODEL_SHARE_LIMITS, type JoinedModelShare, type ModelShareInvite, type OwnedModelShare } from "@/lib/sharing/model-shares";

import { newToken, sha256 } from "../accounts/crypto";
import { all, count, get, run, transaction } from "../accounts/db";
import { AccountError, audit, type Client, type UserRow } from "../accounts/store";
import { mailEnabled } from "../mail/mail";
import { accountConnections, listConnections } from "../providers/store";

import { decrypt, encrypt } from "./crypto";

const errorText = translator("errors");

/**
 * Shared models (docs/product/sharing.md#shared-models). An owner offers one of their account's provider connections
 * (some or all of its models) to other accounts through an invite link. A member's model requests get the connection
 * as one of their own (lib/server/providers/context.ts), with the owner's key decrypted on the server for that request
 * only; it is never listed or sent to the member's browser or app. Every request a member makes is counted against the
 * share's daily limit here, before it reaches the provider (`claimSharedRequest`). Off unless NEURALGTR_SHARED_MODELS=1.
 */

export const sharedModelsOn = () => process.env.NEURALGTR_SHARED_MODELS === "1";

export function requireSharedModels() {
  if (!sharedModelsOn()) throw new AccountError(errorText("modelShares.notFound"), 404);
}

interface ShareRow {
  id: string;
  owner_id: string;
  connection_id: string;
  name: string;
  models: string;
  per_day: number;
  max_members: number;
  link_hash: string | null;
  link_token: string | null;
  created_at: number;
  updated_at: number;
}

/** Counts are kept per UTC day, and for a month so the owner can look back; older ones are deleted as new ones come. */
export const shareDay = (now: number) => new Date(now).toISOString().slice(0, 10);
const KEEP_DAYS = 30;
const linkContext = (id: string) => `model-share:${id}:link`;
const displayName = (name: string | null, email: string | null) => name?.trim() || email?.split("@")[0] || "Deleted account";

const shareRow = (id: string) => get<ShareRow>("SELECT * FROM model_shares WHERE id = ?", id);

async function ownedRow(id: unknown, user: UserRow): Promise<ShareRow> {
  const row = typeof id === "string" ? await shareRow(id) : undefined;
  if (!row || row.owner_id !== user.id) throw new AccountError(errorText("modelShares.notFound"), 404);
  return row;
}

/** The terms an owner sent, checked once here: a name, which models, how many requests a day and how many people. */
function cleanTerms(raw: unknown, was?: { name: string; models: string[]; perDay: number; maxMembers: number }) {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const name = typeof o.name === "string" ? o.name.trim().slice(0, MODEL_SHARE_LIMITS.name) : (was?.name ?? "");
  if (!name) throw new AccountError(errorText("modelShares.needName"));
  const models = Array.isArray(o.models)
    ? [...new Set(o.models.filter((m): m is string => typeof m === "string" && m.trim().length > 0 && m.length <= 200).map((m) => m.trim()))].slice(
        0,
        MODEL_SHARE_LIMITS.models,
      )
    : (was?.models ?? []);
  if (!models.length) throw new AccountError(errorText("modelShares.needModels"));
  const int = (v: unknown, fallback: number, max: number) =>
    typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(0, Math.floor(v))) : fallback;
  const perDay = int(o.perDay, was?.perDay ?? 200, MODEL_SHARE_LIMITS.perDay);
  const maxMembers = Math.max(1, int(o.maxMembers, was?.maxMembers ?? 20, MODEL_SHARE_LIMITS.members));
  return { name, models, perDay, maxMembers };
}

/** A new share id: also the connection id in members' model ids (`ext:<id>:<model>`), so it has that shape. */
async function newShareId(): Promise<string> {
  for (;;) {
    const id = connectionId();
    if (!(await shareRow(id))) return id;
  }
}

const memberCount = (id: string) => count("SELECT COUNT(*) AS n FROM model_share_members WHERE share_id = ?", id);

/** Shares one of your account's connections. The invite link is made at once. */
export async function createModelShare(user: UserRow, raw: unknown, client: Client): Promise<OwnedModelShare> {
  // Like a shared chat, it waits for a confirmed address where the server can confirm one.
  if (mailEnabled() && user.email_verified_at === null) throw new AccountError(errorText("sharing.confirmEmail"), 403);
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const conn = (await listConnections(user.id)).find((c) => c.id === o.connection);
  if (!conn) throw new AccountError(errorText("modelShares.noConnection"), 404);
  const terms = cleanTerms(raw);
  const id = await newShareId();
  const token = newToken();
  return transaction(async () => {
    await run("SELECT id FROM users WHERE id = ? FOR UPDATE", user.id);
    const owned = await count("SELECT COUNT(*) AS n FROM model_shares WHERE owner_id = ?", user.id);
    if (owned >= MODEL_SHARE_LIMITS.sharesPerOwner)
      throw new AccountError(
        errorText("modelShares.tooMany", {
          max: MODEL_SHARE_LIMITS.sharesPerOwner,
        }),
        409,
      );
    const now = Date.now();
    await run(
      `INSERT INTO model_shares (id, owner_id, connection_id, name, models, per_day, max_members, link_hash, link_token, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      user.id,
      conn.id,
      terms.name,
      JSON.stringify(terms.models),
      terms.perDay,
      terms.maxMembers,
      sha256(token),
      encrypt(token, linkContext(id)),
      now,
      now,
    );
    await audit("model-share.create", {
      actor: user.id,
      target: id,
      ip: client.ip,
      detail: { kind: conn.kind, host: new URL(conn.baseUrl).host },
    });
    return (await ownedView(user.id, (await shareRow(id))!))!;
  });
}

/**
 * Changes a share's terms, or its link: `link: "new"` makes a new one (the old stops working), `link: "off"` turns it
 * off (people already in stay).
 */
export async function updateModelShare(user: UserRow, raw: unknown, client: Client): Promise<OwnedModelShare> {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const row = await ownedRow(o.id, user);
  const terms = cleanTerms(o, {
    name: row.name,
    models: JSON.parse(row.models) as string[],
    perDay: row.per_day,
    maxMembers: row.max_members,
  });
  let hash = row.link_hash;
  let token = row.link_token;
  if (o.link === "new") {
    const t = newToken();
    hash = sha256(t);
    token = encrypt(t, linkContext(row.id));
  } else if (o.link === "off") {
    hash = null;
    token = null;
  }
  await run(
    "UPDATE model_shares SET name = ?, models = ?, per_day = ?, max_members = ?, link_hash = ?, link_token = ?, updated_at = ? WHERE id = ?",
    terms.name,
    JSON.stringify(terms.models),
    terms.perDay,
    terms.maxMembers,
    hash,
    token,
    Date.now(),
    row.id,
  );
  await audit("model-share.update", {
    actor: user.id,
    target: row.id,
    ip: client.ip,
    ...(o.link === "new" || o.link === "off" ? { detail: { link: o.link } } : {}),
  });
  return (await ownedView(user.id, (await shareRow(row.id))!))!;
}

export async function deleteModelShare(user: UserRow, id: unknown, client: Client): Promise<void> {
  const row = await ownedRow(id, user);
  await run("DELETE FROM model_shares WHERE id = ?", row.id);
  await audit("model-share.delete", {
    actor: user.id,
    target: row.id,
    ip: client.ip,
  });
}

/** The owner's connection went: so do the shares of it, rather than leaving members with models that can't answer. */
export async function deleteSharesOf(ownerId: string, connection: string): Promise<void> {
  await run("DELETE FROM model_shares WHERE owner_id = ? AND connection_id = ?", ownerId, connection);
}

/** Takes someone out of a share: the owner removing a member, or a member leaving. */
export async function removeShareMember(user: UserRow, shareId: unknown, memberId: unknown, client: Client): Promise<void> {
  const row = typeof shareId === "string" ? await shareRow(shareId) : undefined;
  const who = typeof memberId === "string" && memberId ? memberId : user.id;
  if (!row || (row.owner_id !== user.id && who !== user.id)) throw new AccountError(errorText("modelShares.notFound"), 404);
  if (!(await run("DELETE FROM model_share_members WHERE share_id = ? AND user_id = ?", row.id, who)))
    throw new AccountError(errorText("modelShares.notMember"), 404);
  await audit(who === user.id ? "model-share.leave" : "model-share.remove", {
    actor: user.id,
    target: row.id,
    ip: client.ip,
  });
}

const byToken = (token: unknown) =>
  typeof token === "string" && token.length >= 20 && token.length <= 100
    ? get<ShareRow>("SELECT * FROM model_shares WHERE link_hash = ?", sha256(token))
    : Promise.resolve(undefined);

/** What an invite link offers, for the page that asks before joining. */
export async function previewInvite(user: UserRow, token: unknown): Promise<ModelShareInvite> {
  const row = await byToken(token);
  if (!row) throw new AccountError(errorText("modelShares.badLink"), 404);
  const [owner, conn, member] = await Promise.all([
    get<{ name: string | null; email: string | null }>("SELECT name, email FROM users WHERE id = ?", row.owner_id),
    listConnections(row.owner_id).then((list) => list.find((c) => c.id === row.connection_id)),
    get("SELECT 1 FROM model_share_members WHERE share_id = ? AND user_id = ?", row.id, user.id),
  ]);
  if (!conn) throw new AccountError(errorText("modelShares.badLink"), 404);
  return {
    id: row.id,
    name: row.name,
    owner: displayName(owner?.name ?? null, owner?.email ?? null),
    provider: PROVIDERS[conn.kind].editableUrl ? null : PROVIDERS[conn.kind].label,
    models: JSON.parse(row.models) as string[],
    perDay: row.per_day,
    joined: row.owner_id === user.id || !!member,
  };
}

export async function joinModelShare(user: UserRow, token: unknown, client: Client): Promise<JoinedModelShare> {
  const row = await byToken(token);
  if (!row) throw new AccountError(errorText("modelShares.badLink"), 404);
  if (row.owner_id === user.id) throw new AccountError(errorText("modelShares.ownShare"), 409);
  await transaction(async () => {
    await run("SELECT id FROM model_shares WHERE id = ? FOR UPDATE", row.id);
    if (await get("SELECT 1 FROM model_share_members WHERE share_id = ? AND user_id = ?", row.id, user.id)) return;
    if ((await memberCount(row.id)) >= row.max_members) throw new AccountError(errorText("modelShares.full"), 409);
    await run("INSERT INTO model_share_members (share_id, user_id, added_at) VALUES (?, ?, ?)", row.id, user.id, Date.now());
    await audit("model-share.join", {
      actor: user.id,
      target: row.id,
      ip: client.ip,
    });
  });
  return (await joinedShares(user.id)).find((s) => s.id === row.id)!;
}

async function ownedView(ownerId: string, row: ShareRow): Promise<OwnedModelShare | null> {
  const conn = (await listConnections(ownerId)).find((c) => c.id === row.connection_id);
  const members = await all<{
    id: string;
    name: string | null;
    email: string | null;
    added_at: number;
    used: number | null;
  }>(
    `SELECT u.id, u.name, u.email, m.added_at, d.requests AS used FROM model_share_members m JOIN users u ON u.id = m.user_id
     LEFT JOIN model_share_usage d ON d.share_id = m.share_id AND d.user_id = m.user_id AND d.day = ?
     WHERE m.share_id = ? ORDER BY m.added_at`,
    shareDay(Date.now()),
    row.id,
  );
  return {
    id: row.id,
    name: row.name,
    connection: row.connection_id,
    connectionLabel: conn?.label ?? "",
    models: JSON.parse(row.models) as string[],
    perDay: row.per_day,
    maxMembers: row.max_members,
    token: row.link_token ? decrypt(row.link_token, linkContext(row.id)) : null,
    members: members.map((m) => ({
      id: m.id,
      name: displayName(m.name, m.email),
      email: m.email ?? "",
      addedAt: m.added_at,
      usedToday: Number(m.used ?? 0),
    })),
    createdAt: row.created_at,
  };
}

export async function ownedShares(ownerId: string): Promise<OwnedModelShare[]> {
  await run("DELETE FROM model_share_usage WHERE day < ?", shareDay(Date.now() - KEEP_DAYS * 86_400_000));
  const rows = await all<ShareRow>("SELECT * FROM model_shares WHERE owner_id = ? ORDER BY created_at", ownerId);
  return (await Promise.all(rows.map((r) => ownedView(ownerId, r)))).filter((s): s is OwnedModelShare => !!s);
}

export async function joinedShares(userId: string): Promise<JoinedModelShare[]> {
  const rows = await all<
    ShareRow & {
      owner_name: string | null;
      owner_email: string | null;
      used: number | null;
    }
  >(
    `SELECT s.*, u.name AS owner_name, u.email AS owner_email, d.requests AS used FROM model_share_members m
     JOIN model_shares s ON s.id = m.share_id JOIN users u ON u.id = s.owner_id
     LEFT JOIN model_share_usage d ON d.share_id = s.id AND d.user_id = m.user_id AND d.day = ?
     WHERE m.user_id = ? ORDER BY m.added_at`,
    shareDay(Date.now()),
    userId,
  );
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    owner: displayName(r.owner_name, r.owner_email),
    models: JSON.parse(r.models) as string[],
    perDay: r.per_day,
    usedToday: Number(r.used ?? 0),
  }));
}

/** How a member's model list and the "this chat goes to" note name a shared connection: its name and who shares it. */
export const sharedLabel = (name: string, owner: string) => `${name} (shared by ${owner})`;

/**
 * The shares a member is in, as connections of their own for one request, each with the owner's key. Left out: a share
 * whose owner's connection is gone or can't be decrypted. Nothing while the flag is off.
 */
export async function memberConnections(userId: string): Promise<ResolvedConnection[]> {
  if (!sharedModelsOn()) return [];
  const rows = await all<ShareRow & { owner_name: string | null; owner_email: string | null }>(
    `SELECT s.*, u.name AS owner_name, u.email AS owner_email FROM model_share_members m
     JOIN model_shares s ON s.id = m.share_id JOIN users u ON u.id = s.owner_id WHERE m.user_id = ?`,
    userId,
  );
  const owners = new Map<string, Promise<ResolvedConnection[]>>();
  const out: ResolvedConnection[] = [];
  for (const r of rows) {
    if (!owners.has(r.owner_id))
      owners.set(
        r.owner_id,
        accountConnections(r.owner_id).catch(() => []),
      );
    const conn = (await owners.get(r.owner_id)!).find((c) => c.id === r.connection_id);
    if (!conn) continue;
    out.push({
      ...conn,
      id: r.id,
      label: sharedLabel(r.name, displayName(r.owner_name, r.owner_email)),
      models: JSON.parse(r.models) as string[],
      share: { id: r.id, member: userId, perDay: r.per_day },
    });
  }
  return out;
}

/**
 * Counts one request of a member, or refuses it when today's are used up. One statement, so two tabs or a burst of tool
 * calls can't both take the last one.
 */
export async function claimSharedRequest(
  share: NonNullable<ResolvedConnection["share"]>,
  now = Date.now(),
): Promise<{ ok: true } | { ok: false; error: string }> {
  // Still in it: a member removed a moment ago, or a share deleted, gets nothing more.
  const row = await get<{ per_day: number }>(
    "SELECT s.per_day FROM model_shares s JOIN model_share_members m ON m.share_id = s.id WHERE s.id = ? AND m.user_id = ?",
    share.id,
    share.member,
  );
  if (!row) return { ok: false, error: errorText("modelShares.notFound") };
  const counted = await get<{ requests: number }>(
    `INSERT INTO model_share_usage (share_id, user_id, day, requests) VALUES (?, ?, ?, 1)
     ON CONFLICT (share_id, user_id, day) DO UPDATE SET requests = model_share_usage.requests + 1
     ${row.per_day > 0 ? "WHERE model_share_usage.requests < ?" : ""}
     RETURNING requests`,
    share.id,
    share.member,
    shareDay(now),
    ...(row.per_day > 0 ? [row.per_day] : []),
  );
  return counted
    ? { ok: true }
    : {
        ok: false,
        error: errorText("modelShares.limit", { perDay: row.per_day }),
      };
}
