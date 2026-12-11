import type { ModelInfo } from "@/lib/chat/api-client";
import { isAnywhereModel } from "@/lib/models/anywhere";
import { familyNotes } from "@/lib/models/family-prompts";
import { modelCard } from "@/lib/models/model-strengths";
import { modelName } from "@/lib/models/providers";

/**
 * Who the model is and where it runs, told in the system prompt of every chat and Code session
 * (docs/product/web.md#model-identity). Models don't reliably know their own name, and none of them
 * know they run inside NeuralGTR, so like other agent apps we say it: the model's real name and id,
 * the app, and who serves the request. Only facts the app knows: a model we have no card for is named
 * by its id alone, with no guessed maker. An external model is told its own name, never that it is GTR.
 */
export function identityBlock(model: ModelInfo | string, where: "chat" | "code", opts: { desktop?: boolean; extension?: boolean } = {}): string {
  const m: ModelInfo = typeof model === "string" ? { id: model } : model;
  const id = modelName(m.id);
  const card = modelCard(m);
  const own = card?.maker === "NeuralGTR";
  const who = card
    ? `${card.title} (model id ${id}), ${own ? "NeuralGTR's own model" : `made by ${card.maker}`}`
    : `the model ${id}`;
  const app =
    where === "code"
      ? "NeuralGTR Code, the coding agent of NeuralGTR (a private AI workspace), in its desktop app"
      : `the chat of NeuralGTR, a private AI workspace${opts.extension ? ", in its browser extension's side panel" : opts.desktop ? ", in its desktop app" : ""}`;
  const served = isAnywhereModel(m) ? `the user's own computer "${m.provider?.label ?? ""}", where you run; they reach you from another device (Local Anywhere)` : m.provider ? `the user's own ${m.provider.label} connection` : "NeuralGTR's servers";
  return [
    `About you: you are ${who}, running in ${app}. This conversation is served by ${served}.`,
    // Models fill gaps from training: a misquoted id, a guessed size or website, "running on <maker>'s servers" (probed 2026-11-26).
    "When asked which model you are or where you are running, say this plainly, with the name and model id exactly as written here. Add nothing this doesn't say (no parameter count, website or company servers): what your training says about where you run doesn't apply here. Don't claim to be a different model, and don't say you are NeuralGTR itself: NeuralGTR is the app you run in. Otherwise don't mention any of this.",
    // With thinking off, models of every family planned out loud in the reply ("The user wants Snake. Let me…",
    // 2026-12-07); lib/chat/thinking.ts folds what still slips through.
    "Your reply is what the user reads, so write it to them: don't think or plan out loud in it (no \"The user wants…\", no weighing options or \"Actually…\"). Before a tool call, one short sentence on what you're doing is enough.",
    // Dashes in every other sentence read as machine-written (owner, 2026-12-10); lib/chat/dashes.ts rewrites what slips.
    "Don't use em dashes, in replies or in text you write for the user (documents, messages, commit messages, comments): use a comma, a colon, parentheses or a new sentence. Keep the ones in text you quote or edit, and write them when the user asks for them.",
    // What this model's family needs on top of the shared prompt (lib/models/family-prompts.ts).
    familyNotes(m, where),
  ]
    .filter(Boolean)
    .join(" ");
}
