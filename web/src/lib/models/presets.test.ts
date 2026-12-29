import { describe, expect, it } from "vitest";

import { DEFAULT_SETTINGS } from "@/lib/chat/conversation-store";
import { basesFor } from "@/lib/knowledge/knowledge";
import { activePreset, cleanPresets, pickModel, pickPreset, replyWith, withPreset, type ModelPreset } from "@/lib/models/presets";
import type { ChatSettings, KnowledgeBase } from "@/types/chat";

const coach: ModelPreset = {
  id: "coach",
  name: "Writing coach",
  model: "ext:openai:gpt-x",
  instructions: "Point out unclear sentences.",
  temperature: 0.2,
  maxTokens: 900,
  knowledge: ["style"],
  think: true,
  webSearch: false,
};
const settings: ChatSettings = {
  ...DEFAULT_SETTINGS,
  model: "local:qwen",
  think: false,
  webSearch: true,
  presets: [coach],
  modelOptions: { "ext:openai:gpt-x": { systemPrompt: "Answer in British English.", temperature: 0.9, topP: 0.8 } },
};

describe("model presets", () => {
  it("picking one sets its model and switches; picking a model leaves it", () => {
    const picked = pickPreset(settings, coach);
    expect(picked).toMatchObject({ model: coach.model, preset: "coach", think: true, webSearch: false });
    expect(activePreset(picked)).toBe(coach);
    const left = pickModel(picked, coach.model);
    expect(left.preset).toBeUndefined();
    expect(activePreset(left)).toBeUndefined();
  });

  it("applies only while the chat's model is still its model", () => {
    // The model changed elsewhere (a model that went away, chosen again automatically).
    expect(activePreset({ ...pickPreset(settings, coach), model: "local:qwen" })).toBeUndefined();
    const stale = { ...settings, preset: "coach" };
    expect(withPreset(stale)).toBe(stale);
  });

  it("sends its options over the model's own, its instructions after the model's", () => {
    const sent = withPreset(pickPreset(settings, coach));
    expect(sent.modelOptions[coach.model]).toEqual({
      systemPrompt: "Answer in British English.\n\nPoint out unclear sentences.",
      temperature: 0.2,
      topP: 0.8,
      maxTokens: 900,
    });
    // The saved settings are untouched: the preset's options exist only in what is sent.
    expect(settings.modelOptions[coach.model].temperature).toBe(0.9);
    expect(withPreset(settings)).toBe(settings);
  });

  it("answers one reply with another model, leaving the chat's model and preset picked", () => {
    const chat = { ...pickPreset(settings, coach), modelOptions: { ...settings.modelOptions, other: { temperature: 0.1 } } };
    const sent = replyWith(chat, "other");
    expect(sent).toMatchObject({ model: "other", onlyThisModel: true, modelOptions: { other: { temperature: 0.1 } } });
    // Neither the preset's instructions nor its knowledge bases go to a model that isn't the preset's, nor to its model asked for by itself.
    expect(activePreset(sent)).toBeUndefined();
    expect(replyWith(chat, coach.model).modelOptions[coach.model]).toEqual(settings.modelOptions[coach.model]);
    expect(chat).toMatchObject({ model: coach.model, preset: coach.id });
    // Without a model it is the chat's own: the picked preset still applies.
    expect(replyWith(chat)).toEqual(withPreset(chat));
  });

  it("adds its knowledge bases to what the chat searches", () => {
    const base = (id: string): KnowledgeBase => ({ id, name: id, sources: [{ id: `${id}-1`, chars: 10 }] }) as unknown as KnowledgeBase;
    const bases = [base("style"), base("other")];
    expect(basesFor(bases, { knowledge: [] }, undefined, activePreset(pickPreset(settings, coach))).map((b) => b.id)).toEqual(["style"]);
    expect(basesFor(bases, { knowledge: [] }, undefined, activePreset(settings))).toEqual([]);
  });

  it("keeps only valid presets from saved or synced settings", () => {
    const cleaned = cleanPresets([
      { ...coach, temperature: 7, reasoningEffort: "extreme", knowledge: ["style", "style", 3] },
      { ...coach, name: "Duplicate id" },
      { id: "no-model", name: "x", model: "" },
      { id: "bad id!", name: "x", model: "m" },
      { id: "blank", name: "   ", model: "m" },
      "nonsense",
    ]);
    expect(cleaned).toEqual([{ ...coach, temperature: 2, knowledge: ["style"] }]);
    expect(cleanPresets(undefined)).toEqual([]);
  });
});
