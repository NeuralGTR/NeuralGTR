import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { cleanPaste, mentionAttachments, pastedImagePath, shellAttachment } from "./attach";

describe("@path mentions", () => {
  it("attaches the files mentioned, only the lines asked for, and leaves @words that aren't files alone", async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "ngtr-attach-"));
    writeFileSync(path.join(root, "a.ts"), Array.from({ length: 10 }, (_, i) => `line ${i + 1}`).join("\n"));
    writeFileSync(path.join(root, "bin.dat"), Buffer.from([1, 0, 2, 0]));
    writeFileSync(path.join(root, "pic.png"), Buffer.from([137, 80, 78, 71]));
    const r = await mentionAttachments("@a.ts#3-4 and @pic.png ask @here @bin.dat @a.ts#20", root);
    expect(r.attachments.map((a) => [a.name, a.kind])).toEqual([
      ["a.ts#3-4", "text"],
      ["pic.png", "image"],
    ]);
    expect(r.attachments[0].text).toBe("(Lines 3-4 of 10.)\nline 3\nline 4");
    expect(r.attachments[1].dataUrl).toMatch(/^data:image\/png;base64,/);
    expect(r.errors).toEqual([expect.stringMatching(/bin\.dat looks binary/), expect.stringMatching(/has 10 lines; there is no line 20/)]);
  });
});

describe("pasted images", () => {
  it.each([
    ["/Users/me/Shot 1.png", "/Users/me/Shot 1.png"],
    ["'/Users/me/Shot 1.png' ", "/Users/me/Shot 1.png"],
    ["/Users/me/Shot\\ 1.PNG", "/Users/me/Shot 1.PNG"],
    ["file:///tmp/a%20b.jpg", "/tmp/a b.jpg"],
    ["/tmp/notes.txt", null],
    ["two\n/tmp/a.png", null],
  ])("%j", (pasted, want) => expect(pastedImagePath(pasted)).toBe(want));
});

describe("the composer", () => {
  it("a ! command's output becomes an attachment, with its exit code", () => {
    const a = shellAttachment("npm test", "1 failed\n", 1);
    expect(a).toMatchObject({ name: "$ npm test", kind: "text", text: "$ npm test\n1 failed\n(exit code 1)", truncated: false });
    expect(shellAttachment("x".repeat(80), "").name).toHaveLength(62);
  });

  it("a paste keeps its line breaks and drops other control characters", () => expect(cleanPaste("a\r\nb\tc\x1b[0m\x07")).toBe("a\nb  c[0m"));
});
