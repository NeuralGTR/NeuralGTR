import { describe, expect, it } from "vitest";

import type { AgentItem } from "@/lib/agent/loop";

import { edit, emptyEditor, frame, hardWrap, submit, textWidth, transcript, wrap, type Editor, type Key, type Screen } from "./tui.js";

const keys = (e: Editor, list: (Key | string)[]) => list.reduce<Editor>((x, k) => (typeof k === "string" ? edit(x, {}, k) : edit(x, k)), e);

describe("ngtr's line editor", () => {
  it("types, moves and deletes like a shell line", () => {
    let e = keys(emptyEditor(), ["hello world"]);
    e = keys(e, [{ name: "left", meta: true }, "big "]);
    expect(e).toMatchObject({ text: "hello big world", cursor: 10 });
    e = keys(e, [{ name: "w", ctrl: true }]);
    expect(e.text).toBe("hello world");
    e = keys(e, [{ name: "a", ctrl: true }, { name: "delete" }, { name: "e", ctrl: true }, { name: "backspace" }]);
    expect(e).toMatchObject({ text: "ello worl", cursor: 9 });
    e = keys(e, [{ name: "a", ctrl: true }, { name: "k", ctrl: true }]);
    expect(e.text).toBe("");
  });

  it("goes through earlier messages and gives back what was being typed", () => {
    let e = keys(emptyEditor(["first", "second"]), ["draft"]);
    e = keys(e, [{ name: "up" }]);
    expect(e.text).toBe("second");
    e = keys(e, [{ name: "up" }, { name: "up" }]);
    expect(e.text).toBe("first");
    e = keys(e, [{ name: "down" }, { name: "down" }]);
    expect(e.text).toBe("draft");
  });

  it("keeps a paste on one line without control characters, and adds sent messages to the history once", () => {
    const e = keys(emptyEditor(), ["a\nb\x1b[31m\x07"]);
    expect(e.text).toBe("a b[31m");
    const r = submit({ ...e, text: "  run tests  " });
    expect(r.text).toBe("run tests");
    expect(submit({ ...r.editor, text: "run tests" }).editor.history).toEqual(["run tests"]);
  });
});

describe("ngtr's screen", () => {
  it("wraps at spaces, measures wide characters, and cuts the input box exactly", () => {
    expect(wrap("the quick brown fox", 10)).toEqual(["the quick", "brown fox"]);
    expect(textWidth("日本")).toBe(4);
    expect(hardWrap("abcdef", 4)).toEqual(["abcd", "ef"]);
  });

  it("shows messages, replies and one line per tool call", () => {
    const items: AgentItem[] = [
      { kind: "user", id: "u", text: "fix it", at: 0 },
      { kind: "tool", id: "t", callId: "c", name: "run_command", args: { command: "npm test" }, status: "error", output: "1 failed\nmore" } as AgentItem,
      { kind: "assistant", id: "a", text: "Fixed the test.", calls: [], at: 1 },
    ];
    expect(transcript(items, 40).map((l) => l.text)).toEqual(["› fix it", "  ✗ run_command npm test: 1 failed", "", "Fixed the test."]);
  });

  it("fills the screen: header, transcript at the bottom, box with the cursor, hints", () => {
    const s: Screen = {
      project: "proj",
      model: "m",
      mode: "ask",
      sandbox: false,
      items: Array.from({ length: 30 }, (_, i) => ({ kind: "user", id: `u${i}`, text: `message ${i}`, at: i }) as AgentItem),
      editor: { ...emptyEditor(), text: "hello", cursor: 2 },
      status: "idle",
      scroll: 0,
      note: null,
    };
    // Colour codes off, to compare the text.
    const strip = (l: string) => l.replaceAll(new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g"), "");
    const f = frame(s, 40, 12);
    expect(f.lines).toHaveLength(12);
    const plain = f.lines.map((l) => strip(l));
    expect(plain[0]).toBe("ngtr · proj · m · ask");
    expect(plain.at(-3)).toMatch(/─+/);
    expect(plain.at(-2)).toBe("› hello");
    expect(f.cursor).toEqual({ row: 10, col: 4 });
    expect(plain.slice(1, 8).join("\n")).toContain("message 29");
    expect(f.maxScroll).toBeGreaterThan(0);
    const up = frame({ ...s, scroll: 10 }, 40, 12).lines.map((l) => strip(l));
    expect(up.join("\n")).toContain("↓ 10 more lines");
    const asking = frame({ ...s, status: { ask: "run_command npm test" } }, 40, 12).lines.map((l) => strip(l));
    expect(asking.join("\n")).toContain("Allow run_command npm test?");
  });
});
