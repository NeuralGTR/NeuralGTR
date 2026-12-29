import { describe, expect, it } from "vitest";

import { afterDeleted, chooseModel, GTR_HIDDEN, isMissing, offeredModels } from "./model-choice";

const list = [{ id: "gtr-1-nano-chat", research: true }, { id: "gtr-1-9b-ft-chat" }, { id: "gtr-1-mini-chat" }];

describe("chooseModel", () => {
  const running = { id: "ext:locala1b2c:qwen3-4b.gguf", provider: { id: "locala1b2c", kind: "custom" as const, label: "This Mac: Qwen3 4B" } };

  it("never moves a chat to another provider because its own isn't listed", () => {
    // A key in the account, one on this device, another computer, a stopped local model.
    for (const chosen of ["ext:work0001:claude-x", "ext:anywhereabcd1234:qwen", "ext:localabc12:lfm2.5-24b"]) {
      for (const firstLoad of [true, false]) {
        for (const place of ["chat", "code"] as const) expect(chooseModel([...list, running], chosen, firstLoad, place)).toBe(chosen);
      }
    }
    // Our servers are down: a chat with them doesn't move to the user's own.
    expect(chooseModel([running], "qwen4-35b-a3b", true)).toBe("qwen4-35b-a3b");
    // One we no longer serve gives way to another of ours, not to one on this computer.
    expect(chooseModel([running, ...list], "gone", false)).toBe("gtr-1-9b-ft-chat");
  });

  it("goes to another local model when the chosen one is deleted, and nowhere else", () => {
    const other = { ...running, id: "ext:localother:x" };
    expect(afterDeleted([...list, running, other], running.id)).toBe(other.id);
    expect(afterDeleted([...list, running], running.id)).toBe(running.id);
  });

  it("knows a chosen model that can't be reached, once the list is there", () => {
    expect(isMissing(list, "ext:work0001:claude-x")).toBe(true);
    expect([isMissing([], "ext:work0001:claude-x"), isMissing(list, ""), isMissing(list, list[0].id)]).toEqual([false, false, false]);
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
