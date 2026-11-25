import type { ModelInfo } from "@/lib/chat/api-client";
import { modelName } from "@/lib/models/providers";

/**
 * What the model picker says about each model (docs/product/web.md#model-picker): which family it is in,
 * and three plain tags. GTR Family is our own models: GTR built from scratch and the GTR FT models
 * (fine-tuned by NeuralGTR from an open-weight base, `-ft` in the id). Everything else (open models
 * we serve as they are, the user's own providers) is a Non-GTR model.
 */
export type ModelFamily = "gtr" | "other";

export interface ModelTag {
  label: string;
  /** One line on what the tag means for this model, for the tooltip. */
  note: string;
}

/** Open-model names that say the refusals were trained or edited out. */
const REFUSAL_FREE_NAME = /(refusal-free|abliterat|heretic|unscreened|unaligned)/i;
/** Hosted providers that run their own moderation on requests. */
const MODERATED_PROVIDERS = new Set(["openai", "anthropic", "deepseek", "gemini"]);

export function modelFamily(m: ModelInfo): ModelFamily {
  return !m.provider && /^gtr-/.test(m.id) ? "gtr" : "other";
}

/** A GTR model fine-tuned from an open-weight base (`gtr-1-9b-ft-chat`). */
export const isGtrFineTune = (m: ModelInfo) => modelFamily(m) === "gtr" && /-ft(-|$)/.test(m.id);

export function modelTags(m: ModelInfo): ModelTag[] {
  const gtr = modelFamily(m) === "gtr";
  const name = modelName(m.id);
  const refusalFree = gtr || REFUSAL_FREE_NAME.test(name);
  const filtered = !!m.filtered || (!!m.provider && MODERATED_PROVIDERS.has(m.provider.kind));
  const tuned = isGtrFineTune(m);
  return [
    refusalFree
      ? { label: "Refusal-free", note: gtr ? "No refusal training. Child sexual abuse material is the one thing it never writes." : "Its name says refusals were removed." }
      : { label: "Censored", note: m.provider ? `Follows ${m.provider.label}'s own content rules.` : "Ships with its maker's refusal training." },
    filtered
      ? { label: "Filtered", note: m.filtered ? "This app keeps sexual content non-graphic on this deployment." : `${m.provider?.label ?? "The provider"} may screen requests.` }
      : { label: "No content filter", note: "No content filter on messages beyond the model itself." },
    tuned
      ? { label: "Fine-tuned", note: "Fine-tuned by NeuralGTR from an open-weight base." }
      : { label: "Not fine-tuned", note: gtr ? "Built and trained from scratch by NeuralGTR." : "Used as its maker ships it; NeuralGTR hasn't tuned it." },
  ];
}
