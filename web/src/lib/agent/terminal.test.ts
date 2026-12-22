import { describe, expect, it } from "vitest";

import { cleanTerminalText, pushHistory, shortCwd, terminalKeyBytes, terminalSize, trimOutput } from "./terminal";

describe("terminal helpers", () => {
  it("drops colour escapes and keeps the last redraw of a line", () => {
    expect(cleanTerminalText("\x1b[32mok\x1b[0m\n10%\r50%\r100%\ndone")).toBe("ok\n100%\ndone");
    expect(cleanTerminalText("a\r\nb")).toBe("a\nb");
  });

  it("keeps the start of a command longer than the panel", () => {
    // What bash prints at the edge: a space, which goes to the next row, and back to its start.
    expect(cleanTerminalText("$ echo hel \rlo\nhello", 10)).toBe("$ echo hello\nhello");
    expect(cleanTerminalText("$ 日本日本 \r日", 10)).toBe("$ 日本日本日");
    expect(cleanTerminalText("10% \r50% \r", 10)).toBe("");
    expect(cleanTerminalText("$ echo hel \rlo")).toBe("lo");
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

describe("keys for a full-screen program", () => {
  const k = (key: string, mods: Partial<{ ctrlKey: boolean; altKey: boolean; metaKey: boolean; shiftKey: boolean }> = {}) =>
    terminalKeyBytes({ key, ctrlKey: false, altKey: false, metaKey: false, ...mods });
  it.each([
    ["a", {}, "a"],
    ["Q", { shiftKey: true }, "Q"],
    ["Enter", {}, "\r"],
    ["Backspace", {}, "\x7f"],
    ["ArrowUp", {}, "\x1b[A"],
    ["ArrowLeft", { altKey: true }, "\x1b\x1b[D"],
    ["c", { ctrlKey: true }, "\x03"],
    ["[", { ctrlKey: true }, "\x1b"],
    [" ", { ctrlKey: true }, "\x00"],
    ["x", { altKey: true }, "\x1bx"],
    ["Tab", { shiftKey: true }, "\x1b[Z"],
    ["F1", {}, "\x1bOP"],
    ["F12", {}, "\x1b[24~"],
    ["é", {}, "é"],
    ["c", { metaKey: true }, null],
    ["Shift", { shiftKey: true }, null],
    ["1", { ctrlKey: true }, null],
  ] as const)("%s %o -> %j", (key, mods, want) => expect(k(key, mods)).toBe(want));

  it("fits the panel in characters, within the service's limits", () => {
    expect(terminalSize(800, 390, 7.5, 19.5)).toEqual({ cols: 106, rows: 20 });
    expect(terminalSize(10, 10, 7.5, 19.5)).toEqual({ cols: 20, rows: 5 });
  });
});
