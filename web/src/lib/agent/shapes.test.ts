import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { automationOf, sessionOf } from "./shapes";

const base = { id: "s", projectId: "p1", title: "One", createdAt: 1, updatedAt: 2, todos: [], mode: "ask" };
const user = { kind: "user", id: "u", text: "hi", at: 1 };
const reply = { kind: "assistant", id: "a", text: "", calls: [{ id: "c", name: "edit_file", arguments: "{}" }], at: 2, streaming: false };
const tool = { kind: "tool", id: "t", callId: "c", name: "edit_file", args: { path: "a" }, status: "done", output: "" };
const project = { id: "p1", name: "One", root: "/work/one", network: true, addedAt: 1 };
const ctx = { project, model: "m", modelInfo: { id: "m" }, describer: null, contextTokens: 8000, sandbox: true, platform: "linux" };
const asWritten = (v: unknown): unknown => JSON.parse(JSON.stringify(v));

/** What each version wrote, by the types in git's history (protocol.ts, loop.ts, automations.ts): the day from which it did. */
const SESSIONS: Record<string, object> = {
  "2026-11-25, in the window": { ...base, items: [user, reply, { ...tool, edit: { path: "a", before: "", after: "x" }, exitCode: 0 }, { kind: "error", id: "e", text: "x" }, { kind: "plan", id: "p", plan: "x", status: "proposed" }, { kind: "checkpoint", id: "k", snapshot: "abc", at: 1, label: "x" }] },
  "2026-11-25, with files": { ...base, workMode: "auto-edit", items: [{ ...user, command: "/init", attachments: [{ id: "f", name: "a.txt", size: 1, kind: "text", text: "x", truncated: false }] }] },
  "2026-11-26, on disk": { ...base, items: [{ ...user, steer: true }, { ...user, id: "u2", auto: "background" }, { kind: "compaction", id: "c", at: 1, status: "done", text: "x", steps: 3 }, { ...tool, sub: [user, reply, tool], background: { status: "running" } }] },
  "2026-11-26, with goals and helpers": { ...base, automation: "a1", lead: "l", unread: true, archived: false, goal: { status: "working", objective: "x", round: 1 }, items: [{ ...user, auto: "team", from: { id: "l", title: "x" } }] },
  "with subagents of its own": { ...base, items: [{ ...tool, subagent: { id: "x", agent: "explore", branch: "b" } }] },
  "with what a turn was started with": { ...base, pluginContext: "x", instructionBaseline: { files: {} }, projectMap: { text: null, compaction: null }, projectChecks: { text: "x", compaction: "c" }, claim: { ctx, attempts: 1 }, items: [user] },
  "with a cloud computer": { ...base, local: true, computer: false, variant: "high", agent: "x", redo: 1, cloud: { repo: "a/b", commit: "c" }, mcpSkills: ["x"], items: [{ ...reply, usage: { input: 1, output: 2 }, cost: 0.1, model: "m", retries: ["x"] }] },
};
const AUTOMATION = { id: "a1", name: "Nightly", prompt: "x", ctx, mode: "ask", enabled: true, createdAt: 1, nextAt: 5, lastRun: null, runs: { day: "2026-11-26", count: 1 } };
const AUTOMATIONS: Record<string, object> = {
  "2026-11-26": { ...AUTOMATION, schedule: { kind: "daily", time: "03:00", days: [] } },
  "every so often": { ...AUTOMATION, schedule: { kind: "every", minutes: 30 }, lastRun: { at: 1, status: "started", sessionId: "s" } },
  "with a history": { ...AUTOMATION, schedule: { kind: "daily", time: "03:00", days: [1] }, worktree: true, history: [{ at: 1, status: "skipped", note: "x" }] },
};

describe("what the app wrote", () => {
  it.each(Object.entries(SESSIONS))("a session of an older version is read as it is: %s", (_, s) => {
    expect(sessionOf(asWritten(s))).toEqual({ value: asWritten(s), wrong: [] });
  });
  it.each(Object.entries(AUTOMATIONS))("so is an automation: %s", (_, a) => {
    expect(automationOf(asWritten(a))).toEqual({ value: asWritten(a), wrong: [] });
  });

  it("each recorded session too", () => {
    const dir = path.join(import.meta.dirname, "../../../../app/fixtures");
    const all: Record<string, unknown>[] = [];
    const look = (v: unknown): void => {
      if (!v || typeof v !== "object") return;
      const s = v as Record<string, unknown>;
      if (Array.isArray(s.items) && typeof s.projectId === "string" && "createdAt" in s) all.push(s);
      Object.values(v).forEach(look);
    };
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".json"))) {
      const words = readFileSync(path.join(dir, f), "utf8");
      if (!words.includes('"projectId"')) continue;
      try {
        look(JSON.parse(words));
      } catch {
        words.split("\n").filter(Boolean).forEach((l) => look(JSON.parse(l)));
      }
    }
    expect(all.length).toBeGreaterThan(100);
    for (const s of all) expect(sessionOf(s)).toEqual({ value: s, wrong: [] });
  });

  it("a note of the first version, which only said that the app sent it, is still the app's", () => {
    const { value } = sessionOf({ ...base, items: [{ ...user, auto: true }] });
    expect(value?.items).toEqual([{ ...user, auto: "file-nudge" }]);
  });
});

describe("a session that is wrong in part", () => {
  it("is read without what nothing depends on", () => {
    const wrong = {
      ...{ ...base, title: 1, mode: null, todos: [null, { content: "x", status: "pending" }], goal: "x", unread: "x", redo: "x", mcpSkills: [1, "x"], claim: { attempts: 0 } },
      items: [
        { ...user, at: "x", attachments: [null, { id: "f", name: "a", kind: "text", text: "x" }] },
        { ...reply, usage: { input: 1, output: null }, cost: "x", retries: "x", model: 3 },
        { ...tool, edits: [null], exitCode: "x", sub: [null], background: 1 },
        { kind: "later", id: "l", any: 1 },
      ],
    };
    const got = sessionOf(asWritten(wrong));
    expect(got.value).toEqual({
      ...{ ...base, title: "", mode: "ask", todos: [{ content: "x", status: "pending" }], redo: "x", mcpSkills: ["x"] },
      items: [{ kind: "user", id: "u", text: "hi", attachments: [{ id: "f", name: "a", kind: "text", text: "x", size: 0, truncated: false }] }, reply, { ...tool, edits: [] }, { kind: "later", id: "l", any: 1 }],
    });
    expect(got.wrong).toContain("items[1].usage.output");
    // What was mended is right.
    expect(sessionOf(got.value).wrong).toEqual([]);
  });

  it.each(["local", "computer", "agent", "workProjectId", "lead", "automation", "cloud"])("isn't read when its %s can't be, as it would then be allowed more or work elsewhere", (name) => {
    expect(sessionOf({ ...base, items: [], [name]: 1 })).toEqual({ value: null, wrong: [name] });
  });
  it("nor is an automation without its sandbox, its command or its worktree", () => {
    const good = AUTOMATIONS["2026-11-26"];
    for (const more of [{ command: 1 }, { script: 1 }, { worktree: "x" }, { mode: 1 }, { ctx: { ...ctx, sandbox: "yes" } }]) expect(automationOf({ ...good, ...more }).value).toBeNull();
    expect(automationOf({ ...good, name: 1, history: [null], lastRun: "x" }).value).toEqual({ ...good, name: "", history: [], lastRun: null });
  });
});
