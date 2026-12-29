import { describe, expect, it } from "vitest";

import type { Project } from "@/types/chat";

import { applyRemote, localProjectOf, markChanged, mergeSharedProjects } from "./projects";
import type { SharedProjectSummary } from "./types";

const remote = (over: Partial<SharedProjectSummary> = {}): SharedProjectSummary => ({
  id: "shp1",
  role: "member",
  owner: { id: "u1", name: "Olive" },
  members: 2,
  data: { name: "Thesis", description: "Heat", instructions: "Cite.", files: [] },
  updatedAt: 100,
  ...over,
});

const mine: Project = {
  id: "local1",
  name: "Thesis",
  instructions: "Cite.",
  files: [],
  createdAt: 1,
  knowledge: ["kb1"],
  shared: { id: "shp1", role: "owner", ownerName: "Me", members: 2, syncedAt: 100 },
};

describe("merging the server's shared projects", () => {
  it("adds a project shared with you under its shared id", () => {
    const [p] = mergeSharedProjects([], [remote()]);
    expect(p.id).toBe("shp1");
    expect(p.instructions).toBe("Cite.");
    expect(p.shared).toMatchObject({ id: "shp1", role: "member", ownerName: "Olive", syncedAt: 100 });
  });

  it("takes a newer copy's shared part and keeps each person's own fields", () => {
    const [p] = mergeSharedProjects([mine], [remote({ role: "owner", updatedAt: 200, data: { name: "Thesis 2", description: "", instructions: "Short.", files: [] } })]);
    expect(p).toMatchObject({ id: "local1", name: "Thesis 2", instructions: "Short.", knowledge: ["kb1"] });
    expect(p.description).toBeUndefined();
  });

  it("doesn't overwrite a change made here that hasn't been sent", () => {
    const edited = markChanged(mine, { ...mine, instructions: "Mine." });
    expect(edited.shared?.dirty).toBe(true);
    const [p] = mergeSharedProjects([edited], [remote({ role: "owner", updatedAt: 200, data: { ...remote().data, instructions: "Theirs." } })]);
    expect(p.instructions).toBe("Mine.");
    expect(p.shared?.dirty).toBe(true);
  });

  it("shares a project's tile: a new icon is sent, and one from the server shows here", () => {
    expect(markChanged(mine, { ...mine, icon: "book" }).shared?.dirty).toBe(true);
    const [p] = mergeSharedProjects([mine], [remote({ updatedAt: 200, data: { ...remote().data, icon: "code", color: "blue" } })]);
    expect(p).toMatchObject({ icon: "code", color: "blue" });
    const [q] = mergeSharedProjects([{ ...mine, icon: "code" }], [remote({ updatedAt: 300 })]);
    expect(q).not.toHaveProperty("icon");
  });

  it("marks only changes to what members share", () => {
    expect(markChanged(mine, { ...mine, knowledge: [] }).shared?.dirty).toBeUndefined();
    const plain = { ...mine, shared: undefined };
    expect(markChanged(plain, { ...plain, name: "x" }).shared).toBeUndefined();
  });

  it("drops a project a member was removed from, and gives the owner back a plain project", () => {
    const member: Project = { ...mine, id: "shp2", shared: { id: "shp2", role: "member", ownerName: "Olive", members: 2 } };
    const out = mergeSharedProjects([mine, member], []);
    expect(out).toHaveLength(1);
    expect(out[0].id).toBe("local1");
    expect(out[0].shared).toBeUndefined();
  });

  it("finds the local copy a shared chat's project is", () => {
    expect(localProjectOf([mine], "shp1")).toBe("local1");
    expect(localProjectOf([mine], null)).toBeUndefined();
  });

  it("keeps an older copy from undoing a newer one already here", () => {
    const p = applyRemote({ ...mine, shared: { ...mine.shared!, syncedAt: 300 } }, remote({ role: "owner", updatedAt: 200, data: { ...remote().data, instructions: "Old." } }));
    expect(p.instructions).toBe("Cite.");
  });
});
