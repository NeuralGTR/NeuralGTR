/**
 * What the model reads for a message and its attachments: documents as <attachment> blocks, images as parts (or their
 * descriptions for a model that can't see), videos as parts or notes. Pure formatting, kept apart from reading files
 * (attachments.ts, which loads pdf.js and the browser's image APIs) so NeuralGTR Code's loop and ngtr can use it
 * without them.
 */

import type { Attachment, ChatMessage } from "@/types/chat";

/** What the model reads for code the app ran for it (the code tool). */
export function codeRunText(run: NonNullable<ChatMessage["codeRun"]>): string {
  // A tool result is just the output; the model knows it called the tool.
  if (run.toolCallId) return run.output || "(no output)";
  return `${run.ok ? "Output" : "Error"} of the Python code you wrote (run in the user's browser):\n\`\`\`\n${run.output || "(no output)"}\n\`\`\`\nUse this to answer the question. Do not run the same code again.`;
}

/** What the model reads for a message: attached documents first, then the user's text. Images are separate parts. */
export function messageText(m: Pick<ChatMessage, "content" | "attachments" | "codeRun">): string {
  if (m.codeRun) return codeRunText(m.codeRun);
  const docs = m.attachments?.filter(isDocument) ?? [];
  if (!docs.length) return m.content;
  const files = docs.map((a) => {
    const name = (a.path ?? a.name).replace(/"/g, "'");
    return `<attachment name="${name}">\n${a.text}${a.truncated ? "\n[truncated]" : ""}\n</attachment>`;
  });
  return [...files, m.content].filter(Boolean).join("\n\n");
}

/** Attachments the model reads as text (documents), as opposed to pictures and videos. */
/** Rough token estimate (~4 characters per token for English text). */
export const estimateTokens = (text: string) => Math.ceil(text.length / 4);

/** Longest side of an image sent to the model; larger ones are scaled down (smaller requests and storage). The web app,
 * the extension's side panel and `ngtr` all scale to it. */
export const MAX_IMAGE_SIDE = 1024;

export const isDocument = (a: Attachment) => a.kind !== "image" && a.kind !== "video";

export type ContentPart = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } } | { type: "video_url"; video_url: { url: string } };

/** What the model reads in place of a video it can't have: this model doesn't watch videos, or the clip isn't sent. */
function videoNote(a: Attachment, watches: boolean): string {
  const name = a.name.replace(/"/g, "'");
  const why = !watches
    ? "the model answering now can't watch videos"
    : a.dataUrl
      ? ""
      : "this video isn't sent this time (it is on another device, or the chat's newer videos fill the space)";
  return `<video name="${name}"${a.duration ? ` seconds="${a.duration}"` : ""}>(${why}; say so if the question needs it)</video>`;
}

/**
 * The OpenAI message content: a string, or text plus image and video parts when they are attached. For a model
 * that can't see (`vision: false`), images go as their descriptions (lib/chat/image-describe.ts) instead; a video
 * goes as a part only to a model that watches videos (`video: true`) and when `withVideos` put it back.
 */
export function messageContent(
  m: Pick<ChatMessage, "content" | "attachments" | "codeRun">,
  opts: { vision?: boolean; video?: boolean } = {},
): string | ContentPart[] {
  const text = messageText(m);
  const videos = m.attachments?.filter((a) => a.kind === "video") ?? [];
  const sent = opts.video ? videos.filter((a) => a.dataUrl) : [];
  const notes = videos.filter((a) => !sent.includes(a)).map((a) => videoNote(a, !!opts.video));
  const withNotes = [...notes, text].filter(Boolean).join("\n\n");
  const images = m.attachments?.filter((a) => a.kind === "image" && a.dataUrl) ?? [];
  if (!images.length && !sent.length) return withNotes;
  const videoParts = sent.map((a) => ({ type: "video_url" as const, video_url: { url: a.dataUrl! } }));
  if (!images.length) return [...videoParts, { type: "text" as const, text: withNotes }];
  if (opts.vision === false) {
    const described = images.map((a) => {
      const name = a.name.replace(/"/g, "'");
      return a.description
        ? `<image name="${name}" described_by="${a.describedBy ?? "a vision model"}">\n${a.description}\n</image>`
        : `<image name="${name}">(this model can't see images, and no description was made)</image>`;
    });
    return [...described, "The user attached the images above. You see a description of each, written by another model, not the picture itself.", withNotes].filter(Boolean).join("\n\n");
  }
  // Named in the message (lib/chat/image-mentions.ts): each picture goes with its name, so the model knows which is meant.
  const named = images.some((a) => m.content.includes(`@${a.name}`));
  const pictures = images.flatMap((a): ContentPart[] => [...(named ? [{ type: "text" as const, text: `@${a.name}:` }] : []), { type: "image_url", image_url: { url: a.dataUrl! } }]);
  return [...pictures, ...videoParts, { type: "text" as const, text: withNotes }];
}
