import { describe, expect, it } from "vitest";

import { contentText, withText } from "./message-content";

describe("message content", () => {
  it("reads strings, parts and the null content of a tool-calling reply", () => {
    expect(contentText("hi")).toBe("hi");
    expect(contentText([{ type: "image_url" }, { type: "text", text: "a" }, { type: "text", text: "b" }])).toBe("ab");
    expect(contentText(null)).toBe("");
    expect(contentText(undefined)).toBe("");
  });
  it("replaces the text and keeps images", () => {
    expect(withText("old", "new")).toBe("new");
    expect(withText(null, "new")).toBe("new");
    expect(withText([{ type: "image_url", image_url: "x" }, { type: "text", text: "old" }], "new")).toEqual([
      { type: "image_url", image_url: "x" },
      { type: "text", text: "new" },
    ]);
  });
});
