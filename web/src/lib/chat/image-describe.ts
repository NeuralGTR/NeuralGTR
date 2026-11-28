import { streamCompletion, type ModelInfo } from "@/lib/chat/api-client";
import { modelCard, rankedFor } from "@/lib/models/model-strengths";
import { modelName } from "@/lib/models/providers";
import type { Attachment } from "@/types/chat";

/**
 * Images for models that can't see (docs/product/web.md#images-for-text-only-models): one of our own vision
 * models describes the picture (with every bit of text in it written out) and the chosen model reads that
 * description instead. Only for models we serve: an image never goes to a server the chat's own model doesn't
 * already go to, so a chat with the user's own provider or a local model gets no stand-in (the picker shows
 * which models read images).
 */

const PROMPT =
  "Describe this image for someone who can't see it, so they can answer questions about it. Write out all the text in it exactly (code, error messages, labels, numbers, table cells), keeping its layout where it matters. Then describe what is shown: the kind of image (screenshot, photo, chart, diagram...), the main elements and where they are, colours and states that matter (selected, disabled, red error text). Plain prose and lists, no preamble.";

/** The model that describes images for `model`, or null when `model` sees them itself or no stand-in is allowed. */
export function imageDescriber(models: ModelInfo[], model: string): ModelInfo | null {
  const chosen = models.find((m) => m.id === model);
  if (!chosen || chosen.vision || chosen.provider) return null;
  const own = models.filter((m) => !m.provider && m.vision && !m.research);
  // The strongest reader we know first, then any of our models that reads images.
  return rankedFor(own, "vision")[0] ?? own[0] ?? null;
}

/**
 * The model to control the screen with (docs/product/desktop.md#screen-control): it has to see, since a description of
 * a screenshot can't say where to click. The chosen model when it reads images, else the vision model of ours a chat
 * switches to (same rule as describing: never another provider), else null (the screen tools aren't offered).
 */
export function screenModel(models: ModelInfo[], model: string): ModelInfo | null {
  const chosen = models.find((m) => m.id === model);
  return chosen?.vision ? chosen : imageDescriber(models, model);
}

/** A short name for the describer, shown with the image ("Described by Qwen3.8 27B"). */
export const describerName = (m: ModelInfo) => modelCard(m)?.title ?? modelName(m.id);

/** Describes one image with `describer`; throws a user-facing Error when it fails. */
export async function describeImage(dataUrl: string, describer: ModelInfo, signal: AbortSignal): Promise<string> {
  let text = "";
  let failed: string | null = null;
  try {
    await streamCompletion(
      {
        model: describer.id,
        messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: dataUrl } }, { type: "text", text: PROMPT }] }],
        max_tokens: 1500,
        temperature: 0.2,
        chat_template_kwargs: { enable_thinking: false },
      },
      { onDelta: (d) => (text += d), onFinish: () => {} },
      signal,
    );
  } catch (e) {
    if (signal.aborted) throw e;
    failed = e instanceof Error ? e.message : String(e);
  }
  text = text.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  if (failed || !text) throw new Error(`Couldn't read the image with ${describerName(describer)}: ${failed ?? "it returned nothing"}. Try again, or pick a model that reads images.`);
  return text;
}

/** The images among `attachments` described for a model that can't see; already-described ones are kept. */
export async function describeAttachments(attachments: Attachment[], describer: ModelInfo, signal: AbortSignal): Promise<Attachment[]> {
  return Promise.all(
    attachments.map(async (a) =>
      a.kind !== "image" || !a.dataUrl || a.description
        ? a
        : { ...a, description: await describeImage(a.dataUrl, describer, signal), describedBy: describerName(describer) },
    ),
  );
}
