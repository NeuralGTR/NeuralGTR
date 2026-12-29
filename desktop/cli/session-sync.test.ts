import { describe, expect, it } from "vitest";

import type { CodeSession } from "@/lib/agent/protocol";

import { sessionChanges } from "./session-sync";

const studio = { id: "ngtr-computer-1", name: "studio", platform: "darwin" };
const session = (id: string, text: string | null, extra: Partial<CodeSession> = {}): CodeSession =>
  ({
    id,
    projectId: "local:/Users/me/dev/slugify",
    title: `Session ${id}`,
    createdAt: 1,
    updatedAt: 10,
    items: text === null ? [] : [{ kind: "user", id: `u-${id}`, text, at: 2 }],
    todos: [],
    mode: "default",
    ...extra,
  }) as CodeSession;
const name = () => "slugify";
const ids = (c: { sessions: { id: string }[] }) => c.sessions.map((s) => s.id);

describe("ngtr's sessions sent to the account", () => {
  it("sends each change once, and nothing when nothing changed", () => {
    const first = sessionChanges([session("s1", "Fix the test"), session("s2", "Add docs")], new Map(), name, studio);
    expect(ids(first).sort()).toEqual(["s1", "s2"]);
    expect(first.sessions[0]).toMatchObject({ computer: studio, project: "slugify" });
    expect(sessionChanges([session("s1", "Fix the test"), session("s2", "Add docs")], first.next, name, studio)).toMatchObject({ sessions: [], gone: [] });
    const edited = sessionChanges([session("s1", "Fix the test", { title: "Fixed" }), session("s2", "Add docs")], first.next, name, studio);
    expect(ids(edited)).toEqual(["s1"]);
  });

  it("names the sessions deleted in this run and the ones kept to the computer, never the ones it never sent", () => {
    const first = sessionChanges([session("s1", "a"), session("s2", "b"), session("empty", null)], new Map(), name, studio);
    // A session with nothing to show was never sent, but may have a copy from an earlier run: it's named once.
    expect(first.gone).toEqual(["empty"]);
    const later = sessionChanges([session("s2", "b", { local: true }), session("empty", null)], first.next, name, studio);
    expect(later.sessions).toEqual([]);
    expect(later.gone.sort()).toEqual(["s1", "s2"]);
    expect(sessionChanges([session("s2", "b", { local: true }), session("empty", null)], later.next, name, studio).gone).toEqual([]);
  });

  it("sends at most 30 at a time, the newest first, and the rest next time", () => {
    const many = Array.from({ length: 35 }, (_, i) => session(`s${i}`, "task", { updatedAt: i }));
    const first = sessionChanges(many, new Map(), name, studio);
    expect(first.sessions).toHaveLength(30);
    expect(first.sessions[0].id).toBe("s34");
    // The older ones weren't sent, so they aren't marked as sent.
    expect(ids(sessionChanges(many, first.next, name, studio))).toHaveLength(5);
  });
});
