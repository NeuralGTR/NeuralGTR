/**
 * Staff roles and what each may do in the admin console (docs/product/accounts.md#staff-roles). Shared by
 * the admin routes (which enforce it) and the console (which hides what a role can't use).
 *
 * An account with `role: "admin"` is staff: it can sign in to the console. Its `staffRole` says how
 * much it may do there. Existing admins are full admins (`admin`), so nothing changes for them.
 */

export type StaffRole = "admin" | "moderator" | "support" | "viewer";

export const STAFF_ROLES: readonly StaffRole[] = ["admin", "moderator", "support", "viewer"];

export type Permission =
  | "overview.view"
  | "users.view"
  | "users.manage" // name, email, daily limit, set-password links, sign out, turn off two-step, add accounts
  | "users.suspend"
  | "users.delete"
  | "staff.manage" // make or remove staff, change staff roles, act on staff accounts, end console sessions
  | "reports.view"
  | "reports.resolve"
  | "invites.view"
  | "invites.manage"
  | "audit.view"
  | "settings.view"
  | "settings.manage"
  | "system.view"
  | "data.export";

const ALL: Permission[] = [
  "overview.view",
  "users.view",
  "users.manage",
  "users.suspend",
  "users.delete",
  "staff.manage",
  "reports.view",
  "reports.resolve",
  "invites.view",
  "invites.manage",
  "audit.view",
  "settings.view",
  "settings.manage",
  "system.view",
  "data.export",
];

const GRANTS: Record<StaffRole, ReadonlySet<Permission>> = {
  admin: new Set(ALL),
  moderator: new Set(["overview.view", "users.view", "users.suspend", "reports.view", "reports.resolve", "audit.view", "system.view"]),
  support: new Set(["overview.view", "users.view", "users.manage", "invites.view", "invites.manage", "audit.view"]),
  viewer: new Set(["overview.view", "users.view", "reports.view", "invites.view", "system.view"]),
};

export const STAFF_ROLE_INFO: Record<StaffRole, { label: string; summary: string }> = {
  admin: { label: "Admin", summary: "Everything: staff, settings, deleting accounts, exports." },
  moderator: { label: "Moderator", summary: "Reports about shared chats, suspending accounts, the audit log and system health." },
  support: { label: "Support", summary: "Helping people: account details, set-password links, signing out, invites, the audit log." },
  viewer: { label: "Viewer", summary: "Read-only: the overview, accounts, reports, invites and system health." },
};

export const PERMISSION_LABELS: Record<Permission, string> = {
  "overview.view": "See the overview",
  "users.view": "See accounts and their usage",
  "users.manage": "Edit accounts, make set-password links, sign people out",
  "users.suspend": "Suspend and restore accounts",
  "users.delete": "Delete accounts",
  "staff.manage": "Manage staff and their console sessions",
  "reports.view": "See reports",
  "reports.resolve": "Close reports, remove shared chats",
  "invites.view": "See invites",
  "invites.manage": "Create and revoke invites",
  "audit.view": "See the audit log",
  "settings.view": "See site settings",
  "settings.manage": "Change site settings",
  "system.view": "See system health",
  "data.export": "Export accounts and the audit log (CSV)",
};

export const ALL_PERMISSIONS: readonly Permission[] = ALL;

export function parseStaffRole(v: unknown): StaffRole | null {
  return typeof v === "string" && (STAFF_ROLES as readonly string[]).includes(v) ? (v as StaffRole) : null;
}

/** Whether a staff role has a permission. Unknown or missing roles have none. */
export function can(role: StaffRole | null | undefined, perm: Permission): boolean {
  return !!role && GRANTS[role]?.has(perm) === true;
}

/** The fields an admin may send to change an account (PATCH /api/admin/users/[id]). */
export interface UserPatchFields {
  role?: unknown;
  staffRole?: unknown;
  status?: unknown;
  name?: unknown;
  email?: unknown;
  dailyLimit?: unknown;
  disable2fa?: unknown;
}

/**
 * The permissions a change to an account needs. Anything done to a staff account also needs
 * `staff.manage`: otherwise support could change an admin's email, make a set-password link for it
 * and take the account over.
 */
export function permissionsForPatch(patch: UserPatchFields, targetIsStaff: boolean): Permission[] {
  const need = new Set<Permission>();
  if (patch.role !== undefined || patch.staffRole !== undefined) need.add("staff.manage");
  if (patch.status !== undefined) need.add("users.suspend");
  if (patch.name !== undefined || patch.email !== undefined || patch.dailyLimit !== undefined || patch.disable2fa !== undefined) {
    need.add("users.manage");
  }
  if (targetIsStaff && need.size) need.add("staff.manage");
  return [...need];
}

/** The permissions an action on an account needs, adding `staff.manage` when the account is staff. */
export function permissionsFor(perm: Permission, targetIsStaff: boolean): Permission[] {
  return targetIsStaff && perm !== "users.view" ? [perm, "staff.manage"] : [perm];
}
