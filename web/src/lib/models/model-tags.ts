import type { ModelInfo } from "@/lib/chat/api-client";

/**
 * What the model picker says about each model (docs/product/web.md#model-picker): which family it is in,
 * and two plain tags. GTR Family is our own models: GTR built from scratch and the GTR FT models
 * (fine-tuned by NeuralGTR from an open-weight base, `-ft` in the id). Everything else (open models
 * we serve as they are, the user's own providers) is a Non-GTR model.
 */
export type ModelFamily = "gtr" | "other";

export interface ModelTag {
  label: string;
  /** One line on what the tag means for this model, for the tooltip. */
  note: string;
}

/** Hosted providers that run their own moderation on requests. */
const MODERATED_PROVIDERS = new Set(["openai", "anthropic", "deepseek", "gemini"]);

export function modelFamily(m: ModelInfo): ModelFamily {
  return !m.provider && /^gtr-/.test(m.id) ? "gtr" : "other";
}

/** A GTR model fine-tuned from an open-weight base (`gtr-1-9b-ft-chat`). */
export const isGtrFineTune = (m: ModelInfo) => modelFamily(m) === "gtr" && /-ft(-|$)/.test(m.id);

export function modelTags(m: ModelInfo): ModelTag[] {
  const gtr = modelFamily(m) === "gtr";
  const filtered = !!m.filtered || (!!m.provider && MODERATED_PROVIDERS.has(m.provider.kind));
  const tuned = isGtrFineTune(m);
  return [
    filtered
      ? { label: "Filtered", note: m.filtered ? "This app keeps sexual content non-graphic on this deployment." : `${m.provider?.label ?? "The provider"} may screen requests.` }
      : { label: "No content filter", note: "No content filter on messages beyond the model itself." },
    tuned
      ? { label: "Fine-tuned", note: "Fine-tuned by NeuralGTR from an open-weight base." }
      : { label: "Not fine-tuned", note: gtr ? "Built and trained from scratch by NeuralGTR." : "Used as its maker ships it; NeuralGTR hasn't tuned it." },
  ];
}
