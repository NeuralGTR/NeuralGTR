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
  it("keeps valid values and clamps step limits", () => {
    const s = parseCodeSettings(JSON.stringify({ defaultMode: "plan", web: false, hooks: false, maxSteps: 1000, subagentSteps: 1, instructions: "Use tabs." }));
    expect(s).toMatchObject({ defaultMode: "plan", web: false, hooks: false, maxSteps: 300, subagentSteps: 5, instructions: "Use tabs." });
  });
});
