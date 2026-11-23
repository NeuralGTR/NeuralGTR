import type { ModelInfo } from "@/lib/api-client";

/**
 * Which model a chat uses after the model list loads (docs/web.md#research-models).
 * The saved choice stays if the server still has it, except that a research model is not
 * carried over from an earlier visit (`firstLoad`): someone has to pick it again, knowingly.
 * Otherwise the first everyday model is taken, and a research model only when nothing else is served.
 */
export function chooseModel(list: ModelInfo[], current: string, firstLoad: boolean): string {
  const saved = list.find((m) => m.id === current);
  if (saved && !(saved.research && firstLoad && list.some((m) => !m.research))) return current;
  return (list.find((m) => !m.research) ?? list[0])?.id ?? current;
}
