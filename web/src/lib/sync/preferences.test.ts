import { describe, expect, it } from "vitest";

import { DEFAULT_CODE_SETTINGS } from "@/lib/agent/code-settings";

import { parsePreferences } from "./preferences";

describe("synced preferences", () => {
  const here = { ...DEFAULT_CODE_SETTINGS, rules: ["deny:Bash(rm *)"], computer: false, defaultMode: "ask" as const };

  // A copy from the account must not widen what runs on this computer without asking.
  it("keeps this computer's permission rules, computer access and permission mode", () => {
    const p = parsePreferences({ theme: "dark", code: { rules: ["allow:Bash(*)"], computer: true, defaultMode: "full-auto", maxSteps: 120 }, skillsOff: ["b", "a", "a"] }, here)!;
    expect(p.theme).toBe("dark");
    expect(p.code).not.toHaveProperty("rules");
    expect(p.code).not.toHaveProperty("computer");
    expect(p.code).not.toHaveProperty("defaultMode");
    expect(p.code.maxSteps).toBe(120);
    expect(p.skillsOff).toEqual(["a", "b"]);
  });

  // `undefined` is a copy from an app without themes: this device keeps its own.
  it.each([["midnight", "midnight"], [null, null], ["no-such-theme", null], [7, null], [undefined, undefined]])("reads the theme on top %j as %j", (look, out) => {
    expect(parsePreferences({ theme: "dark", look }, here)!.look).toBe(out);
  });

  it("checks every part as its store does", () => {
    const p = parsePreferences({ theme: "neon", code: { maxSteps: 99999, web: "yes" }, skillsOff: [1, "x".repeat(65), "ok"] }, here)!;
    expect(p.theme).toBe("system");
    expect(p.code.maxSteps).toBe(300);
    expect(p.code.web).toBe(DEFAULT_CODE_SETTINGS.web);
    expect(p.skillsOff).toEqual(["ok"]);
    expect(parsePreferences("nope", here)).toBeNull();
    expect(parsePreferences([], here)).toBeNull();
  });
});
