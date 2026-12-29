import { chatWindow, type ModelInfo } from "@/lib/chat/api-client";
import { translator } from "@/lib/i18n/core";

import { priceLabel, shortTokens } from "./catalog";

/**
 * What the model picker says about each model (docs/product/web.md#model-picker): which family it is in,
 * and two plain tags. GTR Family is our own models: GTR built from scratch and the GTR FT models
 * (fine-tuned by NeuralGTR from an open-weight base, `-ft` in the id). Everything else (open models
 * we serve as they are, the user's own providers) is a Non-GTR model.
 */
export type ModelFamily = "gtr" | "other";

export interface ModelTag {
  /** What the tag says, for code that picks tags out; `label` is its words. */
  id: "filtered" | "unfiltered" | "fineTuned" | "notTuned";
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
  const t = translator("chat");
  const gtr = modelFamily(m) === "gtr";
  const filtered = !!m.filtered || (!!m.provider && MODERATED_PROVIDERS.has(m.provider.kind));
  const tuned = isGtrFineTune(m);
  return [
    filtered
      ? {
          id: "filtered",
          label: t("modelTags.filtered"),
          note: m.filtered ? t("modelTags.filteredHere") : m.provider ? t("modelTags.filteredBy", { provider: m.provider.label }) : t("modelTags.filteredByProvider"),
        }
      : { id: "unfiltered", label: t("modelTags.unfiltered"), note: t("modelTags.unfilteredNote") },
    tuned
      ? { id: "fineTuned", label: t("modelTags.fineTuned"), note: t("modelTags.fineTunedNote") }
      : { id: "notTuned", label: t("modelTags.notTuned"), note: gtr ? t("modelTags.fromScratch") : t("modelTags.asShipped") },
  ];
}

/** Every tag with what it means, a line each: the picker's tooltip. */
export const tagLines = (m: ModelInfo): string =>
  modelTags(m)
    .map((t) => `${t.label}: ${t.note}`)
    .join("\n");

/**
 * The picker's quiet line of facts: the plain tags that say something (the usual "No content filter" and "Not fine-tuned"
 * are left out), the context (chats fit into the chat window of our hosted models; Code uses the whole one) and the price.
 */
export function modelFacts(m: ModelInfo, forChat: boolean): { label: string; note: string }[] {
  const t = translator("chat");
  const tokens = forChat ? chatWindow(m) : m.context_length;
  return [
    ...modelTags(m).filter((x) => x.id !== "unfiltered" && x.id !== "notTuned"),
    ...(tokens ? [{ label: shortTokens(tokens), note: t("modelPicker.remembersAbout", { tokens, where: forChat ? "chat" : "session" }) }] : []),
    // External models: the provider's price, from the model catalog (lib/models/catalog.ts).
    ...(m.pricing ? [priceLabel(m.pricing)] : []),
  ];
}
