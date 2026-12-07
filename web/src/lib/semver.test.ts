import { describe, expect, it } from "vitest";

import { newer } from "./semver";

/** Which version is newer, for `ngtr upgrade` and the desktop app's update notice: major.minor.patch, numbers compared as numbers. */
describe("newer", () => {
  it.each([
    ["0.2.0", "0.1.9", true],
    ["v1.0.0", "0.9.9", true],
    ["0.1.0", "0.1.0", false],
    ["0.1.0-beta", "0.1.0", false],
    ["0.1.10", "0.1.9", true],
    ["0.1.0", "0.2.0", false],
  ])("%s newer than %s: %s", (a, b, want) => expect(newer(a, b)).toBe(want));
});
