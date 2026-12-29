import { describe, expect, it } from "vitest";

import { localConnectionId } from "@/lib/models/local-label";
import { externalModelId } from "@/lib/models/providers";
import type { ModelInfo } from "@/lib/chat/api-client";

import { modelSwitch } from "./model-switch";

const local = { id: externalModelId(localConnectionId("qwen"), "qwen"), provider: { label: "This Mac: Qwen" } } as ModelInfo;
const paid = { id: externalModelId("abcdef12", "large"), provider: { label: "Mistral" }, pricing: { input: 2, output: 6 } } as ModelInfo;
const ours = { id: "hosted" } as ModelInfo;

describe("switching a chat's model", () => {
  it("says what the new model has to read, by where it runs", () => {
    expect(modelSwitch("hosted", local, 12_000)).toEqual({ where: "local", tokens: 12_000 });
    expect(modelSwitch("hosted", paid, 500_000)).toEqual({ where: "provider", tokens: 500_000, cost: 1 });
    expect(modelSwitch("hosted", { ...paid, pricing: undefined }, 9)).toEqual({ where: "provider", tokens: 9 });
    expect(modelSwitch(paid.id, ours, 12_000)).toEqual({ where: "ours", tokens: 12_000 });
  });
  it("says nothing in a new chat, when the model is the same, or when it isn't known who wrote the last reply", () => {
    expect(modelSwitch(undefined, local, 0)).toBeNull();
    expect(modelSwitch(undefined, local, 900)).toBeNull();
    expect(modelSwitch(local.id, local, 900)).toBeNull();
    expect(modelSwitch("hosted", undefined, 900)).toBeNull();
  });
});
