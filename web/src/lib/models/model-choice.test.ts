import { describe, expect, it } from "vitest";

import { chooseModel, GTR_HIDDEN, offeredModels } from "./model-choice";

const list = [{ id: "gtr-1-nano-chat", research: true }, { id: "gtr-1-9b-ft-chat" }, { id: "gtr-1-mini-chat" }];

describe("chooseModel", () => {
  it("holds on to a stopped local model in the desktop app instead of moving the chat to another", () => {
    const local = "ext:localabc12:lfm2.5-24b-uncensored";
    const keep = (id: string) => id === local;
    expect(chooseModel(list, local, false, "chat", keep)).toBe(local);
    expect(chooseModel(list, local, true, "chat", keep)).toBe(local);
    // Without the desktop app's rule (a browser), a model that isn't served is replaced.
    expect(chooseModel(list, local, false)).toBe("gtr-1-9b-ft-chat");
    expect(chooseModel(list, "gone", false, "chat", keep)).toBe("gtr-1-9b-ft-chat");
  });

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

  it("starts chats on a model running on this computer, never Code", () => {
    const local = { id: "ext:locala1b2c:qwen3-4b.gguf", provider: { id: "locala1b2c", kind: "custom" as const, label: "This Mac: Qwen3 4B" } };
    const served = [{ id: "qwen3.8-27b" }, { id: "qwen3.6-35b-a3b" }, local];
    expect(chooseModel(served, "", true)).toBe(local.id);
    expect(chooseModel(served, "", true, "code")).toBe("qwen3.8-27b");
    // A saved pick still wins, and a connection that only looks local by its id isn't one.
    expect(chooseModel(served, "qwen3.6-35b-a3b", true)).toBe("qwen3.6-35b-a3b");
    const lookalike = { ...local, provider: { ...local.provider, label: "My server" } };
    expect(chooseModel([lookalike, { id: "qwen3.6-35b-a3b" }], "", true)).toBe("qwen3.6-35b-a3b");
  });

  it("defaults to Qwen4 35B for chats and Code, then the models it replaced", () => {
    const served = [{ id: "qwen3.8-27b" }, { id: "qwen3.6-35b-a3b" }, { id: "qwen4-35b-a3b" }, ...list];
    expect(chooseModel(served, "", true)).toBe("qwen4-35b-a3b");
    expect(chooseModel(served, "", true, "code")).toBe("qwen4-35b-a3b");
    const before = [{ id: "gemma-4-26b-a4b" }, { id: "qwen3.8-27b" }, { id: "qwen3.6-35b-a3b" }];
    expect(chooseModel(before, "", true)).toBe("qwen3.6-35b-a3b");
    expect(chooseModel(before, "", true, "code")).toBe("qwen3.8-27b");
    // A saved pick of another model we serve stays, on a new visit too.
    expect(chooseModel(served, "gtr-1-9b-ft-chat", true)).toBe("gtr-1-9b-ft-chat");
    // GTR next when the default isn't served, then any other model before a research one.
    expect(chooseModel(list, "", true, "code")).toBe("gtr-1-9b-ft-chat");
    expect(chooseModel([{ id: "smoke-chat", research: true }, { id: "x" }], "", true)).toBe("x");
  });
});

describe("offeredModels", () => {
  it("leaves out our GTR models while they are hidden, never a provider's model", () => {
    const ext = { id: "ext:abc123:gtr-like", provider: { id: "abc123", kind: "custom" as const, label: "Mine" } };
    const ids = offeredModels([...list, { id: "qwen3.6-35b-a3b" }, ext]).map((m) => m.id);
    expect(ids).toEqual(GTR_HIDDEN ? ["qwen3.6-35b-a3b", ext.id] : [...list.map((m) => m.id), "qwen3.6-35b-a3b", ext.id]);
  });
});
