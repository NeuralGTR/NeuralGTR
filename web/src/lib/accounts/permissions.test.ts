import { describe, expect, it } from "vitest";

import { ALL_PERMISSIONS, STAFF_ROLES, can, parseStaffRole, permissionsFor, permissionsForPatch } from "./permissions";

describe("staff roles", () => {
  it("gives full admins everything and unknown roles nothing", () => {
    for (const p of ALL_PERMISSIONS) expect(can("admin", p)).toBe(true);
    expect(can(null, "overview.view")).toBe(false);
    expect(can(undefined, "users.view")).toBe(false);
  });

  it("keeps staff management, settings, deletion and exports with full admins", () => {
    for (const role of STAFF_ROLES.filter((r) => r !== "admin")) {
      for (const p of ["staff.manage", "settings.manage", "users.delete", "data.export"] as const) expect(can(role, p)).toBe(false);
    }
  });

  it("splits the work between moderators, support and viewers", () => {
    expect(can("moderator", "reports.resolve")).toBe(true);
    expect(can("moderator", "users.suspend")).toBe(true);
    expect(can("moderator", "users.manage")).toBe(false);
    expect(can("support", "users.manage")).toBe(true);
    expect(can("support", "invites.manage")).toBe(true);
    expect(can("support", "reports.view")).toBe(false);
    expect(can("viewer", "users.view")).toBe(true);
    for (const p of ALL_PERMISSIONS.filter((p) => !p.endsWith(".view"))) expect(can("viewer", p)).toBe(false);
  });

  it("parses roles strictly", () => {
    expect(parseStaffRole("support")).toBe("support");
    expect(parseStaffRole("owner")).toBeNull();
    expect(parseStaffRole(3)).toBeNull();
  });

  it("asks for staff.manage on anything done to a staff account", () => {
    expect(permissionsForPatch({ email: "a@b.c" }, false)).toEqual(["users.manage"]);
    expect(permissionsForPatch({ email: "a@b.c" }, true).sort()).toEqual(["staff.manage", "users.manage"]);
    expect(permissionsForPatch({ status: "suspended" }, false)).toEqual(["users.suspend"]);
    expect(permissionsForPatch({ staffRole: "viewer" }, false)).toEqual(["staff.manage"]);
    expect(permissionsForPatch({}, true)).toEqual([]);
    expect(permissionsFor("users.manage", true)).toEqual(["users.manage", "staff.manage"]);
    expect(permissionsFor("users.view", true)).toEqual(["users.view"]);
  });
});
