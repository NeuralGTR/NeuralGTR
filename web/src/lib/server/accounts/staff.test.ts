import { beforeEach, describe, expect, it } from "vitest";

import { GET as auditGet } from "@/app/api/admin/audit/route";
import { GET as exportUsers } from "@/app/api/admin/export/users/route";
import { GET as healthGet } from "@/app/api/admin/health/route";
import { GET as settingsGet, PATCH as settingsPatch } from "@/app/api/admin/settings/route";
import { GET as staffGet } from "@/app/api/admin/staff/route";
import { DELETE as staffSessionDelete } from "@/app/api/admin/staff/sessions/[id]/route";
import { POST as resetPost } from "@/app/api/admin/users/[id]/reset/route";
import { GET as userGet, PATCH as userPatch } from "@/app/api/admin/users/[id]/route";
import { POST as usersPost } from "@/app/api/admin/users/route";
import type { StaffRole } from "@/lib/accounts/permissions";
import type { HealthReport } from "@/lib/health";

import { flushHealth, healthReport, recordCall, resetHealthForTests } from "../health";
import { listUsers, staffOverview } from "./admin";
import { resetDatabaseForTests } from "./db";
import { resetRateLimitsForTests } from "./http";
import { adminUpdateUser, auditEntries, createUser, signIn, userForSession, type UserRow } from "./store";

const client = { ip: "127.0.0.1", userAgent: "vitest" };
const PW = "correct horse battery";

beforeEach(async () => {
  await resetDatabaseForTests();
  resetRateLimitsForTests();
  resetHealthForTests();
  delete process.env.NEURALGTR_ACCOUNTS;
  delete process.env.NEURALGTR_SURFACE;
  delete process.env.NEURALGTR_ADMIN_MFA;
});

