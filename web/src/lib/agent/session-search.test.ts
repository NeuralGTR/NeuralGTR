import { describe, expect, it } from "vitest";

import type { AgentItem } from "./loop";
import type { CodeSession } from "./protocol";
import { searchSessions, sessionFiles, sessionSearchReport } from "./session-search";

const s = (id: string, title: string, items: AgentItem[], updatedAt = 0, over: Partial<CodeSession> = {}): CodeSession => ({
  id,
  projectId: "p",
  title,
  createdAt: 0,
  updatedAt,
  items,
  todos: [],
  mode: "ask",
  ...over,
});
const edit = (path: string, sub?: AgentItem[]): AgentItem => ({
  kind: "tool",
  id: path,
  callId: path,
  name: sub ? "task" : "edit_file",
  args: { path },
  status: "done",
  output: "",
  ...(sub ? { sub } : { edit: { path, before: "a", after: "b" } }),
});
const user = (text: string, auto?: "goal"): AgentItem => ({ kind: "user", id: text, text, at: 0, ...(auto ? { auto } : {}) });
const agent = (text: string): AgentItem => ({ kind: "assistant", id: text, text, calls: [], at: 0 });

const sessions = [
  s("a", "Fix login", [user("the login form drops the password"), agent("Fixed it in src/auth/form.tsx."), edit("src/auth/form.tsx")], 1),
  s("b", "Add dark mode", [user("dark mode please"), edit("src/theme.ts"), edit("task1", [edit("src/theme.css")])], 3),
  s("c", "Tidy", [user("(note) login retry", "goal"), agent("Renamed helpers.")], 2, { archived: true }),
];

describe("finding past work", () => {
  it("lists every file a session changed, its subagents' too", () => {
    expect(sessionFiles(sessions[1].items)).toEqual(["src/theme.ts", "src/theme.css"]);
  });

  it.each<[string, string[]]>([
    ["login", ["a"]], // title first; app notes (auto) aren't searched
    ["theme.css", ["b"]], // a file a subagent changed
    ["password form", ["a"]], // every word, anywhere in the session
    ["renamed", ["c"]], // archived sessions are still found
    ["password dark", []],
    ["   ", []],
  ])("search %j finds %j", (q, ids) => {
    expect(searchSessions(sessions, q).map((h) => h.session.id)).toEqual(ids);
  });

  it("puts title matches first, then newer, and says where the match is", () => {
    const more = [...sessions, s("d", "Old", [agent("the login page also needs a test")], 9)];
    const hits = searchSessions(more, "login");
    expect(hits.map((h) => [h.session.id, h.field])).toEqual([
      ["a", "title"],
      ["d", "agent"],
    ]);
    expect(hits[1].snippet).toContain("login page");
    const report = sessionSearchReport(searchSessions(sessions, "password"), "password");
    expect(report).toContain('"Fix login"');
    expect(report).toContain("Changed: src/auth/form.tsx");
    expect(sessionSearchReport([], "x")).toMatch(/No earlier sessions/);
  });
});
