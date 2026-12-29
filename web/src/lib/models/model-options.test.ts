import { describe, expect, it } from "vitest";

import { cleanCustomModels, cleanOptions, customModelId, effortChoices, helperModel, parseExtra, requestFields, withCustomModels } from "./model-options";

describe("model options", () => {
  it("cleans saved options", () => {
    expect(
      cleanOptions({ a: { temperature: 9, reasoningEffort: "huge", alias: "  " }, b: { maxTokens: 5, systemPrompt: "Be brief" }, c: "x" }),
    ).toEqual({ a: { temperature: 2 }, b: { maxTokens: 16, systemPrompt: "Be brief" } });
  });
  it("adds raw fields for external models only", () => {
    const opts = { temperature: 0.2, reasoningEffort: "high", extra: '{"seed": 7}' };
    expect(requestFields("ext:abc123:gpt-x", opts)).toEqual({ temperature: 0.2, reasoning_effort: "high", provider_options: { seed: 7 } });
    expect(requestFields("gtr-1-9b-ft-chat", opts)).toEqual({ temperature: 0.2, reasoning_effort: "high" });
    expect(requestFields("m", undefined)).toEqual({});
  });
  it("says what is wrong with raw fields", () => {
    expect(parseExtra("")).toBeNull();
    expect(parseExtra("[1]")).toMatch(/JSON object/);
    expect(parseExtra("{nope")).toMatch(/valid JSON/);
  });
  it("uses the helper model only while it is listed", () => {
    expect(helperModel("chat", "small", ["chat", "small"])).toBe("small");
    expect(helperModel("chat", "gone", ["chat"])).toBe("chat");
    expect(helperModel("chat", "", ["chat"])).toBe("chat");
  });
});

describe("hand-typed models", () => {
  const provider = { id: "c1", kind: "openai" as const, label: "Work" };
  const list = [{ id: "gtr-1-mini-chat" }, { id: "ext:c1:gpt-a", provider }];

  it("adds typed ids for listed connections only", () => {
    const out = withCustomModels(list, ["ext:c1:gpt-new", "ext:gone:x", "ext:c1:gpt-a"]);
    expect(out.map((m) => m.id)).toEqual(["gtr-1-mini-chat", "ext:c1:gpt-a", "ext:c1:gpt-new"]);
    expect(out[2].provider).toEqual(provider);
  });

  it("makes ids from typed text and refuses blanks", () => {
    expect(customModelId("c1", "  org/model:free ")).toBe("ext:c1:org/model:free");
    expect(customModelId("c1", "   ")).toBeNull();
    expect(customModelId("c1", "two words")).toBeNull();
  });

  it("cleans saved lists", () => {
    expect(cleanCustomModels(["ext:c1:a", "ext:c1:a", "gtr-1-mini", 3])).toEqual(["ext:c1:a"]);
    expect(cleanCustomModels("x")).toEqual([]);
  });
});

describe("effort choices", () => {
  it("offers each of our models only the levels its template takes", () => {
    expect(effortChoices("gpt-oss-20b")).toEqual(["low", "medium", "high"]);
    expect(effortChoices("qwen3.8-27b")).toEqual(["low", "medium", "xhigh"]);
    expect(effortChoices("qwen4-35b-a3b")).toEqual(["low", "high", "xhigh"]);
    expect(effortChoices("mistral-small-3.2-24b")).toEqual([]);
  });

  it("offers the user's own models the whole list, which their provider maps", () => {
    expect(effortChoices("ext:abc:gpt-oss-20b")).toContain("max");
  });
});
