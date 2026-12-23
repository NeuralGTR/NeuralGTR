import "server-only";

import { MEDIA_LIMITS, type Aspect, type MediaKind, type MediaOffer } from "@/lib/media/media";
import type { ResolvedConnection } from "@/lib/models/providers";

import { checkEndpoint, guardedFetch } from "./providers/endpoint";
import { relayJson } from "./providers/relay";
import { translator } from "@/lib/i18n/core";

const errorText = translator("errors");

/**
 * Image and video generation against the user's own provider (lib/media/media.ts,
 * docs/product/web.md#image-and-video-generation). Every request goes through the provider SSRF guard; a video's
 * download link (a URL the provider hands back) is checked the same way at each hop, and the key is only sent to
 * the provider's own host. Nothing asked or made is stored on the server.
 */

export class MediaError extends Error {}

/** A finished file: its type and bytes as base64. */
export interface MediaFile {
  mime: string;
  data: string;
}

/** The largest video the server passes on (an 8-second 720p clip is a few MB). */
const MAX_VIDEO_BYTES = 60_000_000;
const MAX_IMAGE_BYTES = 20_000_000;

const json = { "Content-Type": "application/json" };
const bearer = (c: ResolvedConnection) => ({ ...c.headers, ...json, Authorization: `Bearer ${c.key}` });
const google = (c: ResolvedConnection) => ({ ...c.headers, ...json, "x-goog-api-key": c.key });
const trim = (u: string) => u.replace(/\/+$/, "");
/** Gemini's own API (the connection's base URL is its OpenAI-compatible one). */
const geminiBase = (c: ResolvedConnection) => trim(c.baseUrl).replace(/\/openai$/, "");

/** The provider's own error text, or the status. */
async function failure(res: Response, label: string): Promise<MediaError> {
  const body = (await res.json().catch(() => null)) as { error?: { message?: unknown } | string; message?: unknown } | null;
  const text = typeof body?.error === "string" ? body.error : body?.error?.message ?? body?.message;
  return new MediaError(typeof text === "string" && text ? `${label}: ${text.slice(0, 400)}` : errorText("media.requestFailed", { provider: label, status: String(res.status) }));
}

async function call(c: ResolvedConnection, url: string, init: RequestInit, signal: AbortSignal): Promise<Record<string, unknown>> {
  const res = await guardedFetch(url, { ...init, signal });
  if (!res.ok) throw await failure(res, c.label);
  return (await res.json()) as Record<string, unknown>;
}

/** The type of an image from its first bytes (providers don't all say). */
export function sniffImage(base64: string): string {
  const head = Buffer.from(base64.slice(0, 24), "base64");
  if (head[0] === 0x89 && head[1] === 0x50) return "image/png";
  if (head[0] === 0xff && head[1] === 0xd8) return "image/jpeg";
  if (head.subarray(0, 4).toString() === "RIFF" && head.subarray(8, 12).toString() === "WEBP") return "image/webp";
  if (head.subarray(0, 3).toString() === "GIF") return "image/gif";
  return "image/png";
}

const OPENAI_SIZE: Record<Aspect, string> = { "1:1": "1024x1024", "16:9": "1536x1024", "9:16": "1024x1536" };

/** The account's connection in NeuralGTR Desktop: the service makes the call with the key (providers/relay.ts). */
async function viaRelay<T>(req: Parameters<typeof relayJson>[0], signal: AbortSignal): Promise<T> {
  try {
    return await relayJson<T>(req, signal);
  } catch (e) {
    if (signal.aborted) throw e;
    throw new MediaError(e instanceof Error ? e.message : String(e));
  }
}

export async function generateImage(c: ResolvedConnection, offer: MediaOffer, prompt: string, aspect: Aspect, signal: AbortSignal): Promise<MediaFile> {
  if (c.where === "relay") return (await viaRelay<{ file: MediaFile }>({ op: "image", id: c.id, prompt, aspect }, signal)).file;
  let data: unknown;
  if (c.kind === "gemini") {
    const r = await call(
      c,
      `${geminiBase(c)}/models/${offer.model}:predict`,
      { method: "POST", headers: google(c), body: JSON.stringify({ instances: [{ prompt }], parameters: { sampleCount: 1, aspectRatio: aspect } }) },
      signal,
    );
    data = (r.predictions as { bytesBase64Encoded?: unknown }[] | undefined)?.[0]?.bytesBase64Encoded;
  } else {
    const extra = c.kind === "openai" ? { size: OPENAI_SIZE[aspect], quality: "medium" } : { response_format: "b64_json", aspect_ratio: aspect };
    const r = await call(c, `${trim(c.baseUrl)}/images/generations`, { method: "POST", headers: bearer(c), body: JSON.stringify({ model: offer.model, prompt, n: 1, ...extra }) }, signal);
    data = (r.data as { b64_json?: unknown }[] | undefined)?.[0]?.b64_json;
  }
  // A provider that declines a prompt answers with no picture rather than an error.
  if (typeof data !== "string" || !data) throw new MediaError(errorText("media.noPicture", { provider: c.label }));
  if (data.length * 0.75 > MAX_IMAGE_BYTES) throw new MediaError(errorText("media.pictureTooLarge", { provider: c.label }));
  return { mime: sniffImage(data), data };
}

/** A running video, as the browser holds it between polls: whose it is and the provider's own id for it. */
const XAI_ID = /^[\w-]{1,200}$/;
const GEMINI_OP = /^models\/[\w.-]{1,100}\/operations\/[\w-]{1,200}$/;

