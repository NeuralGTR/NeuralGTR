import { describe, expect, it } from "vitest";

import { loadsAhead, type LoadIn, type LoadWhen } from "./local-load";

describe("loading a local model ahead of a message", () => {
  it.each<[LoadWhen, LoadIn, "chat" | "code", boolean, boolean, boolean]>([
    // when, where, place, opening, another model running, loads
    ["open", "both", "chat", true, false, true],
    ["open", "both", "chat", true, true, false],
    ["open", "both", "code", false, true, true],
    ["pick", "both", "chat", true, false, false],
    ["pick", "both", "chat", false, false, true],
    ["message", "both", "chat", true, false, false],
    ["message", "both", "code", false, false, false],
    ["open", "chat", "code", true, false, false],
    ["open", "code", "chat", false, false, false],
    ["open", "code", "code", true, false, true],
  ])("%s, in %s: %s, opening %s, another running %s: %s", (loadWhen, loadIn, place, opening, others, want) => {
    expect(loadsAhead({ loadWhen, loadIn }, place, opening, others)).toBe(want);
  });
});
