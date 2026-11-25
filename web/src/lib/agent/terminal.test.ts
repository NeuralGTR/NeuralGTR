import { describe, expect, it } from "vitest";

import { shortCwd } from "@/components/code/terminal-panel";

import { cleanTerminalText, pushHistory, trimOutput } from "./terminal";

describe("terminal helpers", () => {
  it("drops colour escapes and keeps the last redraw of a line", () => {
    expect(cleanTerminalText("\x1b[32mok\x1b[0m\n10%\r50%\r100%\ndone")).toBe("ok\n100%\ndone");
    expect(cleanTerminalText("a\r\nb")).toBe("a\nb");
  });

  it("trims old output at a line start", () => {
    expect(trimOutput("first line\nsecond\nthird", 12)).toBe("third");
    expect(trimOutput("short", 12)).toBe("short");
  });

  it("keeps a history without repeats in a row", () => {
    expect(pushHistory(["ls"], "ls")).toEqual(["ls"]);
    expect(pushHistory(["ls"], "  ")).toEqual(["ls"]);
    expect(pushHistory(["ls"], "npm test")).toEqual(["ls", "npm test"]);
  });

  it("shows the folder from the project's name on", () => {
    expect(shortCwd("/private/var/x/app", "/var/x/app")).toBe("app");
    expect(shortCwd("/private/var/x/app/src/lib", "/var/x/app")).toBe("app/src/lib");
    expect(shortCwd("/etc", "/var/x/app")).toBe("/etc");
  });
});
