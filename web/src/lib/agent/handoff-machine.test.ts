import { describe, expect, it } from "vitest";

import type { CodeProject } from "@/lib/desktop/desktop-bridge";
import type { ChatMessage } from "@/types/chat";

import type { HandoffRequest } from "./handoff";
import { handoffBusy, handoffError, startOf, transition, type HandoffState } from "./handoff-machine";

const project = (id: string, name: string, extra: Partial<CodeProject> = {}): CodeProject => ({ id, name, root: `/p/${name}`, network: true, addedAt: Number(id), ...extra });
const messages: ChatMessage[] = [{ id: "u", role: "user", content: "Add a dark mode to the site" }];
const req = (id: string, extra: Partial<HandoffRequest> = {}): HandoffRequest => ({ id, goal: "", chat: { title: "Chat", messages }, via: "menu", ...extra });
const idle: HandoffState = { status: "idle" };
const run = (s: HandoffState, ...events: Parameters<typeof transition>[1][]) => events.reduce(transition, s);

describe("Continue in Code", () => {
  it("opens with the latest request as the goal, lists projects without worktrees, and starts in the one picked", () => {
    const s = run(idle, { type: "open", req: req("a") }, { type: "loaded", id: "a", projects: [project("1", "old"), project("2", "site"), project("3", "wt", { worktreeOf: "2" })] });
    expect(s.status).toBe("open");
    if (s.status !== "open") return;
    expect(s.goal).toBe("Add a dark mode to the site");
    expect(s.projects.map((p) => p.name)).toEqual(["site", "old"]);
    expect(startOf(s)).toBeNull();
    const picked = transition(s, { type: "pick", projectId: "2" });
    const go = startOf(picked);
    expect(go?.project.name).toBe("site");
    expect(go?.text).toContain('Context from the chat "Chat"');
    expect(transition(picked, { type: "start" })).toEqual(idle);
  });

  it("picks the project the model named, or the only one", () => {
    const named = run(idle, { type: "open", req: req("a", { goal: "Do it", projectHint: "site", via: "tool" }) }, { type: "loaded", id: "a", projects: [project("1", "old"), project("2", "site")] });
    expect(named.status === "open" && named.projectId).toBe("2");
    expect(named.status === "open" && named.goal).toBe("Do it");
    const only = run(idle, { type: "open", req: req("a") }, { type: "loaded", id: "a", projects: [project("1", "old")] });
    expect(only.status === "open" && only.projectId).toBe("1");
  });

  it("can't start without a goal, and leaves the chat's messages out when unticked", () => {
    const s = run(idle, { type: "open", req: req("a") }, { type: "loaded", id: "a", projects: [project("1", "site")] });
    expect(startOf(transition(s, { type: "edit", goal: "   " }))).toBeNull();
    expect(transition(transition(s, { type: "edit", goal: "  " }), { type: "start" }).status).toBe("open");
    expect(startOf(transition(s, { type: "include", on: false }))?.text).toBe("Add a dark mode to the site");
  });

  it("opens another folder and picks it, or stays as it was when the picker is cancelled", () => {
    const s = run(idle, { type: "open", req: req("a") }, { type: "loaded", id: "a", projects: [project("1", "old")] });
    const adding = transition(s, { type: "add-folder" });
    expect(handoffBusy(adding)).toBe(true);
    expect(transition(adding, { type: "start" })).toBe(adding);
    const added = transition(adding, { type: "added", id: "a", project: project("9", "new") });
    expect(added.status === "open" && [added.projectId, added.projects[0].name]).toEqual(["9", "new"]);
    const cancelled = transition(adding, { type: "added", id: "a", project: null });
    expect(cancelled.status === "open" && cancelled.projectId).toBe("1");
  });

  it("shows a failure to read projects, and a stale or replaced request's results are ignored", () => {
    const loading = transition(idle, { type: "open", req: req("a") });
    expect(handoffError(transition(loading, { type: "failed", id: "a", error: "timeout" }))).toBe("timeout");
    const replaced = transition(loading, { type: "open", req: req("b") });
    expect(transition(replaced, { type: "loaded", id: "a", projects: [project("1", "x")] })).toBe(replaced);
    expect(transition(replaced, { type: "failed", id: "a", error: "late" })).toBe(replaced);
  });

  it("closes on cancel, and a stopped reply closes only its own request", () => {
    const s = transition(idle, { type: "open", req: req("a") });
    expect(transition(s, { type: "cancel", id: "other" })).toBe(s);
    expect(transition(s, { type: "cancel", id: "a" })).toEqual(idle);
    expect(transition(s, { type: "cancel" })).toEqual(idle);
    expect(transition(idle, { type: "cancel" })).toBe(idle);
  });
});