/** A signed-in account and a way to call admin routes as it. */
async function as(email: string, staffRole?: StaffRole, actor?: UserRow) {
  const user = await createUser({ email, password: PW, ...(staffRole ? { role: "admin", staffRole } : {}) }, client, actor?.id);
  const s = await signIn(email, PW, client);
  if (s.kind !== "session") throw new Error("expected a session");
  const req = (path: string, method = "GET", body?: unknown) =>
    new Request(`http://localhost${path}`, {
      method,
      headers: { cookie: `ngtr_session=${s.token}`, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  return { user, token: s.token, req };
}

const params = <P>(p: P) => ({ params: Promise.resolve(p) });

describe("staff roles on the admin API", () => {
  it("lets full admins do everything and new staff default to viewer", async () => {
    const admin = await as("admin@x.io");
    expect(admin.user.staff_role).toBe("admin");
    const res = await usersPost(admin.req("/api/admin/users", "POST", { email: "new@x.io", role: "admin" }));
    expect(res.status).toBe(201);
    expect((await listUsers({ role: "viewer" })).items.map((u) => u.email)).toEqual(["new@x.io"]);
  });

  it("keeps viewers read-only", async () => {
    const admin = await as("admin@x.io");
    const viewer = await as("v@x.io", "viewer", admin.user);
    const u = await createUser({ email: "u@x.io" }, client, admin.user.id);
    expect((await userGet(viewer.req(`/api/admin/users/${u.id}`), params({ id: u.id }))).status).toBe(200);
    expect((await userPatch(viewer.req(`/api/admin/users/${u.id}`, "PATCH", { name: "X" }), params({ id: u.id }))).status).toBe(403);
    expect((await settingsGet(viewer.req("/api/admin/settings"))).status).toBe(403);
    expect((await auditGet(viewer.req("/api/admin/audit"))).status).toBe(403);
    expect((await exportUsers(viewer.req("/api/admin/export/users"))).status).toBe(403);
    expect((await healthGet(viewer.req("/api/admin/health"))).status).toBe(200);
  });

  it("hides an account's audit entries from roles without the audit log", async () => {
    const admin = await as("admin@x.io");
    const viewer = await as("v@x.io", "viewer", admin.user);
    const u = await createUser({ email: "u@x.io" }, client, admin.user.id);
    const asAdmin = await (await userGet(admin.req(`/api/admin/users/${u.id}`), params({ id: u.id }))).json();
    const asViewer = await (await userGet(viewer.req(`/api/admin/users/${u.id}`), params({ id: u.id }))).json();
    expect(asAdmin.audit.length).toBeGreaterThan(0);
    expect(asViewer.audit).toEqual([]);
  });

  it("lets support help people but never touch a staff account", async () => {
    const admin = await as("admin@x.io");
    const support = await as("s@x.io", "support", admin.user);
    const u = await createUser({ email: "u@x.io" }, client, admin.user.id);
    const ok = await userPatch(support.req(`/api/admin/users/${u.id}`, "PATCH", { name: "Sam" }), params({ id: u.id }));
    expect(ok.status).toBe(200);
    expect((await resetPost(support.req(`/api/admin/users/${u.id}/reset`, "POST"), params({ id: u.id }))).status).toBe(200);
    // The takeover path: change an admin's email, then make a set-password link for it.
    const id = admin.user.id;
    expect((await userPatch(support.req(`/api/admin/users/${id}`, "PATCH", { email: "evil@x.io" }), params({ id }))).status).toBe(403);
    expect((await resetPost(support.req(`/api/admin/users/${id}/reset`, "POST"), params({ id }))).status).toBe(403);
    expect((await userPatch(support.req(`/api/admin/users/${u.id}`, "PATCH", { role: "admin" }), params({ id: u.id }))).status).toBe(403);
    expect((await usersPost(support.req("/api/admin/users", "POST", { email: "s2@x.io", staffRole: "admin" }))).status).toBe(403);
    expect((await settingsPatch(support.req("/api/admin/settings", "PATCH", { dailyLimit: 1 }))).status).toBe(403);
  });

  it("refuses non-staff and the admin API on the product host", async () => {
    await as("admin@x.io");
    const plain = await as("p@x.io");
    expect((await healthGet(plain.req("/api/admin/health"))).status).toBe(403);
    process.env.NEURALGTR_SURFACE = "app";
    const admin2 = await signIn("admin@x.io", PW, client);
    if (admin2.kind !== "session") throw new Error("expected a session");
    const r = new Request("http://localhost/api/admin/health", { headers: { cookie: `ngtr_session=${admin2.token}` } });
    expect((await healthGet(r)).status).toBe(404);
  });

  it("protects the last full admin, not just the last staff member", async () => {
    const admin = await as("admin@x.io");
    const mod = await as("m@x.io", "moderator", admin.user);
    // A moderator doesn't count as the admin who could take over.
    await expect(adminUpdateUser(admin.user.id, { staffRole: "viewer" }, mod.user.id, client)).rejects.toThrow(/only active admin/);
    await adminUpdateUser(mod.user.id, { staffRole: "admin" }, admin.user.id, client);
    await adminUpdateUser(admin.user.id, { staffRole: "viewer" }, mod.user.id, client);
    expect((await listUsers({ role: "admin" })).items.length).toBe(2);
  });

  it("filters the audit log by who did it", async () => {
    const admin = await as("admin@x.io");
    const support = await as("s@x.io", "support", admin.user);
    await createUser({ email: "a@x.io" }, client, admin.user.id);
    await createUser({ email: "b@x.io" }, client, support.user.id);
    const bySupport = await auditEntries({ actor: "s@x.io", action: "admin.user_create" });
    expect(bySupport.items.length).toBe(1);
    expect((await auditEntries({ actor: admin.user.id, action: "admin.user_create" })).total).toBeGreaterThanOrEqual(2);
    // LIKE wildcards in a filter are matched literally.
    expect((await auditEntries({ action: "%" })).total).toBe(0);
  });

  it("exports accounts as CSV and records the export", async () => {
    const admin = await as("admin@x.io");
    await createUser({ email: "=cmd@x.io", name: "=HYPERLINK(1)" }, client, admin.user.id).catch(() => null);
    await createUser({ email: "plain@x.io", name: "=HYPERLINK(1)" }, client, admin.user.id);
    const res = await exportUsers(admin.req("/api/admin/export/users"));
    expect(res.headers.get("content-type")).toContain("text/csv");
    const text = await res.text();
    expect(text).toContain("plain@x.io");
    expect(text).toContain("'=HYPERLINK(1)");
    expect((await auditEntries({ action: "admin.export" })).total).toBe(1);
  });
});

describe("staff page", () => {
  it("lists console sessions and signs one out (not your own)", async () => {
    process.env.NEURALGTR_ADMIN_MFA = "optional";
    process.env.NEURALGTR_SURFACE = "admin";
    const admin = await as("admin@x.io");
    const mod = await as("m@x.io", "moderator", admin.user);
    const overview = await staffOverview("admin", "none");
    expect(overview.staff.map((s) => s.email)).toEqual(["admin@x.io", "m@x.io"]);
    expect(overview.sessions.length).toBe(2);

    const data = await (await staffGet(admin.req("/api/admin/staff"))).json();
    const mine = data.sessions.find((s: { current: boolean }) => s.current);
    const theirs = data.sessions.find((s: { user: { email: string } }) => s.user.email === "m@x.io");
    expect((await staffSessionDelete(admin.req(`/api/admin/staff/sessions/${mine.id}`, "DELETE"), params({ id: mine.id }))).status).toBe(409);
    expect((await staffSessionDelete(mod.req(`/api/admin/staff/sessions/${theirs.id}`, "DELETE"), params({ id: theirs.id }))).status).toBe(403);
    expect((await staffSessionDelete(admin.req(`/api/admin/staff/sessions/${theirs.id}`, "DELETE"), params({ id: theirs.id }))).status).toBe(200);
    expect(await userForSession(mod.token)).toBeNull();
    expect(await userForSession(admin.token)).not.toBeNull();
  });
});

describe("system health", () => {
  it("records calls in the database and reports them", async () => {
    const admin = await as("admin@x.io");
    recordCall("model", { ms: 120, status: 200, url: "http://gpu.internal:8090/v1/chat" });
    recordCall("model", { ms: 900, status: 503, url: "http://gpu.internal:8090/v1/chat?q=secret" });
    recordCall("search", { ms: 40, status: null, error: Object.assign(new Error("fetch failed http://s/?q=private"), { cause: { code: "ECONNREFUSED" } }) });
    await flushHealth();
    const report = await healthReport();
    const model = report.services.find((s) => s.service === "model")!;
    expect(model.calls).toBe(2);
    expect(model.errors).toBe(1);
    expect(report.errors.map((e) => e.message).sort()).toEqual(["ECONNREFUSED", "HTTP 503"]);
    // Only the host is kept, never the path or a query.
    expect(JSON.stringify(report)).not.toContain("secret");
    expect(JSON.stringify(report)).not.toContain("private");
    expect(report.errors.find((e) => e.service === "model")?.server).toBe("gpu.internal:8090");
    expect(report.database.schemaVersion).toBe(report.database.latestVersion);
    expect(report.processes.some((p) => p.current)).toBe(true);

    const res = await healthGet(admin.req("/api/admin/health"));
    expect(((await res.json()) as HealthReport).services.length).toBe(3);
  });

  it("keeps nothing with accounts off", async () => {
    process.env.NEURALGTR_ACCOUNTS = "off";
    recordCall("model", { ms: 1, status: 500 });
    delete process.env.NEURALGTR_ACCOUNTS;
    await flushHealth();
    expect((await healthReport()).services.every((s) => s.calls === 0)).toBe(true);
  });
});
