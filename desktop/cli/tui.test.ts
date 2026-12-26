import { PassThrough } from "node:stream";
import readline from "node:readline";

import { describe, expect, it } from "vitest";

import type { AgentItem } from "@/lib/agent/loop";

import { backgroundTheme, colorDepth, helpLines, diffRows, edit, emptyEditor, frame, hardWrap, lineChanges, markdown, paint, pickTheme, plainText, readMouse, replyNotStarted, submit, textWidth, transcript, wrap, wouldChange, type Editor, type Key, type Screen } from "./tui.js";

const keys = (e: Editor, list: (Key | string)[]) => list.reduce<Editor>((x, k) => (typeof k === "string" ? edit(x, {}, k) : edit(x, k)), e);

describe("Markdown tables in ngtr", () => {
  const md = "| Step | Time |\n| --- | ---: |\n| build | 2 s |\n| **test** | 9 s |";
  it("lines the columns up when they fit", () => {
    expect(markdown(md, 40).map(plainText)).toEqual(["  Step  │ Time", "  ──────┼─────", "  build │ 2 s", "  test  │ 9 s"]);
  });
  it("shows each row as header: value lines when they don't", () => {
    const narrow = markdown("| Name | What it does |\n|---|---|\n| ngtr | NeuralGTR Code in a terminal, with tabs |", 30).map(plainText);
    expect(narrow).toEqual(["  Name: ngtr", "  What it does: NeuralGTR Code", "    in a terminal, with tabs"]);
  });
});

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
  const text = (lines: { text: string }[][]) => lines.map((l) => plainText(l).trimEnd());

  it("wraps at spaces, measures wide characters, and cuts the input box exactly", () => {
    expect(wrap("the quick brown fox", 10)).toEqual(["the quick", "brown fox"]);
    expect(textWidth("日本")).toBe(4);
    expect(hardWrap("abcdef", 4)).toEqual(["abcd", "ef"]);
  });

  it("draws a reply's Markdown: headings, lists, bold and code, code blocks on a panel", () => {
    const lines = markdown("# Done\n- **fixed** `a.ts`\n1. ran tests\n```ts\nconst x = 1;\n```", 40);
    expect(text(lines)).toEqual(["  Done", "  • fixed a.ts", "  1. ran tests", "    ts", "    const x = 1;"]);
    // The code block's rows are padded to the width on the panel background.
    expect(lines.slice(3).map((l) => textWidth(plainText(l)))).toEqual([40, 40]);
    expect(lines[4].filter((s) => s.text.trim()).every((s) => s.bg === "panel2")).toBe(true);
    const styled = markdown("**b** `c`", 40)[0];
    expect(styled.find((s) => s.text === "b")?.style).toBe("bold");
    expect(styled.find((s) => s.text === "c")?.style).toBe("code");
  });

  it("shows your messages, the replies and one line per tool call with what matters under it", () => {
    const items: AgentItem[] = [
      { kind: "user", id: "u", text: "fix it", at: 0 },
      { kind: "tool", id: "t", callId: "c", name: "run_command", args: { command: "npm test" }, status: "error", output: "1 failed\nmore" } as AgentItem,
      {
        kind: "tool",
        id: "e",
        callId: "d",
        name: "edit_file",
        args: { path: "a.ts" },
        status: "done",
        output: "ok",
        edit: { path: "a.ts", before: "a\nb", after: "a\nc\nd" },
      } as AgentItem,
      { kind: "assistant", id: "a", text: "Fixed the test.", calls: [], at: 1 },
    ];
    expect(text(transcript(items, 40))).toEqual(["┃", "┃ fix it", "┃", "", "  ┃ $ npm test", "  ┃ 1 failed", "  ┃ more", "  ✎ Edit a.ts  +2 −1", "     1   a", "     2 - b", "     2 + c", "     3 + d", "", "  Fixed the test."]);
    // The diff's added and removed rows are green and red across the panel.
    const diff = transcript(items, 40).slice(9, 12);
    expect(diff.map((l) => l.find((s) => s.text.includes("b") || s.text.includes("c") || s.text.includes("d"))?.bg)).toEqual(["del", "add", "add"]);
    expect(lineChanges("a\nb", "a\nc\nd")).toEqual({ add: 2, del: 1 });
  });

  it("marks a message waiting for the turn to end", () => {
    const queued = transcript([{ kind: "user", id: "q", text: "then deploy", at: 1, queued: true }], 40);
    expect(text(queued)).toEqual(["┃", "┃ then deploy", "┃ Sent when this turn ends", "┃"]);
    expect(queued[0][0].style).toBe("warn");
  });

  const base: Screen = {
    project: "proj",
    root: "/p/proj",
    branch: "main",
    model: "m",
    mode: "ask",
    sandbox: false,
    plugins: 0,
    version: "v1",
    items: Array.from({ length: 30 }, (_, i) => ({ kind: "user", id: `u${i}`, text: `message ${i}`, at: i }) as AgentItem),
    todos: [],
    editor: { ...emptyEditor(), text: "hello", cursor: 2 },
    status: "idle",
    elapsed: 0,
    tick: 0,
    scroll: 0,
    note: null,
    question: null,
    menu: null,
    panel: null,
  };

  it("fills the screen: transcript at the bottom, the input box with the cursor, the footer", () => {
    const f = frame(base, 50, 14);
    expect(f.lines).toHaveLength(14);
    const plain = text(f.lines);
    // Key hints fill the footer's right side as far as they fit.
    expect(plain.at(-1)).toMatch(/^ proj:main {2}no sandbox +shift\+tab mode$/);
    expect(text(frame(base, 80, 14).lines).at(-1)).toMatch(/^ proj:main {2}no sandbox +shift\+tab mode {2}\/ commands {2}\/help keys$/);
    expect(plain.slice(-6, -1)).toEqual(["┃", "┃ › hello", "┃", "┃ Ask · m", "┃"]);
    expect(f.cursor).toEqual({ row: 9, col: 6 });
    expect(plain.join("\n")).toContain("message 29");
    expect(f.maxScroll).toBeGreaterThan(0);
    expect(text(frame({ ...base, scroll: 10 }, 50, 14).lines).join("\n")).toContain("↓ 10 more lines below");
    // Every line fits the width, even with wide text.
    const wide = frame({ ...base, items: [{ kind: "user", id: "w", text: "日本".repeat(60), at: 0 }] }, 30, 10);
    for (const l of wide.lines) expect(textWidth(plainText(l))).toBeLessThanOrEqual(30);
  });

  it("wraps a key's description under itself in a panel (/help at 50 columns)", () => {
    const help = text(frame({ ...base, panel: { title: "Help", lines: helpLines() } }, 50, 60).lines);
    const at = help.findIndex((l) => l.includes("Ctrl+X <key>"));
    expect(help[at]).toMatch(/Ctrl\+X <key> {5}the leader/);
    // The next line goes on under the description, not under the key.
    expect(help[at + 1]).toMatch(/^┃ {20}\S/);
  });

  it("the box says Shell for a ! command, lists what goes with the next message, and keeps line breaks", () => {
    const shell = text(frame({ ...base, editor: { ...emptyEditor(), text: "!npm test", cursor: 9 } }, 90, 14).lines);
    expect(shell.join("\n")).toMatch(/┃ Shell · runs in the project/);
    const attached = text(frame({ ...base, attached: ["a.ts#3-4", "$ npm test"] }, 90, 14).lines);
    expect(attached.join("\n")).toContain("Ask · m · + a.ts#3-4, $ npm test");
    expect(hardWrap("one\ntwo three", 6)).toEqual(["one", "two th", "ree"]);
    const two = frame({ ...base, editor: { ...emptyEditor(), text: "first\nsecond", cursor: 12 } }, 50, 14);
    expect(text(two.lines).slice(-7, -3)).toEqual(["┃", "┃ › first", "┃ second", "┃"]);
    expect(two.cursor?.col).toBe(2 + "second".length);
  });

  it("shows the start screen on an empty session, and the working line with the clock", () => {
    const start = text(frame({ ...base, items: [] }, 70, 24).lines).join("\n");
    expect(start).toContain("█▄ █");
    expect(start).toContain("Code  v1");
    expect(start).toContain("Shift+Tab mode");
    // Too narrow for the block letters: the name in plain text.
    expect(text(frame({ ...base, items: [] }, 40, 24).lines).join("\n")).toContain("NeuralGTR");
    const working = text(frame({ ...base, status: "working", elapsed: 75 }, 50, 14).lines).join("\n");
    expect(working).toContain("Working  1m 15s · esc to stop");
    // Before the reply starts, what it waits for, with the detail under it.
    const waking = text(frame({ ...base, status: "working", elapsed: 12, wait: { title: "Starting the GPU…", detail: "After a quiet spell it takes up to a minute." } }, 60, 16).lines).join("\n");
    expect(waking).toContain("Starting the GPU…  12s · esc to stop");
    expect(waking).toContain("After a quiet spell it takes up to a minute.");
    expect(waking).not.toContain("Working");
  });

  it("knows when the model hasn't started its reply: a streaming reply with nothing in it yet", () => {
    const reply = (extra: Partial<Extract<AgentItem, { kind: "assistant" }>>) => ({ kind: "assistant", id: "r", text: "", calls: [], at: 0, streaming: true, ...extra }) as AgentItem;
    const user: AgentItem = { kind: "user", id: "u", text: "hi", at: 0 };
    expect(replyNotStarted([user, reply({})])).toEqual({ id: "r" });
    expect(replyNotStarted([user, reply({ retry: "Busy, trying again in 5 s…" })])).toEqual({ id: "r", retry: "Busy, trying again in 5 s…" });
    for (const started of [{ text: "Hel" }, { reasoning: "hmm" }, { drafting: { name: "write_file", path: "a.ts", chars: 3 } }, { streaming: false }])
      expect(replyNotStarted([user, reply(started)])).toBeNull();
    expect(replyNotStarted([user])).toBeNull();
  });

  it("asks about a tool call over the input box: the command, the plugin's note, the choices; no cursor", () => {
    const tool = { kind: "tool", id: "t", callId: "c", name: "run_command", args: { command: "npm test" }, status: "waiting", output: "", notice: "Careful: runs npm test" } as Extract<AgentItem, { kind: "tool" }>;
    const f = frame({ ...base, question: { kind: "tool", tool, choices: ["Yes", "Always", "No"], selected: 1 } }, 60, 20);
    const plain = text(f.lines).join("\n");
    expect(plain).toContain("Run this command?");
    expect(plain).toContain("Permission needed");
    expect(plain).toContain("$ npm test");
    expect(plain).toContain("▸ Careful: runs npm test");
    expect(plain).toContain("❯ Always");
    expect(f.cursor).toBeNull();
  });

  it.each<[string, string, Record<string, unknown>, string[]]>([
    ["an edit", "edit_file", { path: "a", old_string: "a", new_string: "b" }, ["-a", "+b"]],
    ["several edits", "multi_edit", { path: "a", edits: [{ old_string: "a", new_string: "" }, { old_string: "", new_string: "c", replace_all: true }] }, ["-a", "Everywhere this text is in the file:", "+c"]],
    ["a change of line endings alone", "edit_file", { path: "a", old_string: "a\r\nb\r\n", new_string: "a\nb\n" }, ["-a<U+000D>", "-b<U+000D>", "+a", "+b"]],
    ["a Windows file", "write_file", { path: "a", content: "a\r\nb" }, ["The file will hold only this. Whatever is in it now goes.", "+a", "+b"]],
    ["what can't be seen", "write_file", { path: "a", content: "a\u202eb" }, ["The file will hold only this. Whatever is in it now goes.", "+a<U+202E>b"]],
    ["a patch, with its lines that look like headers", "apply_patch", { patch: "*** Begin Patch\n*** Update File: a\n*** Move to: b\n@@\n---i;\n+++j;\n*** End Patch" }, ["Update File: a", "Move to: b", "---i;", "+++j;"]],
    ["a command, which changes nothing by itself", "run_command", { command: "ls" }, []],
  ])("shows what %s would change", (_, name, args, lines) => expect(wouldChange({ name, args }).map((l) => l.kind + l.text)).toEqual(lines));

  it("shows the whole of a long line, and spaces in a name, in a question", () => {
    const ask = (name: string, args: Record<string, unknown>) => {
      const tool = { kind: "tool", id: "t", callId: "c", name, args, status: "waiting", output: "" } as Extract<AgentItem, { kind: "tool" }>;
      return text(frame({ ...base, question: { kind: "tool", tool, choices: ["Yes", "No"], selected: 1 } }, 60, 30).lines).join("\n");
    };
    expect(ask("write_file", { path: "a", content: `${"x".repeat(200)}danger` })).toContain("danger");
    expect(ask("delete_file", { path: "a  b" })).toContain("a  b?");
  });

  it("shows the / menu with the selected command marked", () => {
    const f = frame({ ...base, editor: { ...emptyEditor(), text: "/te", cursor: 3 }, menu: { items: [{ label: "/test", detail: "Run the tests" }, { label: "/terse" }], selected: 0 } }, 60, 16);
    const plain = text(f.lines).join("\n");
    expect(plain).toMatch(/❯ \/test +Run the tests/);
  });

  it("paints styles in 24-bit or 256 colours on their backgrounds, and only bold, dim and reverse without colour", () => {
    const err = [{ text: "x", style: "error" as const }];
    // The app's own tokens (web/src/app/globals.css): --danger for errors, the text colour (no blue) for the accent.
    expect(paint(err, { depth: "truecolor", theme: "dark" })).toBe("\x1b[38;2;255;107;97mx\x1b[0m");
    expect(paint(err, { depth: "truecolor", theme: "light" })).toBe("\x1b[38;2;208;52;44mx\x1b[0m");
    expect(paint([{ text: "x", style: "accent" }], { depth: "truecolor", theme: "dark" })).toBe("\x1b[38;2;236;236;236mx\x1b[0m");
    expect(paint([{ text: "x", style: "accent" }], { depth: "truecolor", theme: "light" })).toBe("\x1b[38;2;13;13;13mx\x1b[0m");
    const in256 = paint(err, { depth: "256", theme: "dark" });
    expect(in256.startsWith("\x1b[38;5;") && in256.endsWith("mx\x1b[0m")).toBe(true);
    expect(paint([{ text: "x", bg: "add" }], { depth: "truecolor", theme: "dark" })).toBe("\x1b[48;2;29;53;39mx\x1b[0m");
    expect(paint([...err, { text: "y", bg: "panel" }], { depth: "none", theme: "dark" })).toBe("xy");
    expect(paint([{ text: "x", style: "bold" }], { depth: "none", theme: "dark" })).toBe("\x1b[1mx\x1b[0m");
    expect(paint([{ text: "x", style: "choice" }], { depth: "none", theme: "dark" })).toBe("\x1b[1;7mx\x1b[0m");
  });

  it("picks colours from the environment and the terminal's background answer", () => {
    const cases: [Record<string, string>, string | null, string, string][] = [
      [{}, null, "256", "dark"],
      [{ COLORTERM: "truecolor" }, "\x1b]11;rgb:ffff/ffff/ffff\x07", "truecolor", "light"],
      [{ COLORTERM: "24bit" }, "\x1b]11;rgb:1e1e/1e1e/1e1e\x1b\\", "truecolor", "dark"],
      [{ NGTR_THEME: "light" }, "\x1b]11;rgb:0000/0000/0000\x07", "256", "light"],
      [{ NO_COLOR: "1", COLORTERM: "truecolor" }, null, "none", "dark"],
      [{ TERM: "dumb" }, "garbage", "none", "dark"],
    ];
    for (const [env, reply, depth, theme] of cases) expect([colorDepth(env), pickTheme(env, reply)]).toEqual([depth, theme]);
    expect(backgroundTheme("\x1b]11;rgb:f/f/f\x07")).toBe("light");
    expect(backgroundTheme("nothing")).toBeNull();
  });

  it("diffs by lines: changes with context around them, hunks apart, line numbers from the new file", () => {
    const before = Array.from({ length: 20 }, (_, i) => `l${i + 1}`).join("\n");
    const after = before.replace("l3", "L3").replace("l17", "L17");
    const rows = diffRows(before, after);
    const shown = rows.map((r) => (r ? `${r.kind}${r.n} ${r.text}` : "⋯"));
    expect(shown).toEqual([" 1 l1", " 2 l2", "-3 l3", "+3 L3", " 4 l4", " 5 l5", "⋯", " 15 l15", " 16 l16", "-17 l17", "+17 L17", " 18 l18", " 19 l19"]);
    expect(diffRows("a", "a")).toEqual([]);
    expect(diffRows("", "x\ny").map((r) => r?.kind)).toEqual(["+", "+"]);
  });
});

