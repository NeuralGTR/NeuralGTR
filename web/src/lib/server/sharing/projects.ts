import "server-only";

import { isProjectColor, isProjectIcon } from "@/lib/chat/project-look";
import { normalizeEmail } from "@/lib/accounts/validate";
import { translator } from "@/lib/i18n/core";
import { SHARED_PROJECT_LIMITS, type SharedMember, type SharedProjectData, type SharedProjectDetail, type SharedProjectSummary, type SharedRole } from "@/lib/sharing/types";
import type { Attachment } from "@/types/chat";

import { newId } from "../accounts/crypto";
import { all, count, get, run, transaction } from "../accounts/db";
import { AccountError, audit, getUser, getUserByEmail, type Client, type UserRow } from "../accounts/store";
import { mailEnabled } from "../mail/mail";

import { decrypt, encrypt } from "./crypto";
import { publish } from "./events";

const errorText = translator("errors");

/**
 * Shared projects (docs/product/sharing.md#shared-projects). The owner shares a project's name, description,
 * instructions and files; they are stored encrypted, and everyone in it reads and edits them. Memories, knowledge
 * bases and Code links stay with each person. A chat is shared with a project by naming it when it is shared
 * (store.ts `createShared`): its members are then the project's, and they follow the project as people join and leave.
 * Off unless NEURALGTR_SHARED_PROJECTS=1 (`sharedProjectsOn`).
 */

export const sharedProjectsOn = () => process.env.NEURALGTR_SHARED_PROJECTS === "1";

/** Every route starts here: while the flag is off, shared projects don't exist. */
export function requireSharedProjects() {
  if (!sharedProjectsOn()) throw new AccountError(errorText("sharedProjects.notFound"), 404);
}

interface ProjectRow {
  id: string;
  owner_id: string;
  data: string;
  created_at: number;
  updated_at: number;
}

const dataContext = (id: string) => `project:${id}:data`;
const displayName = (name: string | null, email: string | null) => name?.trim() || email?.split("@")[0] || "Deleted account";

const projectRow = (id: string, lock = false) => get<ProjectRow>(`SELECT * FROM shared_projects WHERE id = ?${lock ? " FOR UPDATE" : ""}`, id);

export const projectRoleOf = async (projectId: string, userId: string) =>
  (await get<{ role: SharedRole }>("SELECT role FROM shared_project_members WHERE project_id = ? AND user_id = ?", projectId, userId))?.role;

