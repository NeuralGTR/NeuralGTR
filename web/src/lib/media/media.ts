/**
 * Image and video generation with the user's own provider keys (docs/product/web.md#image-and-video-generation):
 * which providers offer it, the model and list price each one uses, the limits, and the `generate_image` /
 * `generate_video` tools that chats and NeuralGTR Code offer. Shared by the browser, the agent host and the server
 * route (app/api/media), which does the calls (lib/server/media.ts).
 *
 * Only providers whose API has it are listed; a connection of another kind (Anthropic, DeepSeek, a custom endpoint)
 * never offers the tools. Prices are list prices checked on 2026-11-27 and only an estimate: the provider bills
 * what it bills.
 */

import type { ProviderKind } from "@/lib/models/providers";
import { translator } from "@/lib/i18n/core";

export type MediaKind = "image" | "video";

export interface MediaOffer {
  model: string;
  /** US dollars per image, or per second of video. */
  price: number;
}

/**
 * What each provider offers. OpenAI shut down its video API (Sora) on 2026-09-24, so it offers images only.
 * Sources: OpenAI's price calculator (gpt-image-2, medium quality, 1024x1024), x.ai/api/imagine (grok-imagine-image,
 * grok-imagine-video at 720p), Google's Gemini API pricing (Imagen 4 Standard, Veo 3.1 Fast at 720p).
 */
export const MEDIA_OFFERS: Partial<Record<ProviderKind, Partial<Record<MediaKind, MediaOffer>>>> = {
  openai: { image: { model: "gpt-image-2", price: 0.053 } },
  xai: { image: { model: "grok-imagine-image", price: 0.02 }, video: { model: "grok-imagine-video", price: 0.05 } },
  gemini: { image: { model: "imagen-4.0-generate-001", price: 0.04 }, video: { model: "veo-3.1-fast-generate-preview", price: 0.1 } },
};

/**
 * The caps (AGENTS.md: every paid service gets one). One image or video per call; a video at most 8 seconds; and per
 * account (or, for guests, per network) and day, at most this many of each, counted by the server
 * (lib/server/media.ts). The worst day at these prices: 50 × $0.053 + 10 × 8 s × $0.10 ≈ $10.65.
 */
export const MEDIA_LIMITS = { prompt: 4000, videoSeconds: 8, perDay: { image: 50, video: 10 } } as const;

export const ASPECTS = ["1:1", "16:9", "9:16"] as const;
export type Aspect = (typeof ASPECTS)[number];

export const offerFor = (kind: ProviderKind, media: MediaKind): MediaOffer | null => MEDIA_OFFERS[kind]?.[media] ?? null;

/** What a call costs at list price: one image, or `seconds` of video. */
export const mediaCost = (offer: MediaOffer, media: MediaKind, seconds = 0) => Math.round((media === "image" ? offer.price : offer.price * seconds) * 1000) / 1000;

/**
 * The connection to generate with: the one asked for when it offers this kind, else the first that does. Null when
 * none does (the tools aren't offered then).
 */
export function pickConnection<C extends { id: string; kind: ProviderKind }>(conns: readonly C[], media: MediaKind, preferred?: string | null): C | null {
  const offering = conns.filter((c) => offerFor(c.kind, media));
  return offering.find((c) => c.id === preferred) ?? offering[0] ?? null;
}

/** The kinds the user's connections can make, from the model list (each external model names its connection). */
export function mediaKinds(models: readonly { provider?: { kind: ProviderKind } }[]): MediaKind[] {
  const kinds = new Set(models.flatMap((m) => (m.provider ? [m.provider.kind] : [])));
  return (["image", "video"] as const).filter((media) => [...kinds].some((k) => offerFor(k, media)));
}

/** A video's length as the provider takes it: Veo only makes 4, 6 or 8 seconds; xAI 1 to 15. Capped at the limit. */
export function videoSeconds(kind: ProviderKind, asked: unknown): number {
  const n = typeof asked === "number" && Number.isFinite(asked) ? asked : Number(asked) || 6;
  const capped = Math.min(Math.max(Math.round(n), 1), MEDIA_LIMITS.videoSeconds);
  if (kind === "gemini") return capped <= 5 ? 4 : capped <= 7 ? 6 : 8;
  return capped;
}

