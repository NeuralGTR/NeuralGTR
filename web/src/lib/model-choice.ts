import type { ModelInfo } from "@/lib/api-client";

/**
 * Which model a chat uses after the model list loads (docs/web.md#research-models).
 * The saved choice stays if the server still has it, except that a research model is not
 * carried over from an earlier visit (`firstLoad`): someone has to pick it again, knowingly.
 * Otherwise the first everyday model is taken, and a research model only when nothing else is served.
 * The user's own external models (docs/providers.md) are never picked for them: a chat goes to
 * another company only when someone chose that model, so with only those listed the choice is left
 * to the user ("").
 */
export function chooseModel(list: ModelInfo[], current: string, firstLoad: boolean): string {
  const saved = list.find((m) => m.id === current);
  const own = list.filter((m) => !m.provider);
  if (saved && !(saved.research && firstLoad && own.some((m) => !m.research))) return current;
  return (own.find((m) => !m.research) ?? own[0])?.id ?? "";
}
