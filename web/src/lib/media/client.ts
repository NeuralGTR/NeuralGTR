import { providerHeaders } from "@/lib/models/device-providers";

import { aspectOf, mediaKindOf, type MediaReply, type MediaToolName } from "./media";
import { translator } from "@/lib/i18n/core";

/**
 * Runs a `generate_image` / `generate_video` call through our server (app/api/media): a picture in one request, a
 * video started there and asked about every few seconds until it is done. Used by chats (use-chat.ts) and by the
 * agent host (host.ts), which reach the server the same way the model requests do.
 */

export interface MadeMedia {
  mime: string;
  /** The file as base64. */
  data: string;
  provider: string;
  model: string;
  /** Estimated US dollars at list price (lib/media/media.ts). */
  cost: number;
}

const POLL_MS = 5000;
/** A video still not done after this long is given up on (the provider may still bill it). */
const VIDEO_TIMEOUT_MS = 10 * 60_000;

async function ask(input: string, init: RequestInit, signal: AbortSignal): Promise<MediaReply> {
  const t = translator("chat");
  const res = await fetch(input, { ...init, signal, headers: { "Content-Type": "application/json", ...providerHeaders(), ...(init.headers as Record<string, string>) } });
  const body = (await res.json().catch(() => null)) as Partial<MediaReply> & { error?: unknown } | null;
  if (body?.status === "done" || body?.status === "running" || body?.status === "error") return body as MediaReply;
  // Another route's error shape (sign-in, a rate limit): `{ error }`.
  return { status: "error", error: typeof body?.error === "string" ? body.error : t("media.serverAnswered", { status: String(res.status) }) };
}

const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(t), reject(new Error(translator("chat")("media.stopped")))), { once: true });
  });

/** `connection`: the provider to prefer (the chat's own, when it makes media). Throws with a plain message on failure. */
export async function generateMedia(name: MediaToolName, args: Record<string, unknown>, opts: { connection?: string | null; signal: AbortSignal }): Promise<MadeMedia> {
  const kind = mediaKindOf(name);
  const body = { kind, prompt: String(args.prompt ?? ""), aspect: aspectOf(args.aspect), seconds: args.seconds, connection: opts.connection ?? undefined };
  let r = await ask("/api/media", { method: "POST", body: JSON.stringify(body) }, opts.signal);
  const cost = r.status === "error" ? 0 : r.cost;
  const until = Date.now() + VIDEO_TIMEOUT_MS;
  while (r.status === "running") {
    if (Date.now() > until) throw new Error(translator("chat")("media.timedOut", { minutes: VIDEO_TIMEOUT_MS / 60_000, provider: r.provider }));
    await wait(POLL_MS, opts.signal);
    r = await ask(`/api/media?${new URLSearchParams({ connection: r.connection, job: r.job })}`, { method: "GET" }, opts.signal);
  }
  if (r.status === "error") throw new Error(r.error);
  return { mime: r.mime, data: r.data, provider: r.provider, model: r.model, cost };
}

/** What the model reads back: what was made, by whom, and roughly what it cost. Never the file itself. */
export const madeNote = (name: MediaToolName, m: MadeMedia, where: string) =>
  `${name === "generate_image" ? "Made the picture" : "Made the video"} with ${m.provider} (${m.model}, about $${m.cost.toFixed(m.cost < 0.1 ? 3 : 2)}). ${where}`;
