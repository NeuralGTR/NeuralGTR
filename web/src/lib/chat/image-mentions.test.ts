import { describe, expect, it } from "vitest";

import { messageContent } from "./attachment-content";
import { insertMentions, mentionBefore, mentionParts, pictureName, removeMention } from "./image-mentions";

describe("pictures named in a message", () => {
  it("numbers pasted pictures through the conversation, whatever their format", () => {
    expect(pictureName("image.png", "image/png", [])).toBe("pasted-image-1.png");
    expect(pictureName("image.png", "image/png", ["pasted-image-1.png", "pasted-image-2.jpg"])).toBe("pasted-image-3.png");
    expect(pictureName("", "image/jpeg", [])).toBe("pasted-image-1.jpg");
  });
  it("keeps a file's own name as one word, and never uses a name twice", () => {
    expect(pictureName("Screen Shot 2026 at 10.30.png", "image/png", [])).toBe("Screen-Shot-2026-at-10.30.png");
    expect(pictureName("logo.png", "image/png", ["logo.png"])).toBe("logo-2.png");
  });
  it("writes the names where the cursor is, apart from the words around it", () => {
    expect(insertMentions("make  blue", 5, 5, ["a.png"])).toEqual({ text: "make @a.png blue", cursor: 11 });
    expect(insertMentions("look", 4, 4, ["a.png", "b.png"])).toEqual({ text: "look @a.png @b.png ", cursor: 19 });
  });
  it("finds only the attached pictures' names", () => {
    expect(mentionParts("see @a.png, not @b.ts or x@a.png", ["a.png"])).toEqual([{ text: "see " }, { text: "@a.png", name: "a.png" }, { text: ", not @b.ts or x@a.png" }]);
    expect(mentionParts("plain", ["a.png"])).toEqual([{ text: "plain" }]);
  });
  it("removes a mention whole", () => {
    expect(removeMention("make @a.png blue", "a.png")).toBe("make blue");
    expect(mentionBefore("make @a.png blue", 11, ["a.png"])).toEqual({ name: "a.png", start: 5 });
    expect(mentionBefore("make @a.png blue", 12, ["a.png"])).toEqual({ name: "a.png", start: 5 });
    expect(mentionBefore("make @a.png blue", 14, ["a.png"])).toBeNull();
  });
  it("tells the model which picture is which when the message names them", () => {
    const image = (name: string) => ({ id: name, name, size: 1, kind: "image" as const, text: "", truncated: false, dataUrl: `data:image/png;base64,${name}` });
    const parts = messageContent({ content: "make @a.png like @b.png", attachments: [image("a.png"), image("b.png")] });
    expect(parts).toEqual([
      { type: "text", text: "@a.png:" },
      { type: "image_url", image_url: { url: "data:image/png;base64,a.png" } },
      { type: "text", text: "@b.png:" },
      { type: "image_url", image_url: { url: "data:image/png;base64,b.png" } },
      { type: "text", text: "make @a.png like @b.png" },
    ]);
  });
});
