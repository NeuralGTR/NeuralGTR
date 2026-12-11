import { describe, expect, it } from "vitest";

import type { ModelInfo } from "@/lib/chat/api-client";
import { newId, type AgentItem } from "@/lib/agent/loop";
import type { CodeSession } from "@/lib/agent/protocol";
import { exportSession, importSession, SESSION_FORMAT } from "@/lib/agent/session-export";

import { cleanSharedSession } from "@/lib/agent/session-share";

import { exportText, findSession, pickAgent, pickModel, readSessionFile, sessionsText, shareBody } from "./sessions";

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

  // One format with the app (docs/product/desktop.md#exporting-and-importing-a-session): a file from either opens in the other.
  const item = (text: string) => ({ id: newId(), kind: "user", text }) as AgentItem;
  const tool = { id: "t1", kind: "tool", callId: "c1", name: "read_file", args: { path: "/work/app/src/a.ts" }, status: "done", output: "API_KEY=sk-abcdefghijklmnop1234" } as AgentItem;
  const mine = s("abcd1234", { projectId: "local:/work/app", title: "Fix /work/app/src/a.ts", items: [item("look at /work/app/src/a.ts"), tool], model: "m1", variant: "deep" });

  it("writes the app's session file, which the app's import opens, and reads it back as a new session here", () => {
    const text = exportText(mine, { strip: false, root: "/work/app", now: 5 });
    expect(JSON.parse(text).format).toBe(SESSION_FORMAT);
    const inApp = importSession(text, "proj-1", 9);
    expect(inApp).toMatchObject({ projectId: "proj-1", title: mine.title, model: "m1", variant: "deep" });
    expect(inApp.items).toEqual(mine.items);
    const [back] = readSessionFile(text, "local:/here", 9);
    expect(back).toMatchObject({ projectId: "local:/here", title: mine.title });
    expect(back.id).not.toBe(mine.id);
  });

  it("opens a file the app exported", () => {
    const fromApp = JSON.stringify(exportSession(mine, { strip: false, roots: ["/work/app"], now: 5 }));
    expect(readSessionFile(fromApp, "local:/here", 9).map((x) => x.items)).toEqual([mine.items]);
  });

  it("with --strip, removes the session's folder, file contents and secrets", () => {
    const text = exportText(mine, { strip: true, root: "/work/app", now: 5 });
    expect(text).not.toContain("/work/app");
    expect(text).not.toContain("sk-abcdefghijklmnop1234");
    expect(JSON.parse(text)).toMatchObject({ stripped: true, session: { title: "Fix <project>/src/a.ts" } });
  });

  it("share sends the stripped copy the app sends, which the service accepts as it is", () => {
    const body = shareBody(mine, { root: "/work/app", diffs: false });
    expect(body.source).toBe("abcd1234");
    expect(JSON.stringify(body)).not.toContain("/work/app");
    expect(JSON.stringify(body)).not.toContain("sk-abcdefghijklmnop1234");
    expect(cleanSharedSession(JSON.parse(JSON.stringify(body.session)))).toEqual(body.session);
  });

  it.each([
    ["the old export", (x: CodeSession[]) => JSON.stringify({ format: "neuralgtr-code-sessions/v1", sessions: x })],
    ["a list of sessions", (x: CodeSession[]) => JSON.stringify(x)],
    ["one bare session", (x: CodeSession[]) => JSON.stringify(x[0])],
  ])("still reads ngtr's older files: %s, without a running turn's claim", (_, write) => {
    const old = s("abcd1234", { projectId: "local:/elsewhere", items: [item("hi")], claim: { attempts: 1 } } as unknown as Partial<CodeSession>);
    const out = readSessionFile(write([old]), "local:/here", 9);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ projectId: "local:/here", title: old.title, items: old.items });
    expect(out[0]).not.toHaveProperty("claim");
  });

  it.each([
    ["not json", /isn't JSON/],
    ['{"format":"something-else","session":{}}', /isn't a NeuralGTR Code session/],
    ['{"sessions":[{"title":"x"}]}', /Session 1 .*damaged/],
    ['[{"items":[{"kind":"user"}]}]', /damaged/],
  ])("refuses %s", (text, err) => expect(() => readSessionFile(text, "p", 1)).toThrow(err));
});

describe("ngtr --model", () => {
  const models = [{ id: "gtr-1" }, { id: "ext:envanthropic:claude-x" }, { id: "odd#name" }] as ModelInfo[];
  it.each([
    ["gtr-1", { model: "gtr-1" }],
    ["gtr-1#deep", { model: "gtr-1", variant: "deep" }],
    ["gtr-1#FAST", { model: "gtr-1", variant: "fast" }],
    ["claude-x#deep", { model: "ext:envanthropic:claude-x", variant: "deep" }],
    ["odd#name", { model: "odd#name" }],
    ["not-listed#fast", { model: "not-listed", variant: "fast" }],
  ])("%s", (asked, want) => expect(pickModel(models, asked)).toEqual(want));
  it("refuses a variant that doesn't exist, naming the ones that do", () => expect(pickModel(models, "gtr-1#turbo")).toEqual({ error: expect.stringMatching(/no model variant "turbo".*fast, deep/) }));

  // --agent: the main agents the host would run as, read from the same files (.neuralgtr/agents/, yours).
  const agentFiles = [
    { name: "docs-writer", source: "project" as const, text: "---\ndescription: Writes docs\n---\nWrite the docs." },
    { name: "explore", source: "user" as const, text: "---\ndescription: Looks around\nmode: subagent\n---\nLook." },
  ];
  it.each([
    ["a main agent of the project", agentFiles, "docs-writer", { agent: "docs-writer" }],
    ["a subagent, which can't be run as", agentFiles, "explore", { error: expect.stringMatching(/no custom agent called “explore”.*docs-writer/) }],
    ["a name that isn't there", agentFiles, "nope", { error: expect.stringContaining("The ones here:") }],
    ["any name where there are none", [], "docs-writer", { error: expect.stringContaining(".neuralgtr/agents/<name>.md") }],
  ])("--agent: %s", (_, files, asked, want) => expect(pickAgent(files, asked)).toEqual(want));
});
