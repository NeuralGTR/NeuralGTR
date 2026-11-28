import { describe, expect, it } from "vitest";

import { mention, projectPath, selectedLines } from "./mention.js";

describe("the mention the extension types into ngtr", () => {
  it.each([
    ["no selection", null, null],
    ["a cursor only", { startLine: 4, startChar: 2, endLine: 4, endChar: 2 }, null],
    ["part of one line", { startLine: 11, startChar: 0, endLine: 11, endChar: 9 }, { start: 12, end: 12 }],
    ["several lines", { startLine: 36, startChar: 3, endLine: 41, endChar: 7 }, { start: 37, end: 42 }],
    ["whole lines ending at the next line's start", { startLine: 36, startChar: 0, endLine: 42, endChar: 0 }, { start: 37, end: 42 }],
  ])("reads %s", (_, sel, want) => expect(selectedLines(sel)).toEqual(want));

  it.each([
    ["/home/me/app", "/home/me/app/src/a.ts", "/", "src/a.ts"],
    ["/home/me/app/", "/home/me/app/a.ts", "/", "a.ts"],
    ["/home/me/app", "/home/me/application/a.ts", "/", null],
    ["/home/me/app", "/home/me/app", "/", null],
    ["/home/me/app", "/etc/hosts", "/", null],
    ["C:\\Users\\me\\App", "c:\\users\\me\\app\\src\\a.ts", "\\", "src/a.ts"],
  ] as const)("finds %s → %s as a project path", (root, file, sep, want) => expect(projectPath(root, file, sep)).toBe(want));

  it("writes the mention the way ngtr reads it", () => {
    expect(mention("src/a.ts", null)).toBe("@src/a.ts");
    expect(mention("src/a.ts", { start: 12, end: 12 })).toBe("@src/a.ts#L12");
    expect(mention("src/a.ts", { start: 37, end: 42 })).toBe("@src/a.ts#L37-42");
    expect(mention("my docs/read me.md", { start: 1, end: 3 })).toBe("@my\\ docs/read\\ me.md#L1-3");
  });
});