export async function startVideo(c: ResolvedConnection, offer: MediaOffer, prompt: string, aspect: Aspect, seconds: number, signal: AbortSignal): Promise<string> {
  if (c.where === "relay") return (await viaRelay<{ job: string }>({ op: "video", id: c.id, prompt, aspect, seconds }, signal)).job;
  if (c.kind === "gemini") {
    // Veo makes wide or tall clips only: a square ask becomes wide.
    const parameters = { aspectRatio: aspect === "9:16" ? "9:16" : "16:9", durationSeconds: seconds, resolution: "720p" };
    const r = await call(c, `${geminiBase(c)}/models/${offer.model}:predictLongRunning`, { method: "POST", headers: google(c), body: JSON.stringify({ instances: [{ prompt }], parameters }) }, signal);
    if (typeof r.name !== "string" || !GEMINI_OP.test(r.name)) throw new MediaError(errorText("media.notStarted", { provider: c.label }));
    return r.name;
  }
  const r = await call(
    c,
    `${trim(c.baseUrl)}/videos/generations`,
    { method: "POST", headers: bearer(c), body: JSON.stringify({ model: offer.model, prompt, duration: seconds, aspect_ratio: aspect, resolution: "720p" }) },
    signal,
  );
  if (typeof r.request_id !== "string" || !XAI_ID.test(r.request_id)) throw new MediaError(errorText("media.notStarted", { provider: c.label }));
  return r.request_id;
}

/** Where a video stands: still running, failed (thrown), or done with its file. */
export async function pollVideo(c: ResolvedConnection, job: string, signal: AbortSignal): Promise<MediaFile | null> {
  if (c.where === "relay") return (await viaRelay<{ file: MediaFile | null }>({ op: "poll", id: c.id, job }, signal)).file;
  if (c.kind === "gemini") {
    if (!GEMINI_OP.test(job)) throw new MediaError("That isn't a video this server started.");
    const r = await call(c, `${geminiBase(c)}/${job}`, { headers: google(c) }, signal);
    if (!r.done) return null;
    const err = r.error as { message?: unknown } | undefined;
    if (err) throw new MediaError(typeof err.message === "string" ? `${c.label}: ${err.message}` : errorText("media.videoFailed", { provider: c.label, why: "failed" }));
    const res = r.response as { generateVideoResponse?: { generatedSamples?: { video?: { uri?: unknown } }[] } } | undefined;
    const uri = res?.generateVideoResponse?.generatedSamples?.[0]?.video?.uri;
    if (typeof uri !== "string") throw new MediaError(errorText("media.noVideo", { provider: c.label }));
    return download(c, uri, google(c), signal);
  }
  if (!XAI_ID.test(job)) throw new MediaError("That isn't a video this server started.");
  const r = await call(c, `${trim(c.baseUrl)}/videos/${job}`, { headers: bearer(c) }, signal);
  const url = (r.video as { url?: unknown } | undefined)?.url;
  if (typeof url === "string") return download(c, url, {}, signal);
  if (typeof r.status === "string" && ["failed", "expired", "error"].includes(r.status)) throw new MediaError(errorText("media.videoFailed", { provider: c.label, why: r.status === "expired" ? "expired" : "failed" }));
  return null;
}

/**
 * Fetches a finished video. Redirects (Google's file links lead to storage) are followed by hand, each hop checked by
 * the guard, and the provider's key goes only to the provider's own host.
 */
async function download(c: ResolvedConnection, first: string, auth: Record<string, string>, signal: AbortSignal): Promise<MediaFile> {
  const home = new URL(c.baseUrl).host;
  let url = first;
  for (let hop = 0; hop < 4; hop++) {
    const target = await checkEndpoint(url);
    const res = await fetch(target, { headers: target.host === home ? auth : {}, redirect: "manual", signal });
    const next = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && next) {
      await res.body?.cancel();
      url = new URL(next, target).toString();
      continue;
    }
    if (!res.ok) throw await failure(res, c.label);
    if (Number(res.headers.get("content-length") ?? 0) > MAX_VIDEO_BYTES) throw new MediaError(errorText("media.videoTooLarge"));
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > MAX_VIDEO_BYTES) throw new MediaError(errorText("media.videoTooLarge"));
    return { mime: "video/mp4", data: bytes.toString("base64") };
  }
  throw new MediaError(`${c.label}'s video link redirected too many times.`);
}

/**
 * The daily cap (MEDIA_LIMITS.perDay): counted per account, or per network for guests, in this server's memory (a
 * restart forgets it; the provider still bills, so this is a guard against a loop, not an allowance).
 */
const counts = new Map<string, number>();

/** Takes one from today's count, or says why not. */
export function claimMedia(who: string, media: MediaKind): string | null {
  const day = new Date().toISOString().slice(0, 10);
  const key = `${day}|${media}|${who}`;
  const used = counts.get(key) ?? 0;
  const limit = MEDIA_LIMITS.perDay[media];
  if (used >= limit) return `You've made today's ${limit} ${media === "image" ? "pictures" : "videos"}. The limit resets at midnight UTC.`;
  counts.set(key, used + 1);
  // Yesterday's counts go.
  if (counts.size > 10_000) for (const k of counts.keys()) if (!k.startsWith(day)) counts.delete(k);
  return null;
}

/** Gives a claim back when the provider refused before making anything. */
export function returnMedia(who: string, media: MediaKind): void {
  const key = `${new Date().toISOString().slice(0, 10)}|${media}|${who}`;
  const used = counts.get(key) ?? 0;
  if (used > 0) counts.set(key, used - 1);
}
