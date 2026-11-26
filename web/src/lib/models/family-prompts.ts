import type { ModelInfo } from "@/lib/chat/api-client";
import { modelName } from "@/lib/models/providers";

/**
 * Notes for one model family, added after the shared prompt (docs/product/web.md#model-identity). The shared prompt
 * is written for every model; a family gets a note here only when a probe shows a slip that family alone makes and
 * the shared wording can't fix. Each note says which probe found it. Matched on the model's name, so a family's
 * note also reaches it through the user's own provider.
 */
const FAMILY_NOTES: { name: RegExp; note: string }[] = [
  // Probe 2026-11-26: 2 of 3 unrelated answers ("What is 17 * 23?") opened with its name and id, also after the
  // identity block said not to mention it unless asked, and asked which model it was it searched the web (2 of 4).
  // Gemma, Qwen and Mistral did neither.
  {
    name: /gpt-oss/i,
    note: "Start every reply with the answer itself. Never open with your name, model id, the date or the user's location unless the user asked for them. Questions about yourself are answered from this prompt, never with a web search.",
  },
];

/** The notes for this model's family, or "" for a model that needs none. */
export function familyNotes(model: ModelInfo | string): string {
  const name = modelName(typeof model === "string" ? model : model.id);
  return FAMILY_NOTES.filter((f) => f.name.test(name))
    .map((f) => f.note)
    .join(" ");
}
