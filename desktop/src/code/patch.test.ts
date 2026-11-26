import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { beforeEach, describe, expect, it } from "vitest";

import { runTool } from "./run-tool";
import { applyPatch, type Project } from "./tools";

let p: Project & { id: string };
const file = (rel: string) => path.join(p.root, rel);
const read = (rel: string) => readFileSync(file(rel), "utf8");

beforeEach(() => {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ngtr-patch-")));
  mkdirSync(path.join(root, "src"));
  writeFileSync(path.join(root, "src/a.ts"), "export function start() {\n  const a = 1;\n  const b = 2;\n  return a + b;\n}\n");
  writeFileSync(path.join(root, "src/b.ts"), "one\ntwo\nthree\n");
  p = { id: "t", root, network: false };
});

const A_FIXED = "export function start() {\n  const a = 1;\n  const b = 3;\n  return a + b;\n}\n";

describe("apply_patch applies what models send", () => {
  // [what it is, patch, file, its text afterwards]
  const cases: [string, string, string, string][] = [
    ["a hunk with context", "*** Begin Patch\n*** Update File: src/a.ts\n@@\n   const a = 1;\n-  const b = 2;\n+  const b = 3;\n   return a + b;\n*** End Patch", "src/a.ts", A_FIXED],
    ["an @@ line naming the function", "*** Begin Patch\n*** Update File: src/a.ts\n@@ export function start() {\n-  const b = 2;\n+  const b = 3;\n*** End Patch", "src/a.ts", A_FIXED],
    ["a code fence and no Begin/End lines", "```\n*** Update File: src/a.ts\n-  const b = 2;\n+  const b = 3;\n```", "src/a.ts", A_FIXED],
    ["a heredoc around it", "apply_patch <<'EOF'\n*** Begin Patch\n*** Update File: src/a.ts\n-  const b = 2;\n+  const b = 3;\n*** End Patch\nEOF", "src/a.ts", A_FIXED],
    ["indentation that differs", "*** Begin Patch\n*** Update File: src/a.ts\n-const b = 2;\n+  const b = 3;\n*** End Patch", "src/a.ts", A_FIXED],
    ["a unified diff from git", "diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -2,3 +2,3 @@ export function start() {\n   const a = 1;\n-  const b = 2;\n+  const b = 3;\n   return a + b;", "src/a.ts", A_FIXED],
    ["the whole block indented more than the file", "*** Begin Patch\n*** Update File: src/a.ts\n@@\n-      const b = 2;\n-      return a + b;\n+      const b = 3;\n+      return a + b;\n*** End Patch", "src/a.ts", A_FIXED],
    ["line numbers copied from read_file", "*** Begin Patch\n*** Update File: src/b.ts\n@@\n     1\tone\n-    2\ttwo\n+TWO\n     3\tthree\n*** End Patch", "src/b.ts", "one\nTWO\nthree\n"],
    ["two hunks in order", "*** Begin Patch\n*** Update File: src/b.ts\n@@\n-one\n+ONE\n@@\n-three\n+THREE\n*** End Patch", "src/b.ts", "ONE\ntwo\nTHREE\n"],
    ["a line added at the end", "*** Begin Patch\n*** Update File: src/b.ts\n@@\n three\n+four\n*** End of File\n*** End Patch", "src/b.ts", "one\ntwo\nthree\nfour\n"],
    ["a new file", "*** Begin Patch\n*** Add File: src/c/new.ts\n+export const c = 1;\n+\n+export const d = 2;\n*** End Patch", "src/c/new.ts", "export const c = 1;\n\nexport const d = 2;\n"],
  ];
  it.each(cases)("%s", async (_name, patch, rel, after) => {
    const r = await applyPatch(p, { patch });
    expect(read(rel)).toBe(after);
    expect(r.edits?.map((e) => e.path)).toEqual([rel]);
    expect(r.edit).toEqual(r.edits?.[0]);
  });

  it("adds, changes, moves and deletes several files in one call, reporting each", async () => {
    const r = await applyPatch(p, {
      patch: "*** Begin Patch\n*** Add File: src/c.ts\n+c\n*** Update File: src/b.ts\n*** Move to: lib/b.ts\n@@\n-two\n+TWO\n*** Delete File: src/a.ts\n*** End Patch",
    });
    expect(read("src/c.ts")).toBe("c\n");
    expect(read("lib/b.ts")).toBe("one\nTWO\nthree\n");
    expect(existsSync(file("src/b.ts"))).toBe(false);
    expect(existsSync(file("src/a.ts"))).toBe(false);
    expect(r.edits?.map((e) => [e.path, e.after === ""])).toEqual([
      ["src/c.ts", false],
      ["lib/b.ts", false],
      ["src/a.ts", true],
    ]);
  });
});

