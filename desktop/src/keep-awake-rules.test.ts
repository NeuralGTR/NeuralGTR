import { describe, expect, it } from "vitest";

import { awakeModeFrom, blockerFor } from "./keep-awake-rules";

describe("keep awake", () => {
  it.each([
    ["off", true, null],
    ["working", false, null],
    ["working", true, "prevent-app-suspension"],
    ["display", true, "prevent-display-sleep"],
    ["display", false, null],
  ] as const)("%s while working=%s holds %s", (mode, working, want) => expect(blockerFor(mode, working)).toBe(want));

  it.each([
    [{ mode: "display" }, "display"],
    [{ mode: "off" }, "off"],
    [{ mode: "always" }, "working"],
    [null, "working"],
    ["display", "working"],
  ] as const)("reads %j as %s", (json, want) => expect(awakeModeFrom(json)).toBe(want));
});