describe("the mouse wheel in ngtr", () => {
  /** What the terminal sends, through Node's readline as the app reads it: wheel turns, and the keys left typed. */
  const read = (bytes: string) => {
    const s = new PassThrough();
    readline.emitKeypressEvents(s);
    const wheel: string[] = [];
    let typed = "";
    let pending: string | null = null;
    s.on("keypress", (t: string | undefined, k: Key) => {
      const m = readMouse(pending, k ?? { sequence: t });
      pending = m.pending;
      if (m.wheel) wheel.push(m.wheel);
      if (!m.consumed) typed += t ?? "";
    });
    s.write(bytes);
    return { wheel, typed };
  };
  it.each([
    ["wheel up", "\x1b[<64;10;5M", ["up"], ""],
    ["wheel down", "\x1b[<65;120;40M", ["down"], ""],
    ["wheel with Ctrl held", "\x1b[<81;3;3M", ["down"], ""],
    ["a click and its release type nothing", "\x1b[<0;5;5M\x1b[<0;5;5m", [], ""],
    ["a sideways wheel is ignored", "\x1b[<66;5;5M", [], ""],
    ["keys around reports stay typed", "a\x1b[<64;1;1Mb\x1b[<65;1;1Mc", ["up", "down"], "abc"],
  ])("%s", (_, bytes, wheel, typed) => {
    expect(read(bytes)).toEqual({ wheel, typed });
  });
});
