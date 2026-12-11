import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { get, resetDatabaseForTests } from "../accounts/db";
import { resetRateLimitsForTests } from "../accounts/http";
import { AccountError, createUser, type UserRow } from "../accounts/store";

import { resetKeyForTests } from "./crypto";
import {
  addProjectMember,
  cleanProjectData,
  createSharedProject,
  deleteSharedProject,
  getSharedProject,
  listSharedProjects,
  removeProjectMember,
  requireSharedProjects,
  updateSharedProject,
} from "./projects";
import { createShared, getShared, listShared } from "./store";

const client = { ip: "127.0.0.1", userAgent: "vitest" };
const PW = "correct horse battery";

let owner: UserRow;
let ana: UserRow;
let bo: UserRow;

const project = { name: "Thesis", description: "Heat islands", instructions: "Cite sources.", files: [{ id: "f1", name: "notes.md", size: 5, kind: "text", text: "hello", truncated: false }] };

async function statusOf(fn: () => unknown): Promise<number> {
  try {
    await fn();
  } catch (e) {
    if (e instanceof AccountError) return e.status;
    throw e;
  }
  return 200;
}

beforeEach(async () => {
  vi.stubEnv("NEURALGTR_SHARED_PROJECTS", "1");
  await resetDatabaseForTests();
  resetRateLimitsForTests();
  resetKeyForTests();
  owner = await createUser({ email: "owner@x.io", name: "Olive Owner", password: PW }, client);
  ana = await createUser({ email: "ana@x.io", name: "Ana", password: PW }, client);
  bo = await createUser({ email: "bo@x.io", password: PW }, client);
});
afterEach(() => vi.unstubAllEnvs());

describe("the flag", () => {
  it("hides shared projects while NEURALGTR_SHARED_PROJECTS is off", async () => {
    vi.stubEnv("NEURALGTR_SHARED_PROJECTS", "");
    expect(await statusOf(requireSharedProjects)).toBe(404);
  });

  it("won't share a chat with a project while it is off", async () => {
    const p = await createSharedProject(owner, project, client);
    vi.stubEnv("NEURALGTR_SHARED_PROJECTS", "");
    expect(await statusOf(() => createShared(owner, { title: "Chat", messages: [], project: p.id }, client))).toBe(404);
  });
});

describe("what a project shares", () => {
  it("keeps only the shareable fields of a file: never a path on someone's computer", () => {
    const d = cleanProjectData({ ...project, files: [{ id: "f", name: "a.txt", size: 1, kind: "text", text: "x", truncated: false, path: "/Users/someone/a.txt", full: true }, { nope: 1 }] });
    expect(d.files).toEqual([{ id: "f", name: "a.txt", size: 1, kind: "text", text: "x", truncated: true }]);
  });

  it("keeps a tile's icon and colour only when they are ones the app has", () => {
    expect(cleanProjectData({ ...project, icon: "book", color: "teal" })).toMatchObject({ icon: "book", color: "teal" });
    const odd = cleanProjectData({ ...project, icon: "<svg>", color: "url(x)" });
    expect(odd).not.toHaveProperty("icon");
    expect(odd).not.toHaveProperty("color");
  });

  it("refuses a project too large to store", async () => {
    const big = { ...project, files: [{ id: "f", name: "big", size: 1, kind: "text", text: "x".repeat(9 * 1024 * 1024), truncated: false }] };
    expect(await statusOf(() => createSharedProject(owner, big, client))).toBe(413);
  });

  it("stores the data encrypted", async () => {
    const p = await createSharedProject(owner, project, client);
    const row = await get<{ data: string }>("SELECT data FROM shared_projects WHERE id = ?", p.id);
    expect(row!.data).not.toContain("Cite sources");
    expect(p.data.instructions).toBe("Cite sources.");
  });
});

