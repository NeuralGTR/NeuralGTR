import { describe, expect, it } from "vitest";

import type { CodeSession } from "@/lib/agent/protocol";

import { exportJson, findSession, parseExport, sessionsText } from "./sessions";

const s = (id: string, over: Partial<CodeSession> = {}): CodeSession => ({ id, projectId: "local:/a", title: `Title ${id}`, createdAt: 0, updatedAt: 0, items: [], todos: [], mode: "ask", ...over });

describe("ngtr session", () => {
  it("finds a session by its id or a unique start", () => {
    const list = [s("abc123"), s("abd456"), s("abc")];
    expect(findSession(list, "abc")?.id).toBe("abc");
    expect(findSession(list, "abd")?.id).toBe("abd456");
    expect(findSession(list, "ab")).toBeNull();
    expect(findSession(list, "zz")).toBeNull();
  });

  it("lists newest first, archived ones only when asked", () => {
    const now = 10 * 3600_000;
    const list = [
      s("old-session", { updatedAt: now - 3 * 3600_000, items: [{ id: "u", kind: "user", text: "hi" } as CodeSession["items"][number]] }),
      s("new-session", { updatedAt: now - 20_000 }),
      s("gone-session", { archived: true, updatedAt: now }),
    ];
    expect(sessionsText(list, { archived: false, now }).split("\n").filter(Boolean)).toEqual(["new-sessio  just now  0 msg  Title new-session", "old-sessio  3h ago    1 msg  Title old-session"]);
    expect(sessionsText(list, { archived: true, now })).toContain("gone-sessi");
    expect(sessionsText([], { archived: false, now })).toBe("No sessions yet.\n");
  });

  it("reads back what it exports into this project, without a running turn's claim", () => {
    const out = parseExport(exportJson([s("abcd1234", { projectId: "local:/elsewhere", claim: { attempts: 1 } } as unknown as Partial<CodeSession>)]), "local:/here");
    expect(out).toHaveLength(1);
    expect(out[0].projectId).toBe("local:/here");
    expect(out[0]).not.toHaveProperty("claim");
    expect(parseExport(JSON.stringify(s("bare-one")), "p")[0].id).toBe("bare-one");
  });

  it.each([
    ["not json", /isn't JSON/],
    ['{"sessions":[{"title":"x"}]}', /Session 1 .* isn't one/],
    ['[{"id":"../../etc","items":[]}]', /isn't one/],
  ])("refuses %s", (text, err) => expect(() => parseExport(text, "p")).toThrow(err));
});
