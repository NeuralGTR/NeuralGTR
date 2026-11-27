import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { findMentions, matchFiles, mentionAt, mentionAttachments, pastedImagePath } from "./attach";

describe("@path mentions", () => {
  it.each([
    ["look at @src/a.ts#20-45 please", { path: "src/a.ts", from: 20, to: 45 }],
    ["@src/a.ts#L37-L42", { path: "src/a.ts", from: 37, to: 42 }],
    ["see @a.ts#L12", { path: "a.ts", from: 12, to: 12 }],
    ["backwards @a.ts#9-3", { path: "a.ts", from: 9, to: 9 }],
    ["whole @README.md", { path: "README.md" }],
    ["spaced @my\\ file.txt ok", { path: "my file.txt" }],
  ])("%s", (text, want) => {
    const [m] = findMentions(text);
    expect({ path: m.path, ...(m.from ? { from: m.from, to: m.to } : {}) }).toEqual(want);
  });

  it("an e-mail address isn't one", () => expect(findMentions("mail me at a@b.com")).toEqual([]));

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

describe("completion", () => {
  it("finds the @word under the cursor", () => {
    expect(mentionAt("fix @src/ma", 11)).toEqual({ start: 4, query: "src/ma" });
    expect(mentionAt("fix @src/ma later", 17)).toBeNull();
    expect(mentionAt("a@b", 3)).toBeNull();
  });

  it("ranks name prefix, then name, then path, then fuzzy", () => {
    const files = ["web/src/lib/chat/chat-title.ts", "src/title.ts", "docs/titles/x.md", "src/subtitle.ts", "t/i/t/l/e.ts"];
    expect(matchFiles(files, "title")).toEqual(["src/title.ts", "src/subtitle.ts", "web/src/lib/chat/chat-title.ts", "docs/titles/x.md", "t/i/t/l/e.ts"]);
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