describe("members", () => {
  it("lets the owner add people by email, and only the owner", async () => {
    const p = await createSharedProject(owner, project, client);
    expect((await addProjectMember(p.id, owner, "ana@x.io", client)).map((m) => m.id)).toEqual([owner.id, ana.id]);
    expect(await statusOf(() => addProjectMember(p.id, ana, "bo@x.io", client))).toBe(403);
    expect(await statusOf(() => addProjectMember(p.id, owner, "nobody@x.io", client))).toBe(404);
    expect(await statusOf(() => addProjectMember(p.id, owner, "ana@x.io", client))).toBe(409);
    // A member sees the project, but not people's emails.
    const seen = await getSharedProject(p.id, ana);
    expect(seen.role).toBe("member");
    expect(seen.members.every((m) => m.email === "")).toBe(true);
    // Someone outside it gets the same answer as for a project that doesn't exist.
    expect(await statusOf(() => getSharedProject(p.id, bo))).toBe(404);
  });

  it("lets everyone in it edit what it shares", async () => {
    const p = await createSharedProject(owner, project, client);
    await addProjectMember(p.id, owner, "ana@x.io", client);
    await updateSharedProject(p.id, ana, { ...project, instructions: "Short answers." });
    expect((await listSharedProjects(owner))[0].data.instructions).toBe("Short answers.");
    expect(await statusOf(() => updateSharedProject(p.id, bo, project))).toBe(404);
  });

  it("doesn't let the owner leave, or a member remove someone else", async () => {
    const p = await createSharedProject(owner, project, client);
    await addProjectMember(p.id, owner, "ana@x.io", client);
    await addProjectMember(p.id, owner, "bo@x.io", client);
    expect(await statusOf(() => removeProjectMember(p.id, owner, owner.id, client))).toBe(409);
    expect(await statusOf(() => removeProjectMember(p.id, ana, bo.id, client))).toBe(403);
    await removeProjectMember(p.id, ana, ana.id, client);
    expect(await listSharedProjects(ana)).toEqual([]);
  });
});

describe("chats shared with a project", () => {
  it("gives the chat the project's people, and follows them as they join and leave", async () => {
    const p = await createSharedProject(owner, project, client);
    await addProjectMember(p.id, owner, "ana@x.io", client);
    const chat = await createShared(owner, { title: "Sources", messages: [], project: p.id }, client);
    expect(chat.members.map((m) => m.id).sort()).toEqual([owner.id, ana.id].sort());
    expect((await listShared(ana))[0].project).toBe(p.id);
    // Someone added later joins the project's chats too.
    await addProjectMember(p.id, owner, "bo@x.io", client);
    expect((await getShared(chat.id, bo)).id).toBe(chat.id);
    // And leaves them with the project.
    await removeProjectMember(p.id, owner, bo.id, client);
    expect(await statusOf(() => getShared(chat.id, bo))).toBe(404);
  });

  it("only takes a project you're in", async () => {
    const p = await createSharedProject(owner, project, client);
    expect(await statusOf(() => createShared(ana, { title: "Sneak", messages: [], project: p.id }, client))).toBe(404);
  });

  it("gives a member's chats back to them alone when they leave", async () => {
    const p = await createSharedProject(owner, project, client);
    await addProjectMember(p.id, owner, "ana@x.io", client);
    const chat = await createShared(ana, { title: "Mine", messages: [], project: p.id }, client);
    await removeProjectMember(p.id, ana, ana.id, client);
    expect(await statusOf(() => getShared(chat.id, owner))).toBe(404);
    expect((await getShared(chat.id, ana)).members.map((m) => m.id)).toEqual([ana.id]);
  });

  it("ends the project's access to its chats when the owner deletes it", async () => {
    const p = await createSharedProject(owner, project, client);
    await addProjectMember(p.id, owner, "ana@x.io", client);
    const chat = await createShared(ana, { title: "Mine", messages: [], project: p.id }, client);
    expect(await statusOf(() => deleteSharedProject(p.id, ana, client))).toBe(403);
    await deleteSharedProject(p.id, owner, client);
    expect(await listSharedProjects(ana)).toEqual([]);
    expect(await statusOf(() => getShared(chat.id, owner))).toBe(404);
    expect((await getShared(chat.id, ana)).id).toBe(chat.id);
  });
});
