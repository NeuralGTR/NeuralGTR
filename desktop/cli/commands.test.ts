import { describe, expect, it } from "vitest";

import type { AgentItem } from "@/lib/agent/loop";
import type { CodeSession } from "@/lib/agent/protocol";

import { filterPalette, keepRedo, lastUndoable, sessionChoices } from "./commands";

const user = (id: string, auto?: boolean): AgentItem => ({ kind: "user", id, text: id, at: 0, ...(auto ? { auto: "files-restored" as const } : {}) });
const reply = (id: string): AgentItem => ({ kind: "assistant", id, text: "ok", at: 0 }) as AgentItem;
const session = (id: string, items: AgentItem[], more: Partial<CodeSession> = {}): CodeSession => ({ id, projectId: "p", title: id, createdAt: 0, updatedAt: 0, items, todos: [], mode: "ask", ...more });

describe("/undo and /redo", () => {
  it("takes back the last message you typed, never one the app added", () => {
    expect(lastUndoable([user("a"), reply("r"), user("b"), reply("s"), user("note", true)])?.id).toBe("b");
    expect(lastUndoable([reply("r")])).toBeNull();
  });

  it("keeps the redo stack only while the session is exactly where the undo left it", () => {
    const s = session("s", [user("a"), reply("r")]);
    const stack = [{ session: s, snapshot: null }];
    const at = { id: "s", count: 2, lastId: "r" };
    expect(keepRedo(stack, s, at)).toHaveLength(1);
    expect(keepRedo(stack, session("s", [user("a"), reply("r"), user("new")]), at)).toEqual([]);
    expect(keepRedo(stack, session("s", [user("a"), reply("other")]), at)).toEqual([]);
    expect(keepRedo(stack, session("t", [user("a"), reply("r")]), at)).toEqual([]);
    expect(keepRedo(stack, s, null)).toEqual([]);
  });
});

describe("/sessions", () => {
  it("lists this folder's sessions newest first, without archived ones or automation runs", () => {
    const all = {
      a: session("a", [], { updatedAt: 1 }),
      b: session("b", [], { updatedAt: 3 }),
      c: session("c", [], { updatedAt: 2, archived: true }),
      d: session("d", [], { updatedAt: 4, projectId: "other" }),
      e: session("e", [], { updatedAt: 5, automation: "x" }),
    };
    expect(sessionChoices(all, "p").map((s) => s.id)).toEqual(["b", "a"]);
  });
});

describe("the Ctrl+P palette", () => {
  const entries = [{ label: "/new", detail: "Start a new session" }, { label: "/sessions", detail: "Pick another session" }, { label: "/undo", detail: "Take back the last message" }, { label: "Edit the message in $EDITOR", detail: "Ctrl+G" }];
  it.each([
    ["", ["/new", "/sessions", "/undo", "Edit the message in $EDITOR"]],
    ["ses", ["/sessions", "/new"]],
    ["/un", ["/undo"]],
    ["message", ["Edit the message in $EDITOR", "/undo"]],
    ["edit ctrl", ["Edit the message in $EDITOR"]],
    ["zzz", []],
  ])("%j", (q, want) => expect(filterPalette(entries, q).map((e) => e.label)).toEqual(want));
});
