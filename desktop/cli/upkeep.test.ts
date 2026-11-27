import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it, vi } from "vitest";

import { installKind, newer, registerRunning, runningList, sendControl } from "./upkeep";

describe("upgrade", () => {
  it.each([
    ["0.2.0", "0.1.9", true],
    ["v1.0.0", "0.9.9", true],
    ["0.1.0", "0.1.0", false],
    ["0.1.0-beta", "0.1.0", false],
    ["0.1.10", "0.1.9", true],
    ["0.1.0", "0.2.0", false],
  ])("%s newer than %s: %s", (a, b, want) => expect(newer(a, b)).toBe(want));

  it.each([
    ["/usr/local/lib/node_modules/@neuralgtr/ngtr/ngtr.cjs", "npm"],
    ["/Applications/NeuralGTR.app/Contents/Resources/cli/ngtr.cjs", "app"],
    ["/opt/NeuralGTR/resources/cli/ngtr.cjs", "app"],
    ["/Users/me/dev/neuralgtr/desktop/build/cli/ngtr.cjs", "source"],
  ])("%s is %s", (p, want) => expect(installKind(p)).toBe(want));
});

describe("control of a running ngtr", () => {
  it("registers, takes reload through its control file, and goes away on stop", () => {
    vi.useFakeTimers();
    try {
      const dir = path.join(mkdtempSync(path.join(os.tmpdir(), "ngtr-run-")), "run");
      const reload = vi.fn();
      const stop = registerRunning(dir, { project: "local:/a", root: "/a" }, { reload });
      expect(runningList(dir).map((r) => r.pid)).toEqual([process.pid]);
      expect(sendControl(dir, "reload", 999_999_999)).toEqual([]);
      expect(sendControl(dir, "reload").map((r) => r.pid)).toEqual([process.pid]);
      expect(readFileSync(path.join(dir, `${process.pid}.cmd`), "utf8")).toMatch(/^reload\n/);
      stop();
      expect(runningList(dir)).toEqual([]);
      expect(existsSync(path.join(dir, `${process.pid}.cmd`))).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
