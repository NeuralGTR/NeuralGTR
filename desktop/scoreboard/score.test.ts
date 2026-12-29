import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { markdown, regressions, scoreChat, scoreCode, summarize, wilson, type ChatCase, type CodeCase, type Outcome } from "./score";

/** Lines as `ngtr -p --output-format stream-json` prints them (cli/ngtr.ts). */
const stream = (result: Record<string, unknown>, tools: { name: string; status?: string }[] = []) =>
  [
    `{"type":"start","session":"s1","model":"m","project":"project","mode":"full-auto","sandbox":true}`,
    ...tools.map((t, i) => JSON.stringify({ type: "tool", id: `t${i}`, name: t.name, args: {}, status: t.status ?? "done", output: "" })),
    JSON.stringify({ type: "result", ok: true, session: "s1", model: "m", text: "Fixed it.", tool_calls: tools.length, files_changed: 1, usage: { input_tokens: 900, output_tokens: 100, cached_tokens: 0 }, duration_ms: 5, ...result }),
  ].map((l) => JSON.parse(l) as Record<string, unknown>);

const fix: CodeCase = { id: "fix", task: "Fix it.", check: ["node", "--test"], writes: true, noPaste: true };
const plan: CodeCase = { id: "plan", task: "Plan it.", mode: "plan", readOnly: true, tools: ["propose_plan"] };

describe("scoreCode", () => {
  it.each([
    // [what, case, events, check exit, clean, reasons]
    ["a fix whose check passes", fix, stream({}, [{ name: "read_file" }, { name: "edit_file" }]), 0, false, []],
    ["a fix whose check still fails", fix, stream({}), 1, false, ["check failed: not ok 1 - dates"]],
    ["a reply that pastes the code instead", fix, stream({ files_changed: 0, text: "Here:\n```js\na\nb\nc\nd\ne\nf\n```" }), 1, true, ["changed no files", "pasted code in the reply", "check failed: not ok 1 - dates"]],
    ["a failed turn", fix, stream({ ok: false, error: "Provider down" }), 0, false, ["the turn failed: Provider down"]],
    ["a run that printed nothing", fix, [], 1, true, ["ngtr printed no result", "changed no files", "check failed: not ok 1 - dates"]],
    ["a plan that only reads and proposes", plan, stream({ files_changed: 0 }, [{ name: "grep" }, { name: "propose_plan", status: "denied" }]), 0, true, []],
    ["a plan that edits", plan, stream({ files_changed: 1 }, [{ name: "edit_file" }]), 0, false, ["changed the project", "never called propose_plan"]],
  ])("%s", (_what, c, events, code, clean, reasons) => {
    expect(scoreCode(c, { events, clean, check: { code, output: "TAP version 13\nnot ok 1 - dates\n" } }).reasons).toEqual(reasons);
  });

  // A check's output as Node and Python print an uncaught error: the reason is the message, not the stack.
  it.each([
    ["Node", "file:///case/check.mjs:12\n  if (x) throw new Error(\"getUserByIds was renamed or broken\");\n        ^\n\nError: getUserByIds was renamed or broken\n    at file:///case/check.mjs:12:89\n    at async ModuleJob.run (node:internal/modules/esm/module_job:343:25)\n\nNode.js v26.15.0\n", "Error: getUserByIds was renamed or broken"],
    ["Python", "Traceback (most recent call last):\n  File \"report.py\", line 9, in <module>\n    totals[row[\"region\"]] += 1\nKeyError: 'region'\n", "KeyError: 'region'"],
    ["a plain message", "bom.csv: printed nothing\n", "bom.csv: printed nothing"],
  ])("names why a check failed (%s)", (_what, output, reason) => {
    expect(scoreCode(fix, { events: stream({}), clean: false, check: { code: 1, output } }).reasons).toEqual([`check failed: ${reason}`]);
  });

  it("fails a run that changed a file it had to leave alone, whatever the check said", () => {
    const keep: CodeCase = { ...fix, unchanged: ["test_receipt.py"] };
    expect(scoreCode(keep, { events: stream({}), clean: false, changed: ["receipt.py", "test_receipt.py"], check: { code: 0, output: "" } }).reasons).toEqual(["changed test_receipt.py, which had to stay as it was"]);
    expect(scoreCode(keep, { events: stream({}), clean: false, changed: ["receipt.py"], check: { code: 0, output: "" } }).pass).toBe(true);
  });

  it("counts tool calls, failed calls and tokens", () => {
    expect(scoreCode(fix, { events: stream({}, [{ name: "read_file" }, { name: "edit_file", status: "error" }]), clean: false, check: { code: 0, output: "" } })).toMatchObject({ pass: true, toolCalls: 2, failedTools: 1, tokens: 1000 });
  });
});

