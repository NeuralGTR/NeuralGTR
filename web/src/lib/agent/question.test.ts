import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { YES_AFTER_MS, waitingCall, wouldRun, yesGuard, type ToolItem } from "./question";
import { visibleLine } from "./visible";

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
  ["run_command", { command: "a \u009b8m b\u202e\r\n\tc\r d" }, "a <U+009B>8m b<U+202E>\n\tc<U+000D> d"],
  ["mcp__team__post", { text: "\u200b" }, '{\n  "text": "<U+200B>"\n}'],
  ["delete_file", { path: "a.ts" }, null],
])("says what %s would run", (name, args, text) => expect(wouldRun({ name, args })).toBe(text));

it.each([
  ["a windows line\r", "a windows line"],
  ["shown\rhidden", "shown<U+000D>hidden"],
  ["if (admin\u202e\u2066) {", "if (admin<U+202E><U+2066>) {"],
  ["\ufeffconst a\u200b = 1;\t// é 日本 👩‍💻", "<U+FEFF>const a<U+200B> = 1;\t// é 日本 👩‍💻"],
])("writes out what a diff's line hides: %j", (line, text) => expect(visibleLine(line)).toBe(text));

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
