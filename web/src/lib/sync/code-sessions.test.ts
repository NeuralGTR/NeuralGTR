import { describe, expect, it } from "vitest";

import type { CodeSession } from "@/lib/agent/protocol";

import { MAX_ENTRIES, MAX_SESSIONS, TEXT_MAX, ownSnapshots, snapshotSession, withOwn } from "./code-sessions";

const mac = { id: "mac-1234", name: "Studio", platform: "darwin" };
const session = (id: string, items: CodeSession["items"], extra: Partial<CodeSession> = {}): CodeSession =>
  ({ id, projectId: "p1", title: `Session ${id}`, createdAt: 1, updatedAt: 10, items, todos: [], mode: "default", ...extra }) as CodeSession;
const user = (text: string, extra = {}) => ({ kind: "user" as const, id: `u-${text}`, text, at: 2, ...extra });
const said = (text: string) => ({ kind: "assistant" as const, id: `a-${text}`, text, calls: [], at: 3 });
const tool = (status: "done" | "error") => ({ kind: "tool" as const, id: `t-${Math.random()}`, callId: "c", name: "read_file", args: { path: "secret.ts" }, status, output: "the file's contents" });

describe("Code sessions in sync", () => {
  it("keeps what was asked and answered, and only a count of tool calls", () => {
    const s = snapshotSession(
      session("s1", [user("Fix the build"), said("Looking."), tool("done"), tool("error"), tool("done"), said("Fixed it."), user("note", { auto: "hook" }), user("later", { queued: true })]),
      "site",
      mac,
    )!;
    expect(s.entries).toEqual([
      { kind: "user", text: "Fix the build", at: 2 },
      { kind: "assistant", text: "Looking.", at: 3 },
      { kind: "tools", count: 3, failed: 1, at: 3 },
      { kind: "assistant", text: "Fixed it.", at: 3 },
    ]);
    expect(JSON.stringify(s)).not.toContain("the file's contents");
    expect(JSON.stringify(s)).not.toContain("secret.ts");
    expect(s).toMatchObject({ project: "site", computer: mac, earlier: 0 });
  });

  it("leaves out sessions kept to the computer, empty and helper sessions, and cuts long ones", () => {
    expect(snapshotSession(session("s0", [user("private")], { local: true }), "site", mac)).toBeNull();
    expect(snapshotSession(session("s1", [said("hi")]), "site", mac)).toBeNull();
    expect(snapshotSession(session("s2", [user("part")], { lead: "s1" }), "site", mac)).toBeNull();
    const long = snapshotSession(session("s3", Array.from({ length: MAX_ENTRIES + 5 }, (_, i) => user(`${i} ${"x".repeat(TEXT_MAX)}`))), "site", mac)!;
    expect(long.entries).toHaveLength(MAX_ENTRIES);
    expect(long.earlier).toBe(5);
    expect(long.entries.at(-1)).toMatchObject({ text: expect.stringMatching(/^44 x+…$/) });
  });

  it("syncs only the most recent sessions", () => {
    const list = ownSnapshots(Array.from({ length: MAX_SESSIONS + 3 }, (_, i) => session(`s${i}`, [user("go")], { updatedAt: i })), () => "site", mac);
    expect(list).toHaveLength(MAX_SESSIONS);
    expect(list[0].id).toBe(`s${MAX_SESSIONS + 2}`);
  });

  it("replaces only this computer's sessions, and keeps the same list when nothing changed", () => {
    const other = snapshotSession(session("o1", [user("hi")]), "api", { id: "pc-5678", name: "Desk", platform: "win32" })!;
    const mine = snapshotSession(session("m1", [user("go")]), "site", mac)!;
    const list = withOwn([other], [mine], mac.id);
    expect(list.map((s) => s.id)).toEqual(["m1", "o1"]);
    expect(withOwn(list, [mine], mac.id)).toBe(list);
    // A session deleted on this computer goes; the other computer's stays.
    expect(withOwn(list, [], mac.id).map((s) => s.id)).toEqual(["o1"]);
  });
});
