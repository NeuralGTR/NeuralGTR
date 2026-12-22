import { replyCost } from "@/lib/chat/chat-usage";
import { isAnywhereModel } from "@/lib/models/anywhere";
import { isLocalModel } from "@/lib/models/local-label";
import type { ModelInfo } from "@/lib/chat/api-client";

/** What switching a chat's model costs, said above the composer (docs/product/web.md#switching-models-in-a-chat). */
export interface ModelSwitch {
  /** On the user's own computer (time), on their provider key (tokens they pay for), or on our servers (their usage). */
  where: "local" | "provider" | "ours";
  /** About how much there is to read again. */
  tokens: number;
  /** US dollars for reading it, when the model has a price. */
  cost?: number;
}

/**
 * The model that wrote the last reply has the conversation read; another one starts from nothing. Null when there is
 * nothing to read yet, or the same model goes on. `last` is unknown for replies from before it was kept.
 */
export function modelSwitch(last: string | undefined, model: ModelInfo | undefined, tokens: number): ModelSwitch | null {
  if (!last || !model || last === model.id || tokens <= 0) return null;
  const where = isLocalModel(model.id) || isAnywhereModel(model) ? "local" : model.provider ? "provider" : "ours";
  return { where, tokens, ...(where === "provider" && model.pricing ? { cost: replyCost(tokens, 0, model.pricing) } : {}) };
}
