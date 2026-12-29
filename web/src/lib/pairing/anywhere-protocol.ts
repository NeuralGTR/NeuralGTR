/**
 * What a browser and a computer say to each other for Local Anywhere (docs/product/local-anywhere.md#how-it-works): a
 * few of the app's own model requests, carried over the pairing's end-to-end encrypted channel (channel.ts) to the
 * computer's own web server, so a chat with the computer's model works as it does there (streaming, search, replies
 * that run on). Both sides use this file; `forwardable` is the computer's check, and everything it doesn't list is
 * refused: the model must be a local one the computer offers, and only known fields are passed on.
 */

import type { OfferedModel } from "@/lib/models/anywhere";

import { parseGuestOffer, type GuestOffer } from "./guests";

export type Method = "GET" | "POST" | "DELETE";

/** Browser -> computer. */
export type Ask = { t: "req"; id: number; method: Method; path: string; body?: unknown } | { t: "cancel"; id: number };

/** Computer -> browser, several in one message. `s` counts a reply's pieces, so a lost one is noticed. */
export type Answer =
  /** It arrived; the reply's head follows once the model server answers. */
  | { t: "got"; id: number }
  | { t: "head"; id: number; status: number; type: string; retryAfter?: string }
  | { t: "data"; id: number; s: number; text: string }
  | { t: "end"; id: number; s: number }
  /** The computer's own server broke off; the browser asks again (lib/chat/api-client.ts). */
  | { t: "lost"; id: number };

/** The answer to `GET /models`. */
export interface Offer {
  name: string;
  platform: string;
  models: OfferedModel[];
  /** Present when this device is a guest of the computer's owner (docs/product/local-anywhere.md#sharing-with-other-people). */
  guest?: GuestOffer;
}

/** Requests one browser may have open at once: a few chats and their titles. */
export const MAX_OPEN = 8;

export const MODELS_PATH = "/models";
const REPLY = /^\/api\/chat\/replies\/([A-Za-z0-9-]{16,64})(\?from=\d{1,12})?$/;

/** The fields of each model request that are passed on. Left out on purpose: `provider_options`, which could name another model or a file. */
const FIELDS: Record<string, readonly string[]> = {
  "/api/chat": [
    "messages",
    "temperature",
    "top_p",
    "reasoning_effort",
    "max_tokens",
    "stream",
    "stream_options",
    "read_links",
    "web_search",
    "chat_template_kwargs",
    "tools",
    "tool_choice",
    "reply_id",
    "store",
  ],
  "/api/title": ["user", "reply"],
  "/api/summary": ["prompt"],
  "/api/memory": ["message", "known", "reply"],
  "/api/skill-draft": ["request", "where", "current"],
};

export type Forward = { ok: true; method: Method; path: string; body?: Record<string, unknown>; reply?: string } | { ok: false; status: number; error: string };

const refuse = (status: number, error: string): Forward => ({ ok: false, status, error });
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** A message's content: text, and pictures or videos only as data, since a model server would fetch an address. */
function contentOk(c: unknown): boolean {
  if (c === null || c === undefined || typeof c === "string") return true;
  if (!Array.isArray(c)) return false;
  return c.every((p) => {
    if (!object(p)) return false;
    if (p.type === "text") return typeof p.text === "string";
    const media = p.type === "image_url" ? p.image_url : p.type === "video_url" ? p.video_url : null;
    return object(media) && typeof media.url === "string" && media.url.startsWith("data:");
  });
}

/**
 * What the computer sends on for a browser's request, or why it won't. `models` maps the local models it offers to
 * their ids on its own server; `replies` are the background replies this browser started.
 */
export function forwardable(a: Extract<Ask, { t: "req" }>, models: ReadonlyMap<string, string>, replies: ReadonlySet<string>): Forward {
  const reply = REPLY.exec(a.path);
  if (reply) {
    if (!replies.has(reply[1])) return refuse(404, "This reply is no longer available.");
    if (a.method === "POST") {
      const text = object(a.body) ? a.body.text : null;
      return typeof text === "string" && !reply[2] ? { ok: true, method: "POST", path: a.path, body: { text } } : refuse(400, "text is required");
    }
    return { ok: true, method: a.method, path: a.path };
  }
  const fields = Object.hasOwn(FIELDS, a.path) ? FIELDS[a.path] : null;
  if (!fields || a.method !== "POST") return refuse(403, "This computer only shares its local models.");
  if (!object(a.body)) return refuse(400, "Not a request.");
  const model = typeof a.body.model === "string" ? models.get(a.body.model) : undefined;
  if (!model) return refuse(404, "That model isn't on this computer any more. Pick another one.");
  const body: Record<string, unknown> = { model };
  for (const f of fields) if (a.body[f] !== undefined) body[f] = a.body[f];
  if (a.path !== "/api/chat") return { ok: true, method: "POST", path: a.path, body };
  if (!Array.isArray(body.messages) || !body.messages.every((m) => object(m) && typeof m.role === "string" && contentOk(m.content))) return refuse(400, "messages are required");
  return { ok: true, method: "POST", path: a.path, body, ...(typeof body.reply_id === "string" ? { reply: body.reply_id } : {}) };
}

const id = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;

/** A message from the browser, or null when it isn't one. */
export function parseAsk(text: string): Ask | null {
  let m: unknown;
  try {
    m = JSON.parse(text);
  } catch {
    return null;
  }
  if (!object(m) || !id(m.id)) return null;
  if (m.t === "cancel") return { t: "cancel", id: m.id };
  if (m.t !== "req" || typeof m.path !== "string" || m.path.length > 200) return null;
  if (m.method !== "GET" && m.method !== "POST" && m.method !== "DELETE") return null;
  return { t: "req", id: m.id, method: m.method, path: m.path, body: m.body };
}

/** The computer's answers in one message; empty when it isn't one. */
export function parseAnswers(text: string): Answer[] {
  try {
    const m = JSON.parse(text) as unknown;
    return Array.isArray(m) ? (m.filter((x) => object(x) && id(x.id)) as unknown as Answer[]) : [];
  } catch {
    return [];
  }
}

/** The computer's offer, checked, or null. */
export function parseOffer(v: unknown): Offer | null {
  if (!object(v) || typeof v.name !== "string" || typeof v.platform !== "string" || !Array.isArray(v.models)) return null;
  const models = v.models.filter((m): m is OfferedModel & Record<string, unknown> => object(m) && typeof m.id === "string" && m.id.length > 0 && m.id.length <= 200);
  const guest = parseGuestOffer(v.guest);
  return {
    name: v.name.trim().slice(0, 40) || "Computer",
    platform: v.platform,
    models: models.slice(0, 50).map((m) => ({
      id: m.id,
      ...(typeof m.context_length === "number" ? { context_length: m.context_length } : {}),
      ...(m.vision === true ? { vision: true } : {}),
      ...(m.video === true ? { video: true } : {}),
    })),
    ...(guest ? { guest } : {}),
  };
}
