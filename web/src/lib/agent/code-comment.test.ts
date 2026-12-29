import { describe, expect, it } from "vitest";

import { codeCommentBlock, codeReference, lineLabel } from "./code-comment";
import { newLineNumbers } from "./diff";

describe("commenting on selected code", () => {
  it("names the lines selected, in either direction, and none when only removed lines were", () => {
    expect(lineLabel([14, 12])).toBe("lines 12–14");
    expect(lineLabel([7, 7])).toBe("line 7");
    expect(lineLabel([0, Number.NaN])).toBe("");
  });

  it("puts the file, lines and code in the message box, with room for the comment", () => {
    expect(codeCommentBlock({ path: "src/app.ts", lines: [3, 4] }, "\n  if (x) {\n    y();\n")).toBe("`src/app.ts` lines 3–4:\n```\n  if (x) {\n    y();\n```\n\n");
    expect(codeCommentBlock({ path: "a.ts", lines: [] }, "  \n")).toBe("");
  });

  it("uses a fence longer than any backticks in the code, and cuts long selections", () => {
    expect(codeReference({ path: "README.md", lines: [1] }, "```sh\nls\n```")).toBe("`README.md` line 1:\n````\n```sh\nls\n```\n````");
    const long = codeReference({ path: "big.txt", lines: [1, 900] }, "x".repeat(5000));
    expect(long.length).toBeLessThan(1600);
    expect(long).toContain("…\n```");
  });

  it("numbers a git diff's lines as they are in the new file", () => {
    const diff = ["diff --git a/a.ts b/a.ts", "--- a/a.ts", "+++ b/a.ts", "@@ -10,3 +12,4 @@ fn", " same", "-gone", "+new", "+newer", " end"].join("\n");
    const numbers = [undefined, undefined, undefined, undefined, 12, undefined, 13, 14, 15];
    expect(newLineNumbers(diff)).toEqual(numbers);
    expect(newLineNumbers(`${diff}\n\\ No newline at end of file\n`)).toEqual([...numbers, undefined, undefined]);
  });
});
