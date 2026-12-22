import { describe, expect, it } from "vitest";

import { DEFAULT_CODE_SETTINGS, parseCodeSettings } from "./code-settings";

describe("Code settings", () => {
  it("falls back to the defaults for anything missing or wrong", () => {
    expect(parseCodeSettings(null)).toEqual(DEFAULT_CODE_SETTINGS);
    expect(DEFAULT_CODE_SETTINGS.hooks).toBe(true);
    expect(DEFAULT_CODE_SETTINGS.mcp).toBe(true);
    expect(parseCodeSettings("not json")).toEqual(DEFAULT_CODE_SETTINGS);
    expect(parseCodeSettings('{"defaultMode":"yolo","web":"no","maxSteps":"abc"}')).toEqual(DEFAULT_CODE_SETTINGS);
  });
  it("turns Code mode on once for settings saved while it was off by default, then keeps the user's choice", () => {
    expect(parseCodeSettings(JSON.stringify({ codeMode: false, web: false }))).toMatchObject({ codeMode: true, web: false });
    expect(parseCodeSettings(JSON.stringify({ codeMode: false, defaults: DEFAULT_CODE_SETTINGS.defaults })).codeMode).toBe(false);
  });
  it("keeps the subagent tree's limits within their range", () => {
    expect(parseCodeSettings(JSON.stringify({ subagentTree: { depth: 99, total: 0, tokens: -5 } })).subagentTree).toEqual({ depth: 4, total: 1, tokens: 0 });
    expect(parseCodeSettings(JSON.stringify({ subagentTree: { depth: "3", tokens: 5000 } })).subagentTree).toEqual({ ...DEFAULT_CODE_SETTINGS.subagentTree, tokens: 5000 });
  });
  it("keeps valid values and clamps step limits", () => {
    const s = parseCodeSettings(JSON.stringify({ defaultMode: "plan", web: false, hooks: false, maxSteps: 1000, subagentSteps: 1, instructions: "Use tabs." }));
    expect(s).toMatchObject({ defaultMode: "plan", web: false, hooks: false, maxSteps: 300, subagentSteps: 5, instructions: "Use tabs." });
  });
});
