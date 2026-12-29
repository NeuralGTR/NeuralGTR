import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { YES_AFTER_MS, alsoDoes, canShow, proposedChanges, waitingCall, wouldRun, yesGuard, type ToolItem } from "./question";
import { mixedReturns, visible, visibleLine } from "./visible";

const call = (id: string, name: string, status: ToolItem["status"], sub?: ToolItem[]): ToolItem => ({ kind: "tool", id, callId: id, name, args: {}, status, output: "", ...(sub ? { sub } : {}) });

it.each<[string, ToolItem[], string, string | undefined]>([
  ["a call of its own", [call("a", "run_command", "waiting")], "a", "a"],
  ["the call inside a script, not the script", [call("a", "run_script", "waiting", [call("b", "read_file", "done"), call("c", "run_command", "waiting")])], "a", "c"],
  ["a subagent's call", [call("a", "task", "running", [call("b", "delete_file", "waiting")])], "b", "b"],
  ["the call inside a subagent's script", [call("a", "task", "running", [call("b", "run_script", "waiting", [call("c", "delete_file", "waiting")])])], "b", "c"],
  ["none that is there", [call("a", "run_command", "done")], "z", undefined],
])("finds %s", (_, items, toolId, id) => {
  expect(waitingCall(items, { toolId, ask: "q" })?.id).toBe(id);
  expect(waitingCall(items, null)).toBeUndefined();
});

it.each<[string, Record<string, unknown>, string | null]>([
  ["run_command", { command: "npm test" }, "npm test"],
  ["start_background", { command: "npm run dev" }, "npm run dev"],
  ["browser_eval", { script: "1 + 1" }, "1 + 1"],
  ["mcp__team__post", { text: "hi" }, '{\n  "text": "hi"\n}'],
  ["run_terminal", { command: "ls" }, "ls"],
  ["browser_type", { ref: 3, value: "rm -rf\u00a0/" }, "rm -rf<U+00A0>/"],
  ["run_command", { command: "a \u009b8m b\u202e\r\n\tc\r d" }, "a <U+009B>8m b<U+202E><U+000D>\n\tc<U+000D> d"],
  ["mcp__team__post", { text: "\u200b" }, '{\n  "text": "<U+200B>"\n}'],
  ["delete_file", { path: "a.ts" }, null],
])("says what %s would run", (name, args, text) => expect(wouldRun({ name, args })).toBe(text));

it.each([
  ["a windows line\r", "a windows line"],
  ["shown\rhidden", "shown<U+000D>hidden"],
  ["if (admin\u202e\u2066) {", "if (admin<U+202E><U+2066>) {"],
  ["\ufeffconst a\u200b = 1;\t// é 日本 👩‍💻", "<U+FEFF>const a<U+200B> = 1;\t// é 日本 👩‍💻"],
])("writes out what a diff's line hides: %j", (line, text) => expect(visibleLine(line)).toBe(text));

it.each<[string, Record<string, unknown>, [string, string, boolean][] | null, boolean]>([
  ["edit_file", { path: "a", old_string: "a", new_string: "b" }, [["a", "b", false]], true],
  ["edit_file", { path: "a", old_string: "a", new_string: "b", replace_all: true }, [["a", "b", true]], true],
  ["write_file", { path: "a", content: "b" }, [["", "b", false]], true],
  ["multi_edit", { path: "a", edits: [{ old_string: "a", new_string: "b" }, { old_string: "c", new_string: "" }] }, [["a", "b", false], ["c", "", false]], true],
  // Any part that can't be read makes the whole one that can't be shown.
  ["multi_edit", { path: "a", edits: [{ old_string: "a", new_string: "b" }, null] }, null, false],
  ["multi_edit", { path: "a", edits: [] }, null, false],
  ["edit_file", { path: "a", old_string: "a" }, null, false],
  ["edit_file", { old_string: "a", new_string: "b" }, [["a", "b", false]], false],
  ["write_file", { path: "a", content: { text: "b" } }, null, false],
  ["apply_patch", { patch: "*** Begin Patch" }, null, true],
  ["apply_patch", {}, null, false],
  ["run_command", { command: ["rm"] }, null, false],
  ["run_command", { command: "ls" }, null, true],
  ["delete_file", { path: "a" }, null, true],
  ["delete_file", {}, null, false],
  ["move_file", { from: "a" }, null, false],
  ["git_commit", { message: "a", paths: ["b"] }, null, true],
  ["git_commit", { message: "a", paths: "b" }, null, false],
  ["mcp__team__post", { text: "hi" }, null, true],
  ["a_tool_of_tomorrow", { path: "a" }, null, false],
])("knows what %s %j would change, and whether it can be shown", (name, args, changes, shown) => {
  expect(proposedChanges({ name, args })?.map((c) => [c.before, c.after, c.everywhere]) ?? null).toEqual(changes);
  expect(canShow({ name, args })).toBe(shown);
});

