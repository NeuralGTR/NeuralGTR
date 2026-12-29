import { can, permissionsForPatch } from "@/lib/accounts/permissions";
import { userDetail } from "@/lib/server/accounts/admin";
import { adminRoute, body, json } from "@/lib/server/accounts/http";
import { AccountError, adminDeleteUser, adminUpdateUser, staffRoleOf, type AdminPatch } from "@/lib/server/accounts/store";
import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");

type P = { id: string };

export const GET = adminRoute<P>("users.view", async ({ target, staffRole }, { id }) => {
  await target(id, "users.view");
  const detail = await userDetail(id);
  if (!detail) throw new AccountError(errorText("accounts.noSuchAccount"), 404);
  // The account's recent audit entries are part of the audit log: only roles that may read it see them.
  return json(can(staffRole, "audit.view") ? detail : { ...detail, audit: [] });
});

/**
 * Role and staff role, status (suspend with a reason), name, email, daily limit, or `disable2fa: true`.
 * Each field needs its own permission, and any change to a staff account needs `staff.manage`.
 */
export const PATCH = adminRoute<P>("users.view", async ({ request, user, client, target, require }, { id }) => {
  const patch = await body<AdminPatch>(request);
  const t = await target(id, "users.view");
  const need = permissionsForPatch(patch, staffRoleOf(t) !== null);
  if (!need.length) throw new AccountError(errorText("admin.nothingToChange"));
  require(...need);
  if (id === user.id && (patch.role !== undefined || patch.staffRole !== undefined || patch.status !== undefined)) {
    throw new AccountError(errorText("admin.ownRole"), 409);
  }
  await adminUpdateUser(id, patch, user.id, client);
  return json(await userDetail(id));
});

export const DELETE = adminRoute<P>("users.delete", async ({ user, client, target }, { id }) => {
  if (id === user.id) throw new AccountError(errorText("admin.deleteOwn"), 409);
  await target(id, "users.delete");
  await adminDeleteUser(id, user.id, client);
  return json({ ok: true });
});
