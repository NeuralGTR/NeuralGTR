import { describe, expect, it } from "vitest";

import { parseKey, parseKeys } from "./keys";

describe("parseKey", () => {
  it.each([
    ["Enter", { key: "Enter", code: "Enter", keyCode: 13, text: "\r", modifiers: 0 }],
    ["a", { key: "a", code: "KeyA", keyCode: 65, text: "a", modifiers: 0 }],
    ["Shift+a", { key: "A", code: "KeyA", keyCode: 65, text: "A", modifiers: 8 }],
    ["Control+a", { key: "a", code: "KeyA", keyCode: 65, text: undefined, modifiers: 2 }],
    ["Meta+Shift+Enter", { key: "Enter", code: "Enter", keyCode: 13, text: undefined, modifiers: 12 }],
    ["cmd+k", { key: "k", code: "KeyK", keyCode: 75, text: undefined, modifiers: 4 }],
    ["ArrowDown", { key: "ArrowDown", code: "ArrowDown", keyCode: 40, modifiers: 0 }],
    ["F5", { key: "F5", code: "F5", keyCode: 116, modifiers: 0 }],
    ["7", { key: "7", code: "Digit7", keyCode: 55, text: "7", modifiers: 0 }],
  ])("%s", (spec, want) => {
    expect(parseKey(spec)).toEqual(want);
  });

  it.each(["", "Hyper+a", "Banana"])("refuses %j", (spec) => {
    expect(() => parseKey(spec)).toThrow();
  });

  it("presses several keys in order", () => {
    expect(parseKeys("Tab Tab Enter").map((k) => k.key)).toEqual(["Tab", "Tab", "Enter"]);
  });
});
