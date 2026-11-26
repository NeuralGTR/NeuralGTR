import { describe, expect, it } from "vitest";

import { quickjs } from "./node/script-engine";
import { HOOK_LIMITS, readHookResult, runPluginHook, type HookPoint } from "./plugins";

describe("plugin hook answers", () => {
  it.each<[HookPoint, unknown, unknown]>([
    ["systemPrompt", "  Use tabs.  ", { ok: true, value: "Use tabs." }],
    ["systemPrompt", { text: "Use tabs." }, { ok: true, value: "Use tabs." }],
    ["systemPrompt", 7, { ok: false, error: "systemPrompt must return text or { text } or nothing." }],
    ["beforeTool", undefined, { ok: true, value: null }],
    ["beforeTool", { block: "no", note: "" }, { ok: true, value: { block: "no" } }],
    ["beforeTool", { args: { path: "/etc/passwd" } }, { ok: false, error: "beforeTool must return { block?: string, note?: string } or nothing." }],
    ["beforeTool", { block: 1 }, { ok: false, error: "beforeTool must return { block?: string, note?: string } or nothing." }],
    ["afterTool", { note: "x".repeat(HOOK_LIMITS.textChars + 10) }, { ok: true, value: { note: `${"x".repeat(HOOK_LIMITS.textChars)}…` } }],
    ["afterTool", { output: "replaced" }, { ok: false, error: "afterTool must return { note?: string } or nothing." }],
    ["turnEnd", { feedback: "run the tests" }, { ok: true, value: { feedback: "run the tests" } }],
    ["turnEnd", [], { ok: false, error: "turnEnd must return { feedback?: string } or nothing." }],
    ["sessionStart", { context: " Read docs/ first. " }, { ok: true, value: { context: "Read docs/ first." } }],
    ["sessionStart", "text", { ok: false, error: "sessionStart must return { context?: string } or nothing." }],
    ["permission", { deny: "not on main", note: "" }, { ok: true, value: { deny: "not on main" } }],
    ["permission", { allow: true }, { ok: false, error: "permission must return { deny?: string, note?: string } or nothing." }],
    ["modelRequest", { temperature: 0.1, max_tokens: 2000 }, { ok: true, value: { temperature: 0.1, max_tokens: 2000 } }],
    ["modelRequest", { temperature: 5 }, { ok: false, error: "modelRequest must return { temperature?: 0-2, top_p?: 0-1, max_tokens?: a whole number up to 32768 } or nothing." }],
    ["modelRequest", { model: "other" }, { ok: false, error: "modelRequest must return { temperature?: 0-2, top_p?: 0-1, max_tokens?: a whole number up to 32768 } or nothing." }],
    ["modelRequest", {}, { ok: true, value: null }],
  ])("%s answering %j", (point, answer, read) => expect(readHookResult(point, answer)).toEqual(read));
});

describe("running a hook", () => {
  const signal = new AbortController().signal;
  it("passes the event in as JSON and gets the answer back, async or not", async () => {
    expect(await runPluginHook(quickjs, "function afterTool(e) { return { note: e.tool + ':' + e.args.n }; }", "afterTool", { tool: "t", args: { n: 2 } }, signal)).toEqual({ note: "t:2" });
    expect(await runPluginHook(quickjs, "async function turnEnd(e) { await null; return { feedback: e.reply }; }", "turnEnd", { reply: "r" }, signal)).toEqual({ feedback: "r" });
    expect(await runPluginHook(quickjs, "function other() {}", "turnEnd", { reply: "r" }, signal)).toBeUndefined();
  });

  it.each([
    ["an endless loop", "function turnEnd() { for (;;) {} }", new RegExp(`more than ${HOOK_LIMITS.cpuMs} ms`)],
    ["a promise that never settles", "function turnEnd() { return new Promise(() => {}); }", /didn't answer in time/],
    ["a throw", "function turnEnd() { throw new Error('nope'); }", /nope/],
    ["a syntax error", "function turnEnd( {", /expect|Syntax|unexpected/i],
    ["reaching for what isn't there", "function turnEnd() { return require('fs').readFileSync('/etc/passwd'); }", /require/],
  ])("fails on %s", async (_, source, why) => {
    await expect(runPluginHook(quickjs, source, "turnEnd", { reply: "" }, signal)).rejects.toThrow(why);
  });
});
