import { describe, expect, it } from "vitest";

import { chooseModel } from "./model-choice";

const list = [{ id: "gtr-1-nano-chat", research: true }, { id: "gtr-1-9b-ft-chat" }, { id: "gtr-1-mini-chat" }];

describe("chooseModel", () => {
  it("keeps the saved everyday model", () => {
    expect(chooseModel(list, "gtr-1-mini-chat", true)).toBe("gtr-1-mini-chat");
  });

  it("never starts on a research model by itself", () => {
    expect(chooseModel(list, "", true)).toBe("gtr-1-9b-ft-chat");
    expect(chooseModel(list, "gone", false)).toBe("gtr-1-9b-ft-chat");
    // Saved from an earlier visit: back to an everyday model.
    expect(chooseModel(list, "gtr-1-nano-chat", true)).toBe("gtr-1-9b-ft-chat");
  });

  it("keeps a research model picked during this visit", () => {
    expect(chooseModel(list, "gtr-1-nano-chat", false)).toBe("gtr-1-nano-chat");
  });

  it("uses a research model when it is all the server has", () => {
    expect(chooseModel([{ id: "smoke-chat", research: true }], "", true)).toBe("smoke-chat");
  });

  it("never picks the user's own external models for them", () => {
    const ext = { id: "ext:abc123:gpt-x", provider: { id: "abc123", kind: "openai" as const, label: "OpenAI" } };
    expect(chooseModel([ext, ...list], "", true)).toBe("gtr-1-9b-ft-chat");
    expect(chooseModel([ext], "", true)).toBe("");
    expect(chooseModel([ext, ...list], ext.id, true)).toBe(ext.id);
  });

  it("keeps GTR the default over experimental models", () => {
    const withExp = [{ id: "qwen3.5-35b-a3b", experimental: true }, ...list];
    expect(chooseModel(withExp, "", true)).toBe("gtr-1-9b-ft-chat");
    // Saved from an earlier visit: back to GTR; picked during this visit: kept.
    expect(chooseModel(withExp, "qwen3.5-35b-a3b", true)).toBe("gtr-1-9b-ft-chat");
    expect(chooseModel(withExp, "qwen3.5-35b-a3b", false)).toBe("qwen3.5-35b-a3b");
    // Experimental before research when nothing else is served.
    expect(chooseModel([{ id: "smoke-chat", research: true }, { id: "x", experimental: true }], "", true)).toBe("x");
  });
});
