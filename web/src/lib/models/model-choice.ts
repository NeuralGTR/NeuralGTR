import type { ModelInfo } from "@/lib/chat/api-client";

/**
 * Which model a chat uses after the model list loads (docs/product/web.md#research-models).
 * The saved choice stays if the server still has it, except that a research model is not
 * carried over from an earlier visit (`firstLoad`): someone has to pick it again, knowingly.
 * Experimental models (open models NeuralGTR hasn't fine-tuned) are treated the same way, so GTR
 * stays the default. Otherwise the first everyday model is taken, and a research or experimental
 * model only when nothing else is served.
 * The user's own external models (docs/product/providers.md) are never picked for them: a chat goes to
 * another company only when someone chose that model, so with only those listed the choice is left
 * to the user ("").
 */
export function chooseModel(list: ModelInfo[], current: string, firstLoad: boolean): string {
  const saved = list.find((m) => m.id === current);
  const own = list.filter((m) => !m.provider);
  const everyday = (m: ModelInfo) => !m.research && !m.experimental;
  if (saved && !(!everyday(saved) && !saved.provider && firstLoad && own.some(everyday))) return current;
  return (own.find(everyday) ?? own.find((m) => !m.research) ?? own[0])?.id ?? "";
}