it.each<[string, Record<string, unknown>, ReturnType<typeof alsoDoes>]>([
  ["write_file", { path: "a", content: "" }, { say: "emptyFile", paths: "" }],
  ["write_file", { path: "a", content: "b" }, { say: "wholeFile", paths: "" }],
  ["git_commit", { message: "a" }, { say: "commitAll", paths: "" }],
  ["git_commit", { message: "a", paths: [] }, { say: "commitAll", paths: "" }],
  ["git_commit", { message: "a", paths: ["b.ts", "c\u202e"] }, { say: "commitPaths", paths: "b.ts, c<U+202E>" }],
  ["git_branch", { name: "a", create: true }, { say: "newBranch", paths: "" }],
  ["git_branch", { name: "a", create: "true" }, { say: "newBranch", paths: "" }],
  ["git_branch", { name: "a" }, null],
  ["edit_file", { path: "a", old_string: "a", new_string: "" }, null],
])("says what %s %j does besides", (name, args, also) => expect(alsoDoes({ name, args })).toEqual(also));

// The same cases as in app/crates/ngtr-text/src/visible.rs.
it.each([
  ["a\r\nb", "a<U+000D>\nb"],
  ["a\u3164\uffa0\u115fb", "a<U+3164><U+FFA0><U+115F>b"],
  ["a\u2800\u034f\u180e\ufffa", "a<U+2800><U+034F><U+180E><U+FFFA>"],
  ["a\ufe0fb\u{e0100}", "a<U+FE0F>b<U+E0100>"],
  ["❤\ufe0f\ufe0f", "❤\ufe0f<U+FE0F>"],
  ["ab\u200dc 日\u200c", "ab<U+200D>c 日<U+200C>"],
  ["x\u00a0=\u2003" + "1\u202f\u3000a\u180b", "x<U+00A0>=<U+2003>1<U+202F><U+3000>a<U+180B>"],
  ["日本\u3000語 ᠠ\u180b", "日本\u3000語 ᠠ\u180b"],
  ...["می\u200cخواهم 1\ufe0f\u20e3 ❤\ufe0f\u200d🔥 👩🏽\u200d💻 ©\ufe0f"].map((t) => [t, t]),
])("writes out what can't be seen, and leaves scripts and emoji: %j", (text, shown) => expect(visible(text)).toBe(shown));

it.each([
  ["a\r\nb", "a\r\nc", false],
  ["a\nb", "a\nc", false],
  ["", "a\r\nb\r\n", false],
  ["a\r\nb\r\n", "a\nb\n", true],
  ["a\r\nb\nc", "", true],
  ["a\r", "a", true],
])("says when a change is one of line endings: %j to %j", (before, after, mixed) => {
  expect(mixedReturns(before, after)).toBe(mixed);
  expect([visibleLine("a\r"), visibleLine("a\r", true)]).toEqual(["a", "a<U+000D>"]);
});

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("takes a yes only once a question was there for a moment, and a no at once", () => {
  const g = yesGuard();
  g.shown("one");
  expect([g.takes("deny"), g.takes("once"), g.takes("always")]).toEqual([true, false, false]);
  vi.advanceTimersByTime(YES_AFTER_MS);
  // Drawn again: still the same question.
  g.shown("one");
  expect(g.takes("once")).toBe(true);
  g.shown("two");
  expect(g.takes("once")).toBe(false);
  // A key held down never gets through.
  for (let k = 0; k < 40; k++) {
    vi.advanceTimersByTime(30);
    expect(g.takes("once")).toBe(false);
  }
});
