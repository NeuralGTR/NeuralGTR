import { describe, expect, it } from "vitest";

import { identityBlock } from "./identity";

describe("identityBlock", () => {
  it("names a model we know by its real name and maker, and where it runs", () => {
    const text = identityBlock({ id: "qwen3.6-35b-a3b" }, "chat", "web");
    expect(text).toContain("Qwen3.6 35B (model id qwen3.6-35b-a3b), made by Qwen");
    expect(text).toContain("the chat of NeuralGTR");
    expect(text).toContain("served by NeuralGTR's servers");
    expect(text).not.toMatch(/you are GTR/i);
  });

  it("asks for the name and id as given, without facts from training (size, website, the maker's servers)", () => {
    const text = identityBlock({ id: "qwen3.6-35b-a3b" }, "chat", "web");
    expect(text).toContain("with the name and model id exactly as written here");
    expect(text).toMatch(/Add nothing this doesn't say \(no parameter count, website or company servers\)/);
    // gpt-oss opened unrelated answers with its name and the date (probe 2026-11-26).
    expect(text).toContain("Otherwise don't mention any of this.");
  });

  it("asks every model to write the reply to the user, not think out loud in it", () => {
    for (const where of ["chat", "code"] as const) expect(identityBlock("mistral-small-3.2-24b", where, "desktop")).toContain("don't think or plan out loud in it");
  });

  it("asks every model not to write em dashes, and has none itself", () => {
    for (const where of ["chat", "code"] as const) {
      const text = identityBlock("gemma-4-26b-a4b", where, "desktop");
      expect(text).toContain("Don't use em dashes");
      expect(text).not.toContain("—");
    }
  });

  it("calls GTR NeuralGTR's own model, and says Code runs in the desktop app", () => {
    const text = identityBlock("gtr-1-9b-ft-chat", "code", "desktop");
    expect(text).toContain("GTR-1 9B (model id gtr-1-9b-ft-chat), NeuralGTR's own model");
    expect(text).toContain("running in NeuralGTR Code, the coding agent of NeuralGTR (a private AI workspace), in its desktop app.");
  });

  it("says each product it runs in, and never the desktop app outside it", () => {
    // [place, product, what it says, what it must not say]
    const cases: ["chat" | "code", "web" | "desktop" | "extension" | "ngtr", string][] = [
      ["chat", "web", "running in the chat of NeuralGTR, a private AI workspace, in its browser app."],
      ["chat", "desktop", "running in the chat of NeuralGTR, a private AI workspace, in its desktop app."],
      ["chat", "extension", "running in the chat of NeuralGTR, a private AI workspace, in its browser extension's side panel."],
      ["code", "web", "running in NeuralGTR Code, the coding agent of NeuralGTR (a private AI workspace), in its browser app."],
      ["code", "ngtr", "running in ngtr, NeuralGTR's command-line app (NeuralGTR is a private AI workspace), in the user's terminal, as its coding agent"],
      ["chat", "ngtr", "running in ngtr, NeuralGTR's command-line app (NeuralGTR is a private AI workspace), in the user's terminal, as a chat"],
    ];
    for (const [place, here, says] of cases) {
      const text = identityBlock("gemma-4-26b-a4b", place, here);
      expect(text, `${place} in ${here}`).toContain(says);
      if (here !== "desktop") expect(text, `${place} in ${here}`).not.toContain("desktop app");
    }
    // ngtr asked whether it is ngtr: it is, and it does chats as well as code (it once answered it was the desktop app).
    for (const place of ["chat", "code"] as const) expect(identityBlock("gemma-4-26b-a4b", place, "ngtr")).toContain("ngtr does both chats and coding.");
  });

  it("names an unknown model of the user's own provider by its id only, with the connection", () => {
    const text = identityBlock({ id: "ext:abc123:grok-9", provider: { id: "abc123", kind: "xai", label: "xAI" } }, "chat", "desktop");
    expect(text).toContain("you are the model grok-9,");
    expect(text).toContain("the user's own xAI connection");
    expect(text).toContain("in its desktop app");
    expect(text).not.toContain("made by");
  });

  it("adds a family's own note only to that family, also through the user's own provider", () => {
    const note = "Never open with your name";
    expect(identityBlock("gpt-oss-20b", "chat", "web")).toContain(note);
    expect(identityBlock({ id: "ext:abc123:openai/gpt-oss-120b", provider: { id: "abc123", kind: "openrouter", label: "OpenRouter" } }, "chat", "web")).toContain(note);
    expect(identityBlock("gemma-4-26b-a4b", "chat", "web")).not.toContain(note);
  });

  it("adds a note meant for one place only there", () => {
    // [model, place, has the Mistral tool-argument note]
    const cases: [string, "chat" | "code", boolean][] = [
      ["mistral-small-3.2-24b", "code", true],
      ["mistral-small-3.2-24b", "chat", false],
      ["devstral-small-2", "code", true],
      ["gpt-oss-20b", "code", false],
    ];
    for (const [model, where, has] of cases) expect(identityBlock(model, where, "desktop").includes("Fill each tool call's arguments"), `${model} in ${where}`).toBe(has);
  });
});
