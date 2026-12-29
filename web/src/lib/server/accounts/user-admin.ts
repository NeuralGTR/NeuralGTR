import "server-only";

/** Admin actions on accounts: role, status, limits, deletion; sweeping expired rows. */

import type { Role, UserStatus } from "@/lib/accounts/types";
import { parseStaffRole } from "@/lib/accounts/permissions";
import { cleanName, normalizeEmail } from "@/lib/accounts/validate";
import { run, transaction } from "./db";
import { AccountError, audit, cleanLimit, type Client, DAY_MS, staffRoleOf, type UserRow } from "./core";
import { activeAdmins, getUser, getUserByEmail, isActiveFullAdmin, uniqueEmail } from "./users";
import { clearTotp, revokeSessions } from "./auth";
import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");

export interface AdminPatch {
  role?: unknown;
  staffRole?: unknown;
  status?: unknown;
  reason?: unknown;
  name?: unknown;
  email?: unknown;
  dailyLimit?: unknown;
  disable2fa?: unknown;
}

/** Applies an admin's edit to an account. Keeps at least one active admin, and logs every change. */
export async function adminUpdateUser(targetId: string, patch: AdminPatch, actor: string, client: Client): Promise<UserRow> {
  return transaction(async () => {
    // The admin rows are locked first, so two admins demoting each other can't leave none.
    await run("SELECT id FROM users WHERE role = 'admin' FOR UPDATE");
    const user = await getUser(targetId);
    if (!user) throw new AccountError(errorText("accounts.noSuchAccount"), 404);
    const changes: Record<string, unknown> = {};
    const role = patch.role ?? user.role;
    if (role !== "user" && role !== "admin") throw new AccountError("Unknown role.");
    let staffRole = role === "admin" ? (staffRoleOf(user) ?? "viewer") : null;
    if (patch.staffRole !== undefined && role === "admin") {
      staffRole = parseStaffRole(patch.staffRole);
      if (!staffRole) throw new AccountError("Unknown staff role.");
    }
    const after: UserRow = { ...user, role: role as Role, staff_role: staffRole, status: (patch.status ?? user.status) as UserStatus };
    if (isActiveFullAdmin(user) && !isActiveFullAdmin(after) && (await activeAdmins()) <= 1) {
      throw new AccountError(errorText("admin.onlyAdminDemote"), 409);
    }

    if (role !== user.role || staffRole !== staffRoleOf(user)) {
      await run("UPDATE users SET role = ?, staff_role = ? WHERE id = ?", role, staffRole, targetId);
      if (role !== user.role) changes.role = role;
      if (staffRole !== staffRoleOf(user)) changes.staffRole = staffRole;
      // No longer staff: their console sessions end now (product sessions stay).
      if (role === "user") await run("DELETE FROM sessions WHERE user_id = ? AND surface = 'admin'", targetId);
    }
    if (patch.status !== undefined && patch.status !== user.status) {
      if (patch.status !== "active" && patch.status !== "suspended") throw new AccountError("Unknown status.");
      const reason = patch.status === "suspended" ? String(patch.reason ?? "").trim().slice(0, 300) : "";
      await run("UPDATE users SET status = ?, suspended_reason = ? WHERE id = ?", patch.status, reason, targetId);
      if (patch.status === "suspended") await revokeSessions(targetId);
      changes.status = patch.status;
      if (reason) changes.reason = reason;
    }
    if (patch.name !== undefined) {
      await run("UPDATE users SET name = ? WHERE id = ?", cleanName(patch.name), targetId);
      changes.name = cleanName(patch.name);
    }
    if (patch.email !== undefined) {
      const email = normalizeEmail(patch.email);
      if (!email) throw new AccountError(errorText("accounts.validEmail"));
      if (email !== user.email) {
        if (await getUserByEmail(email)) throw new AccountError(errorText("accounts.emailTaken"), 409);
        await run("UPDATE users SET email = ? WHERE id = ?", email, targetId);
        changes.email = email;
      }
    }
    if (patch.dailyLimit !== undefined) {
      const limit = cleanLimit(patch.dailyLimit);
      await run("UPDATE users SET daily_limit = ? WHERE id = ?", limit, targetId);
      changes.dailyLimit = limit;
    }
    if (patch.disable2fa === true && user.totp_secret) {
      await clearTotp(targetId);
      changes.twoFactor = false;
    }
    if (Object.keys(changes).length) {
      await run("UPDATE users SET updated_at = ? WHERE id = ?", Date.now(), targetId);
      await audit("admin.user_update", { actor, target: targetId, ip: client.ip, detail: changes });
    }
    return (await getUser(targetId))!;
  }).catch((e) => {
    throw uniqueEmail(e);
  });
}

export async function adminDeleteUser(targetId: string, actor: string, client: Client) {
  await transaction(async () => {
    await run("SELECT id FROM users WHERE role = 'admin' FOR UPDATE");
    const user = await getUser(targetId);
    if (!user) throw new AccountError(errorText("accounts.noSuchAccount"), 404);
    if (isActiveFullAdmin(user) && (await activeAdmins()) <= 1) {
      throw new AccountError(errorText("admin.onlyAdmin"), 409);
    }
    await run("DELETE FROM users WHERE id = ?", targetId);
    await audit("admin.user_delete", { actor, target: targetId, ip: client.ip, detail: { email: user.email } });
  });
}

/** Drops expired sessions and used/expired reset links (run now and then; cheap). */
export async function sweepExpired() {
  const now = Date.now();
  await run("DELETE FROM sessions WHERE expires_at < ?", now);
  await run("DELETE FROM auth_challenges WHERE expires_at < ?", now);
  await run("DELETE FROM device_links WHERE expires_at < ?", now);
  await run("DELETE FROM oauth_states WHERE expires_at < ?", now);
  await run("DELETE FROM password_resets WHERE expires_at < ? OR used_at IS NOT NULL", now - DAY_MS);
  await run("DELETE FROM email_verifications WHERE expires_at < ?", now);
}