export const aspectOf = (v: unknown): Aspect => (ASPECTS as readonly string[]).includes(String(v)) ? (v as Aspect) : "1:1";

const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif", "video/mp4": "mp4" };

/**
 * Where NeuralGTR Code saves what it made: the path asked for (its extension set to the file's real type), else
 * `media/<words of the prompt>-<4 letters>.<ext>`.
 */
export function mediaPath(asked: unknown, prompt: string, mime: string, tag: string): string {
  const ext = EXT[mime] ?? "bin";
  const want = typeof asked === "string" ? asked.trim().replace(/\\/g, "/") : "";
  if (want) return /\.[a-z0-9]{1,5}$/i.test(want) ? want.replace(/\.[a-z0-9]{1,5}$/i, `.${ext}`) : `${want}.${ext}`;
  const slug = prompt.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ").slice(0, 5).join("-").slice(0, 40) || "made";
  return `media/${slug}-${tag}.${ext}`;
}

export const MEDIA_TOOL_NAMES = ["generate_image", "generate_video"] as const;
export type MediaToolName = (typeof MEDIA_TOOL_NAMES)[number];
export const isMediaTool = (name: string): name is MediaToolName => (MEDIA_TOOL_NAMES as readonly string[]).includes(name);
export const mediaKindOf = (name: MediaToolName): MediaKind => (name === "generate_image" ? "image" : "video");

const prompt = { type: "string", description: "What to make, in detail: subject, setting, style, light, composition. In English works best." };
const aspect = { type: "string", enum: [...ASPECTS], description: "Shape: 1:1 square (default), 16:9 wide, 9:16 tall" };

/** The tools (OpenAI format), offered only when a connection offers that kind (see `mediaToolSpecs`). */
const SPECS: Record<MediaToolName, unknown> = {
  generate_image: {
    type: "function",
    function: {
      name: "generate_image",
      description: "Make a picture from a description with the user's own image provider. It costs the user money (a few cents), so make one only when they ask for a picture, not to illustrate an answer.",
      parameters: { type: "object", properties: { prompt, aspect }, required: ["prompt"] },
    },
  },
  generate_video: {
    type: "function",
    function: {
      name: "generate_video",
      description: `Make a short video clip from a description with the user's own video provider. It costs the user money (cents per second) and takes a minute or more, so make one only when they ask for a video. At most ${MEDIA_LIMITS.videoSeconds} seconds.`,
      parameters: {
        type: "object",
        properties: { prompt, aspect, seconds: { type: "integer", minimum: 1, maximum: MEDIA_LIMITS.videoSeconds, description: "Length in seconds (default 6)" } },
        required: ["prompt"],
      },
    },
  },
};

/** The media tools for the kinds the user's providers make (`mediaKinds`). */
export const mediaToolSpecs = (kinds: readonly MediaKind[]): unknown[] => MEDIA_TOOL_NAMES.filter((n) => kinds.includes(mediaKindOf(n))).map((n) => SPECS[n]);

export function describeMediaCall(name: MediaToolName, args: Record<string, unknown>, running = false): string {
  const t = translator("chat");
  const what = String(args.prompt ?? "").replace(/\s+/g, " ").trim();
  const short = what.length > 60 ? `${what.slice(0, 59)}…` : what;
  const kind = name === "generate_image" ? "image" : "video";
  return short ? t("media.callWith", { kind, running: String(running), prompt: short }) : t("media.call", { kind, running: String(running) });
}

/** What the server route answers (app/api/media). */
export type MediaReply =
  | { status: "done"; mime: string; data: string; provider: string; model: string; cost: number }
  /** `connection`: the connection that makes it, to ask about the job again. */
  | { status: "running"; job: string; connection: string; provider: string; model: string; cost: number }
  | { status: "error"; error: string };

/** What a made picture or video is called when it is saved: the words of its line ("Made a picture: a red fox"). */
export function mediaFileName(line: string, kind: MediaKind, url: string): string {
  const words = line.replace(/^[^:：]*[:：]\s*/, "").replace(/[^\p{L}\p{N}_ -]+/gu, "").trim().slice(0, 40).trim() || "made";
  return `${words}.${kind === "video" ? "mp4" : (EXT[url.slice(5, url.indexOf(";"))] ?? "png")}`;
}
