import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { createJimp } from "@jimp/core";
import jpeg from "@jimp/js-jpeg";
import png from "@jimp/js-png";
import { describe, expect, it } from "vitest";

import { MAX_IMAGE_SIDE } from "@/lib/chat/attachment-content";

import { cleanPaste, fileAttachment, mentionAttachments, pastedImagePath, shellAttachment } from "./attach";

const Jimp = createJimp({ formats: [png, jpeg] });
/** A real PNG: `w` by `h`, transparent black. */
const pngOf = (w: number, h: number) => new Jimp({ width: w, height: h, color: 0x00000000 }).getBuffer("image/png");

describe("@path mentions", () => {
  it("attaches the files mentioned, only the lines asked for, and leaves @words that aren't files alone", async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "ngtr-attach-"));
    writeFileSync(path.join(root, "a.ts"), Array.from({ length: 10 }, (_, i) => `line ${i + 1}`).join("\n"));
    writeFileSync(path.join(root, "bin.dat"), Buffer.from([1, 0, 2, 0]));
    writeFileSync(path.join(root, "pic.png"), await pngOf(4, 4));
    expect(await mentionAttachments("make @pic.png blue", root, ["pic.png"])).toEqual({ attachments: [], errors: [] });
    const r = await mentionAttachments("@a.ts#3-4 and @pic.png ask @here @bin.dat @a.ts#20", root);
    expect(r.attachments.map((a) => [a.name, a.kind])).toEqual([
      ["a.ts#3-4", "text"],
      ["pic.png", "image"],
    ]);
    expect(r.attachments[0].text).toBe("(Lines 3-4 of 10.)\nline 3\nline 4");
    expect(r.attachments[1].dataUrl).toMatch(/^data:image\/jpeg;base64,/);
    expect(r.errors).toEqual([expect.stringMatching(/bin\.dat looks binary/), expect.stringMatching(/has 10 lines; there is no line 20/)]);
  });
});

describe("images", () => {
  it("are scaled to the app's longest side, as JPEG on white, and small ones keep their size", async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "ngtr-image-"));
    for (const [file, w, h, want] of [
      ["wide.png", 3000, 1200, [MAX_IMAGE_SIDE, 410]],
      ["tall.png", 500, 2048, [250, MAX_IMAGE_SIDE]],
      ["small.png", 300, 200, [300, 200]],
    ] as const) {
      writeFileSync(path.join(root, file), await pngOf(w, h));
      const a = await fileAttachment(path.join(root, file), file);
      expect(a.dataUrl).toMatch(/^data:image\/jpeg;base64,/);
      const back = await Jimp.fromBuffer(Buffer.from(a.dataUrl!.split(",")[1], "base64"));
      expect([back.width, back.height]).toEqual(want);
      // Transparent pixels became white, not black.
      expect(back.getPixelColor(0, 0) >>> 8).toBeGreaterThan(0xf0f0f0);
    }
  });

  it("refuses a file that only has an image's name", async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "ngtr-image-"));
    writeFileSync(path.join(root, "fake.jpg"), "not an image");
    await expect(fileAttachment(path.join(root, "fake.jpg"), "fake.jpg")).rejects.toThrow(/fake\.jpg isn't an image that can be read/);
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