describe("apply_patch changes nothing unless every part fits", () => {
  // [what is wrong, patch, the error]
  const refused: [string, string, RegExp][] = [
    ["a hunk that doesn't match", "*** Begin Patch\n*** Add File: src/c.ts\n+c\n*** Update File: src/b.ts\n-four\n+FOUR\n*** End Patch", /Hunk 1 of src\/b\.ts doesn't match.*No files were changed/],
    ["a path outside the project", "*** Begin Patch\n*** Update File: src/b.ts\n-one\n+ONE\n*** Add File: ../escape.txt\n+x\n*** End Patch", /outside/],
    ["an added file that exists", "*** Begin Patch\n*** Update File: src/b.ts\n-one\n+ONE\n*** Add File: src/a.ts\n+x\n*** End Patch", /already exists/],
    ["a deleted file that doesn't exist", "*** Begin Patch\n*** Update File: src/b.ts\n-one\n+ONE\n*** Delete File: nope.ts\n*** End Patch", /doesn't exist/],
    ["a move onto an existing file", "*** Begin Patch\n*** Update File: src/b.ts\n*** Move to: src/a.ts\n-one\n+ONE\n*** End Patch", /already exists/],
    ["the same file twice", "*** Begin Patch\n*** Update File: src/b.ts\n-one\n+ONE\n*** Update File: src/b.ts\n-two\n+TWO\n*** End Patch", /appears twice/],
    ["a changed line without a mark", "*** Begin Patch\n*** Update File: src/b.ts\n-one\nONE\n*** End Patch", /start with a space/],
    ["no file at all", "just some text", /No file in the patch/],
    ["an empty patch", "  ", /empty/],
  ];
  it.each(refused)("%s", async (_name, patch, error) => {
    const before = [read("src/a.ts"), read("src/b.ts")];
    await expect(applyPatch(p, { patch })).rejects.toThrow(error);
    expect([read("src/a.ts"), read("src/b.ts")]).toEqual(before);
    expect(existsSync(file("src/c.ts"))).toBe(false);
  });

  it("refuses a file reached through a symlink out of the project", async () => {
    const outside = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ngtr-out-")));
    writeFileSync(path.join(outside, "x.ts"), "x\n");
    symlinkSync(outside, file("link"));
    await expect(applyPatch(p, { patch: "*** Begin Patch\n*** Update File: link/x.ts\n-x\n+y\n*** End Patch" })).rejects.toThrow(/outside/);
    expect(readFileSync(path.join(outside, "x.ts"), "utf8")).toBe("x\n");
  });
});

describe("apply_patch through runTool", () => {
  it("is a project tool whose result carries every file's diff", async () => {
    const r = await runTool(p, [], "apply_patch", { patch: "*** Begin Patch\n*** Update File: src/b.ts\n-one\n+ONE\n*** Add File: src/c.ts\n+c\n*** End Patch" }, new AbortController().signal, true);
    expect(r.output).toMatch(/Edited src\/b\.ts; Created src\/c\.ts/);
    expect(r.edits?.map((e) => [e.path, e.after])).toEqual([
      ["src/b.ts", "ONE\ntwo\nthree\n"],
      ["src/c.ts", "c\n"],
    ]);
  });
});

describe("a patch sent to write_file", () => {
  // [path, content, refused]
  const cases: [string, string, boolean][] = [
    ["src/b.ts", "*** Begin Patch\n*** Update File: src/b.ts\n-one\n+ONE\n*** End Patch", true],
    ["src/new.ts", "\n*** Begin Patch\n*** Add File: src/new.ts\n+x\n*** End Patch", true],
    ["fix.patch", "*** Begin Patch\n*** Update File: src/b.ts\n-one\n+ONE\n*** End Patch", false],
    ["notes.md", "How to write one:\n*** Begin Patch\n*** Update File: x\n", false],
  ];
  it.each(cases)("%s", async (rel, content, refused) => {
    const before = existsSync(file(rel)) ? read(rel) : null;
    const call = runTool(p, [], "write_file", { path: rel, content }, new AbortController().signal, true);
    if (refused) {
      await expect(call).rejects.toThrow(/is a patch.*apply_patch/);
      expect(existsSync(file(rel)) ? read(rel) : null).toBe(before);
    } else {
      await call;
      expect(read(rel)).toBe(content);
    }
  });
});
