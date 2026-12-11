import "server-only";

/** Invite codes for invite-only sign-up. */

import type { Invite } from "@/lib/accounts/types";
import { newInviteCode } from "./crypto";
import { all, run } from "./db";
import { AccountError, audit, type Client, DAY_MS } from "./core";
import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");

export interface InviteRow {
  code: string;
  note: string;
  created_by: string | null;
  created_at: number;
  expires_at: number | null;
  max_uses: number;
  uses: number;
  revoked: number;
}

export async function createInvite(actor: string, opts: { note?: unknown; maxUses?: unknown; days?: unknown }, client: Client): Promise<Invite> {
  const maxUses = Math.round(Number(opts.maxUses ?? 1));
  if (!Number.isFinite(maxUses) || maxUses < 1 || maxUses > 10_000) throw new AccountError(errorText("admin.inviteUses"));
  const days = opts.days === null || opts.days === undefined || opts.days === "" ? null : Number(opts.days);
  if (days !== null && (!Number.isFinite(days) || days <= 0 || days > 3650)) throw new AccountError(errorText("admin.inviteExpiry"));
  const code = newInviteCode();
  await run(
    "INSERT INTO invites (code, note, created_by, created_at, expires_at, max_uses) VALUES (?, ?, ?, ?, ?, ?)",
    code,
    String(opts.note ?? "").trim().slice(0, 200),
    actor,
    Date.now(),
    days ? Date.now() + days * DAY_MS : null,
    maxUses,
  );
  await audit("admin.invite_create", { actor, ip: client.ip, detail: { code, maxUses, days } });
  return (await listInvites()).find((i) => i.code === code)!;
}

export async function listInvites(): Promise<Invite[]> {
  const rows = await all<InviteRow & { creator: string | null }>(
    "SELECT i.*, u.email AS creator FROM invites i LEFT JOIN users u ON u.id = i.created_by ORDER BY i.created_at DESC",
  );
  return rows.map((r) => ({
    code: r.code,
    note: r.note,
    createdAt: r.created_at,
    expiresAt: r.expires_at,
    maxUses: r.max_uses,
    uses: r.uses,
    revoked: !!r.revoked,
    createdBy: r.creator,
  }));
}

export async function revokeInvite(code: string, actor: string, client: Client): Promise<boolean> {
  const changed = (await run("UPDATE invites SET revoked = 1 WHERE code = ?", code)) > 0;
  if (changed) await audit("admin.invite_revoke", { actor, ip: client.ip, detail: { code } });
  return changed;
}
