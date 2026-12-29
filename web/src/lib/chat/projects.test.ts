import { describe, expect, it } from "vitest";

import type { SyncedCodeSession } from "@/lib/sync/code-sessions";
import type { Memory, Project } from "@/types/chat";

import { codeWorkBlock, linkCode, projectCodeSessions, projectForCode, projectMemories, unlinkCode, workspaceContext, workspaceInstructions } from "./projects";

const base: Project = { id: "p1", name: "Thesis", instructions: "Cite sources.", files: [], createdAt: 1 };
const mac = { computer: "c1", computerName: "Mac", project: "code-a", name: "heat-map" };

const session = (id: string, computer: string, project: string, updatedAt: number, reply = "Done."): SyncedCodeSession => ({
  id,
  computer: { id: computer, name: computer === "c1" ? "Mac" : "PC", platform: "darwin" },
  project,
  title: `Session ${id}`,
  createdAt: 1,
  updatedAt,
  entries: [
    { kind: "user", text: "fix it", at: 1 },
    { kind: "assistant", text: reply, at: 2 },
  ],
  earlier: 0,
});

describe("Code links", () => {
  it("keeps one folder per computer: a new link there replaces the old one", () => {
    const p = linkCode(linkCode(base, mac), { ...mac, project: "code-b", name: "other" });
    expect(p.code).toEqual([{ ...mac, project: "code-b", name: "other" }]);
    expect(unlinkCode(p, "c1").code).toBeUndefined();
  });

  it("finds the project a Code project on this computer belongs to, and none without a computer id", () => {
    const p = linkCode(base, mac);
    expect(projectForCode([p], "c1", "code-a")?.id).toBe("p1");
    expect(projectForCode([p], "c2", "code-a")).toBeUndefined();
    expect(projectForCode([p], undefined, "code-a")).toBeUndefined();
  });

  it("lists the synced sessions of linked folders by computer and project name, newest first", () => {
    const p = linkCode(base, mac);
    const list = [session("a", "c1", "heat-map", 1), session("b", "c2", "heat-map", 3), session("c", "c1", "heat-map", 2)];
    expect(projectCodeSessions(p, list).map((s) => s.id)).toEqual(["c", "a"]);
  });
});

describe("context a project gives", () => {
  const memories: Memory[] = [
    { id: "m1", text: "Focus on Lisbon", createdAt: 1, projectId: "p1" },
    { id: "m2", text: "Likes tea", createdAt: 2 },
  ];

  it("gives a Code session the project's instructions and only its own memories", () => {
    const w = workspaceContext(base, memories);
    expect(w.memories).toEqual(["Focus on Lisbon"]);
    const text = workspaceInstructions(w);
    expect(text).toContain("Cite sources.");
    expect(text).toContain("- Focus on Lisbon");
    expect(text).not.toContain("tea");
  });

  it("adds nothing for a project with no instructions or memories", () => {
    expect(workspaceInstructions(workspaceContext({ ...base, instructions: " " }, []))).toBe("");
    expect(workspaceInstructions(undefined)).toBe("");
  });

  it("keeps project memories apart from everyone else's", () => {
    expect(projectMemories(memories, "p1").map((m) => m.id)).toEqual(["m1"]);
  });

  it("tells a chat what Code did lately, with the end of a long reply", () => {
    const p = linkCode(base, mac);
    const block = codeWorkBlock(p, [session("a", "c1", "heat-map", Date.UTC(2026, 11, 10), `${"x".repeat(1000)} tests pass`)]);
    expect(block).toContain('"Session a" (heat-map on Mac, 2026-12-10)');
    expect(block).toContain("tests pass");
    expect(block.length).toBeLessThan(700);
    expect(codeWorkBlock(base, [session("a", "c1", "heat-map", 1)])).toBe("");
  });
});