async function access(id: unknown, user: UserRow, lock = false): Promise<{ project: ProjectRow; role: SharedRole }> {
  const project = typeof id === "string" ? await projectRow(id, lock) : undefined;
  const role = project && (await projectRoleOf(project.id, user.id));
  if (!project || !role) throw new AccountError(errorText("sharedProjects.notFound"), 404);
  return { project, role };
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

const FILE_KINDS = new Set(["text", "pdf", "image", "video"]);

/**
 * A file as the browser sent it: the attachment's shareable fields. Never `path` (a place on someone's computer) or
 * `full` (the whole text kept in that browser only): members get the text the attachment carries.
 */
function cleanFile(raw: unknown): Attachment | null {
  if (!raw || typeof raw !== "object") return null;
  const f = raw as Record<string, unknown>;
  if (typeof f.id !== "string" || typeof f.name !== "string" || typeof f.kind !== "string" || !FILE_KINDS.has(f.kind)) return null;
  const out: Attachment = {
    id: f.id.slice(0, 100),
    name: f.name.slice(0, 300),
    size: Number(f.size) || 0,
    kind: f.kind as Attachment["kind"],
    text: typeof f.text === "string" ? f.text : "",
    truncated: f.truncated === true || f.full === true,
  };
  if (typeof f.dataUrl === "string" && f.dataUrl.startsWith("data:")) out.dataUrl = f.dataUrl;
  if (typeof f.description === "string") out.description = f.description.slice(0, 4000);
  return out;
}

/** Checks what the browser sent once, here; inward it is a SharedProjectData. */
export function cleanProjectData(raw: unknown): SharedProjectData {
  const d = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const data: SharedProjectData = {
    name: str(d.name, 80).trim() || "Shared project",
    description: str(d.description, 200).trim(),
    ...(isProjectIcon(d.icon) ? { icon: d.icon } : {}),
    ...(isProjectColor(d.color) ? { color: d.color } : {}),
    instructions: str(d.instructions, 50_000),
    files: (Array.isArray(d.files) ? d.files : []).map(cleanFile).filter((f): f is Attachment => !!f).slice(0, 200),
  };
  if (Buffer.byteLength(JSON.stringify(data)) > SHARED_PROJECT_LIMITS.bytes) throw new AccountError(errorText("sharedProjects.tooLarge"), 413);
  return data;
}

async function membersOf(projectId: string, viewerIsOwner: boolean): Promise<SharedMember[]> {
  const rows = await all<{ id: string; name: string; email: string; role: SharedRole; added_at: number }>(
    `SELECT u.id, u.name, u.email, m.role, m.added_at FROM shared_project_members m JOIN users u ON u.id = m.user_id
     WHERE m.project_id = ? ORDER BY m.role = 'owner' DESC, m.added_at`,
    projectId,
  );
  return rows.map((r) => ({ id: r.id, name: displayName(r.name, r.email), email: viewerIsOwner ? r.email : "", role: r.role, addedAt: r.added_at }));
}

async function detail(project: ProjectRow, role: SharedRole): Promise<SharedProjectDetail> {
  const owner = await getUser(project.owner_id);
  return {
    id: project.id,
    role,
    owner: { id: project.owner_id, name: displayName(owner?.name ?? null, owner?.email ?? null) },
    members: await membersOf(project.id, role === "owner"),
    data: JSON.parse(decrypt(project.data, dataContext(project.id))) as SharedProjectData,
    updatedAt: project.updated_at,
  };
}

/** Shares a project, with you as its owner. */
export async function createSharedProject(user: UserRow, raw: unknown, client: Client): Promise<SharedProjectDetail> {
  // Like a shared chat, it waits for a confirmed address where the server can confirm one.
  if (mailEnabled() && user.email_verified_at === null) throw new AccountError(errorText("sharing.confirmEmail"), 403);
  const data = cleanProjectData(raw);
  const id = newId("shp");
  return transaction(async () => {
    await run("SELECT id FROM users WHERE id = ? FOR UPDATE", user.id);
    const owned = await count("SELECT COUNT(*) AS n FROM shared_projects WHERE owner_id = ?", user.id);
    if (owned >= SHARED_PROJECT_LIMITS.projectsPerOwner) throw new AccountError(errorText("sharedProjects.tooMany", { max: SHARED_PROJECT_LIMITS.projectsPerOwner }), 409);
    const now = Date.now();
    await run("INSERT INTO shared_projects (id, owner_id, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?)", id, user.id, encrypt(JSON.stringify(data), dataContext(id)), now, now);
    await run("INSERT INTO shared_project_members (project_id, user_id, role, added_by, added_at) VALUES (?, ?, 'owner', ?, ?)", id, user.id, user.id, now);
    await audit("project.create", { actor: user.id, target: id, ip: client.ip });
    return detail((await projectRow(id))!, "owner");
  });
}

export async function getSharedProject(id: string, user: UserRow): Promise<SharedProjectDetail> {
  const { project, role } = await access(id, user);
  return detail(project, role);
}

/** Your shared projects (yours and the ones you were added to), with what they share. */
export async function listSharedProjects(user: UserRow): Promise<SharedProjectSummary[]> {
  const rows = await all<ProjectRow & { role: SharedRole; members: number; owner_name: string; owner_email: string }>(
    `SELECT p.*, m.role,
       (SELECT COUNT(*) FROM shared_project_members x WHERE x.project_id = p.id) AS members,
       o.name AS owner_name, o.email AS owner_email
     FROM shared_project_members m JOIN shared_projects p ON p.id = m.project_id JOIN users o ON o.id = p.owner_id
     WHERE m.user_id = ? ORDER BY p.updated_at DESC`,
    user.id,
  );
  return rows.map((r) => ({
    id: r.id,
    role: r.role,
    owner: { id: r.owner_id, name: displayName(r.owner_name, r.owner_email) },
    members: r.members,
    data: JSON.parse(decrypt(r.data, dataContext(r.id))) as SharedProjectData,
    updatedAt: r.updated_at,
  }));
}

/** Everyone in the project may change what it shares; the last change wins. */
export async function updateSharedProject(id: string, user: UserRow, raw: unknown): Promise<SharedProjectDetail> {
  const data = cleanProjectData(raw);
  return transaction(async () => {
    const { project, role } = await access(id, user, true);
    await run("UPDATE shared_projects SET data = ?, updated_at = ? WHERE id = ?", encrypt(JSON.stringify(data), dataContext(project.id)), Date.now(), project.id);
    return detail((await projectRow(project.id))!, role);
  });
}

/**
 * Takes the project's people out of the chats shared with it: every chat, or only `owner`'s. Each chat keeps its
 * own owner, loses its link to the project, and its live viewers are told.
 */
async function detachChats(projectId: string, owner?: string) {
  const chats = await all<{ id: string; owner_id: string }>(
    `SELECT id, owner_id FROM shared_chats WHERE project_id = ?${owner ? " AND owner_id = ?" : ""}`,
    ...(owner ? [projectId, owner] : [projectId]),
  );
  for (const c of chats) {
    await run("DELETE FROM shared_members WHERE chat_id = ? AND user_id <> ?", c.id, c.owner_id);
    await run("UPDATE shared_chats SET project_id = NULL WHERE id = ?", c.id);
  }
  return chats.map((c) => c.id);
}

/** Owner: deletes the project for everyone. Its chats go back to their owners alone; everyone keeps their own copy. */
export async function deleteSharedProject(id: string, user: UserRow, client: Client) {
  const chats = await transaction(async () => {
    const { project, role } = await access(id, user, true);
    if (role !== "owner") throw new AccountError(errorText("sharedProjects.ownerOnly"), 403);
    const ids = await detachChats(project.id);
    await run("DELETE FROM shared_projects WHERE id = ?", project.id);
    await audit("project.delete", { actor: user.id, target: project.id, ip: client.ip });
    return ids;
  });
  for (const c of chats) publish(c, { type: "members", members: 1 });
}

/** Owner: adds someone by the email of their account; they join every chat shared with the project too. */
export async function addProjectMember(id: string, user: UserRow, email: unknown, client: Client): Promise<SharedMember[]> {
  const { members, chats } = await transaction(async () => {
    const { project, role } = await access(id, user, true);
    if (role !== "owner") throw new AccountError(errorText("sharedProjects.ownerOnly"), 403);
    const address = normalizeEmail(email);
    if (!address) throw new AccountError(errorText("sharing.enterEmail"));
    const target = await getUserByEmail(address);
    // The same answer for "no account" and "suspended": this must not tell who has an account.
    if (!target || target.status !== "active") throw new AccountError(errorText("sharing.noAccount"), 404);
    if (await projectRoleOf(project.id, target.id)) throw new AccountError(errorText("sharedProjects.alreadyMember"), 409);
    const n = await count("SELECT COUNT(*) AS n FROM shared_project_members WHERE project_id = ?", project.id);
    if (n >= SHARED_PROJECT_LIMITS.members) throw new AccountError(errorText("sharedProjects.tooManyMembers", { max: SHARED_PROJECT_LIMITS.members }), 409);
    const now = Date.now();
    await run("INSERT INTO shared_project_members (project_id, user_id, role, added_by, added_at) VALUES (?, ?, 'member', ?, ?)", project.id, target.id, user.id, now);
    // Project chats have the project's people; a chat's member limit equals the project's, so this always fits.
    const chats = await all<{ id: string }>("SELECT id FROM shared_chats WHERE project_id = ? AND status = 'active'", project.id);
    for (const c of chats) {
      await run(
        "INSERT INTO shared_members (chat_id, user_id, role, added_by, added_at) VALUES (?, ?, 'member', ?, ?) ON CONFLICT (chat_id, user_id) DO NOTHING",
        c.id,
        target.id,
        user.id,
        now,
      );
    }
    await audit("project.member_add", { actor: user.id, target: project.id, ip: client.ip, detail: { member: target.id } });
    return { members: await membersOf(project.id, true), chats: chats.map((c) => c.id) };
  });
  for (const c of chats) publish(c, { type: "members", members: members.length });
  return members;
}

/**
 * The owner removes someone, or a member leaves. They leave every chat shared with the project, and the chats they
 * shared with it go back to them alone. The owner can't leave: they delete the project instead.
 */
export async function removeProjectMember(id: string, user: UserRow, memberId: string, client: Client) {
  const chats = await transaction(async () => {
    const { project, role } = await access(id, user, true);
    if (memberId !== user.id && role !== "owner") throw new AccountError(errorText("sharedProjects.ownerOnly"), 403);
    if (memberId === project.owner_id) throw new AccountError(errorText("sharedProjects.ownerCantLeave"), 409);
    if (!(await projectRoleOf(project.id, memberId))) throw new AccountError(errorText("sharedProjects.notMember"), 404);
    await run("DELETE FROM shared_project_members WHERE project_id = ? AND user_id = ?", project.id, memberId);
    const theirs = await detachChats(project.id, memberId);
    const others = await all<{ id: string }>("SELECT id FROM shared_chats WHERE project_id = ?", project.id);
    for (const c of others) await run("DELETE FROM shared_members WHERE chat_id = ? AND user_id = ?", c.id, memberId);
    await audit(memberId === user.id ? "project.leave" : "project.member_remove", { actor: user.id, target: project.id, ip: client.ip, detail: { member: memberId } });
    return [...theirs, ...others.map((c) => c.id)];
  });
  for (const c of chats) publish(c, { type: "members", members: await count("SELECT COUNT(*) AS n FROM shared_members WHERE chat_id = ?", c) });
}

/** The project's people other than `except`, to put in a chat shared with it (store.ts `createShared`). */
export async function projectPeople(projectId: string, user: UserRow): Promise<string[]> {
  if (!sharedProjectsOn() || !(await projectRoleOf(projectId, user.id))) throw new AccountError(errorText("sharedProjects.notFound"), 404);
  const rows = await all<{ user_id: string }>("SELECT user_id FROM shared_project_members WHERE project_id = ? AND user_id <> ?", projectId, user.id);
  return rows.map((r) => r.user_id);
}