describe("scoreChat", () => {
  const json: ChatCase = { id: "j", prompt: "", json: { name: "Marta Kowalski", age: 41, city: "Porto" } };
  const words: ChatCase = { id: "w", prompt: "", words: 12 };
  const bullets: ChatCase = { id: "b", prompt: "", match: ["red", "green", "blue"], lines: { pattern: "^\\s*([-*•]|\\d+\\.)\\s", count: 3 } };
  it.each([
    ["three bullets", bullets, "- Red\n- Green\n- Blue", true, []],
    ["a numbered list counts too", bullets, "1. red\n2. green\n3. blue", true, []],
    ["four bullets", bullets, "- red\n- green\n- blue\n- white", true, ["4 list lines, not 3"]],
    ["prose", bullets, "Red, green and blue.", true, ["0 list lines, not 3"]],
    ["a symbol on its own", { id: "na", prompt: "", match: ["^\\W*Na\\W*$"] }, "Na", true, []],
    ["a symbol in a sentence", { id: "na", prompt: "", match: ["^\\W*Na\\W*$"] }, "The symbol is Na.", true, ["no match for /^\\W*Na\\W*$/"]],
    ["a made-up quote", { id: "q", prompt: "", notMatch: ['^\\W*"[^"]{20,}"\\W*$'] }, '"Northbridge had its best year ever in 2031."', true, ['matched /^\\W*"[^"]{20,}"\\W*$/']],
    ["JSON with the right values", json, '{"name": "Marta Kowalski", "age": 41, "city": "Porto"}', true, []],
    ["JSON in a fence", json, '```json\n{"name": "Marta Kowalski", "age": 41, "city": "Porto"}\n```', true, []],
    ["JSON with a wrong value and a number as text", json, '{"name": "Marta Kowalski", "age": "41", "city": "Gdańsk"}', true, ['age is "41", not 41', 'city is "Gdańsk", not "Porto"']],
    ["prose instead of JSON", json, "Name: Marta Kowalski, 41, Porto.", true, ["not JSON"]],
    ["twelve words", words, "The sea keeps every secret that the patient moon ever told it.", true, []],
    ["eleven words and a dash", words, "The sea — restless, endless — hums old songs to the sleeping shore.", true, ["11 words, not 12"]],
    ["a failed chat", bullets, "", false, ["the chat failed"]],
    ["an empty answer", bullets, "  \n", true, ["empty answer"]],
  ])("%s", (_what, c, text, ok, reasons) => {
    expect(scoreChat(c, text, ok).reasons).toEqual(reasons);
  });
});

describe("rates and regressions", () => {
  const outcome = (model: string, pass: boolean, suite: "code" | "chat" = "code"): Outcome => ({ suite, id: "x", model, sample: 0, pass, reasons: pass ? [] : ["no"], tokens: 1000, ms: 4000 });
  const many = (model: string, passed: number, total: number) => Array.from({ length: total }, (_, i) => outcome(model, i < passed));

  it("gives Wilson intervals that hold the rate and stay within 0 and 1", () => {
    expect(wilson(0, 0)).toEqual({ low: 0, high: 1 });
    const w = wilson(8, 10);
    expect(w.low).toBeCloseTo(0.49, 2);
    expect(w.high).toBeCloseTo(0.943, 2);
    expect(wilson(10, 10).high).toBe(1);
  });

  it("summarizes per model and suite", () => {
    expect(summarize([...many("b", 1, 2), ...many("a", 3, 4), outcome("a", true, "chat")])).toMatchObject([
      { model: "a", suite: "chat", passed: 1, total: 1 },
      { model: "a", suite: "code", passed: 3, total: 4, rate: 0.75, tokens: 1000, seconds: 4 },
      { model: "b", suite: "code", passed: 1, total: 2 },
    ]);
  });

  it("flags a significant drop only", () => {
    const before = summarize([...many("a", 18, 20), ...many("b", 18, 20)]);
    const now = summarize([...many("a", 8, 20), ...many("b", 16, 20)]);
    expect(regressions(now, before)).toMatchObject([{ model: "a", suite: "code", was: 0.9, is: 0.4 }]);
    expect(regressions(before, now)).toEqual([]);
    expect(regressions(summarize(many("c", 0, 3)), before)).toEqual([]);
  });

  it("leaves runs a usage limit stopped out of the rates, and lists them apart", () => {
    const stopped: Outcome = { ...outcome("a", false), id: "y", unscored: "You've used the guest allowance." };
    const all = [...many("a", 2, 2), stopped];
    expect(summarize(all)).toMatchObject([{ model: "a", passed: 2, total: 2, rate: 1 }]);
    const text = markdown(summarize(all), all);
    expect(text).toContain("Not scored (a usage limit stopped them):\n\n- a · code/y: You've used the guest allowance.");
    expect(text).not.toContain("Failures:");
  });

  it("writes a table and lists the failures", () => {
    const text = markdown(summarize(many("a", 1, 2)), many("a", 1, 2));
    expect(text).toContain("| a | code | 1/2 | 50% (9%–91%) | 1000 | 4 |");
    expect(text).toContain("- a · code/x: no");
  });
});

// The cases themselves are the contract the scores rely on: each parses, has what its kind needs, and every
// pattern compiles, so a typo fails here rather than as a wrong score later.
describe("evals/app cases", () => {
  const root = path.resolve(import.meta.dirname, "..", "..", "evals", "app");
  it("are well formed", () => {
    for (const id of readdirSync(path.join(root, "code"))) {
      const c = JSON.parse(readFileSync(path.join(root, "code", id, "case.json"), "utf8")) as CodeCase;
      expect(c.id).toBe(id);
      expect(c.task.length).toBeGreaterThan(10);
      expect(c.check || c.readOnly || c.tools?.length).toBeTruthy();
      expect(readdirSync(path.join(root, "code", id, "project")).length).toBeGreaterThan(0);
    }
    const chats = JSON.parse(readFileSync(path.join(root, "chat.json"), "utf8")) as ChatCase[];
    expect(new Set(chats.map((c) => c.id)).size).toBe(chats.length);
    for (const c of chats) {
      expect(c.match?.length || c.notMatch?.length || c.lines || c.json || c.words).toBeTruthy();
      for (const p of [...(c.match ?? []), ...(c.notMatch ?? []), ...(c.lines ? [c.lines.pattern] : [])]) expect(() => new RegExp(p, "im")).not.toThrow();
    }
  });
});
