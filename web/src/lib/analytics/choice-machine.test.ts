import { describe, expect, it } from "vitest";

import { choiceView, initialChoice, transition } from "./choice-machine";

describe("the analytics switch", () => {
  it("saves a change and keeps it", () => {
    let s = transition(initialChoice(true), { type: "toggle", on: false });
    expect(choiceView(s)).toEqual({ on: false, busy: true, failed: false });
    // A second press while saving does nothing.
    expect(transition(s, { type: "toggle", on: true })).toBe(s);
    s = transition(s, { type: "saved", attempt: 1, ok: true });
    expect(s).toEqual({ status: "ready", on: false });
  });

  it("goes back to what it was when saving fails, and ignores a stale answer", () => {
    let s = transition(initialChoice(true), { type: "toggle", on: false });
    expect(transition(s, { type: "saved", attempt: 7, ok: true })).toBe(s);
    s = transition(s, { type: "saved", attempt: 1, ok: false });
    expect(choiceView(s)).toEqual({ on: true, busy: false, failed: true });
    s = transition(s, { type: "toggle", on: false });
    expect(s).toMatchObject({ status: "saving", attempt: 2 });
    expect(transition(s, { type: "saved", attempt: 1, ok: false })).toBe(s);
  });

  it("follows a change made elsewhere, but not over its own save", () => {
    const ready = initialChoice(true);
    expect(transition(ready, { type: "external", on: false })).toEqual({ status: "ready", on: false });
    const saving = transition(ready, { type: "toggle", on: false });
    expect(transition(saving, { type: "external", on: true })).toBe(saving);
  });
});
