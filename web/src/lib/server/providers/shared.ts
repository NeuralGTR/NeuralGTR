import "server-only";

import type { ModelPricing } from "@/lib/models/catalog";
import type { ResolvedConnection } from "@/lib/models/providers";

/** An OpenAI-style chat request as the app sends it (lib/chat/api-client.ts). */
export interface ChatBody {
  model?: string;
  messages: OpenAIMessage[];
  stream?: boolean;
  max_tokens?: number;
  tools?: { type: "function"; function: { name: string; description?: string; parameters?: Record<string, unknown> } }[];
  chat_template_kwargs?: { enable_thinking?: boolean };
  /** How hard a reasoning model thinks: low, medium, high (and xhigh, max where the provider has them). */
  reasoning_effort?: string;
  /**
   * NeuralGTR extension for external models: raw request fields from the model's options in
   * Settings, merged into the provider's request last (the user's own call). Never sent to our own model servers.
   */
  provider_options?: Record<string, unknown>;
  [key: string]: unknown;
}

export type OpenAIPart = { type: "text"; text?: string } | { type: "image_url"; image_url?: { url?: string } } | { type: string; [key: string]: unknown };

export interface OpenAIMessage {
  role: string;
  content: string | OpenAIPart[] | null;
  /** `extra_content`: a provider's own addition to a call, given back with it (kept-reasoning.ts). */
  tool_calls?: { id: string; type?: string; function: { name: string; arguments: string }; extra_content?: unknown }[];
  tool_call_id?: string;
  /** Assistant only: the reasoning that led to its tool calls, as text (lib/agent/loop.ts) or as OpenRouter signed it. */
  reasoning_content?: string;
  reasoning_details?: unknown[];
}

/**
 * Connections that take a video as an OpenAI-style `video_url` part, the way our own servers do: OpenRouter and any
 * OpenAI-compatible endpoint (llama-server, vLLM, a local host). The others either have no video models or want
 * their own format (Gemini's native API), so video never goes to them (docs/product/web.md#video).
 */
export const takesVideo = (kind: string) => kind === "openrouter" || kind === "custom";

export interface ListedModel {
  id: string;
  context_length?: number;
  vision: boolean;
  /** Watches videos, sent as OpenAI-style `video_url` parts; only on connections that take them (`takesVideo`). */
  video?: boolean;
  /** From the model catalog (lib/models/catalog.ts): the longest reply, and US dollars per million tokens. */
  max_output?: number;
  pricing?: ModelPricing;
  /** From the model catalog: false when the model can't call tools (it gets none, and Auto search searches for it). */
  tools?: false;
}

/**
 * A provider's error as our own JSON error, named after the connection. 404 and 429 keep their status; any other
 * refusal of the request (a rejected key, no credit left, a bad request) becomes 400, which the page shows at once
 * (our 401 means "sign in to NeuralGTR", and a 502 would be tried again: lib/chat/api-client.ts#retries). The
 * provider being down or slow (5xx, 408) becomes 502, which is tried again. How long to wait (`headers`) is passed on: a
 * limit that says when to come back is waited for, one that doesn't is a quota. A web page in place of an error (a
 * proxy's) is left out.
 */
export function providerError(conn: Pick<ResolvedConnection, "label">, status: number, body: string, headers?: Pick<Headers, "get">): Response {
  let message = /^\s*<(?:!doctype|html|\?xml|head|body)\b/i.test(body) ? "" : body.trim();
  try {
    const json = JSON.parse(message) as { error?: { message?: string } | string; message?: string };
    message = (typeof json.error === "string" ? json.error : json.error?.message) ?? json.message ?? message;
  } catch {
    // Not JSON: use the text.
  }
  if (status === 401 || status === 403) message = `${conn.label} didn't accept the API key${message ? `: ${message}` : "."} Check it in Settings → Models.`;
  else message = `${conn.label}: ${message.slice(0, 500) || `error ${status}`}`;
  const ours = status === 404 || status === 429 ? status : status >= 400 && status < 500 && status !== 408 ? 400 : 502;
  const wait = headers?.get("Retry-After");
  return Response.json({ error: message }, { status: ours, ...(wait ? { headers: { "Retry-After": wait } } : {}) });
}

/** Fields of `provider_options` that would change what is being asked, not how. */
const PROTECTED = new Set(["model", "messages", "stream", "system", "tools"]);

export function mergeOptions<T extends Record<string, unknown>>(payload: T, options: unknown): T {
  if (!options || typeof options !== "object" || Array.isArray(options)) return payload;
  const out: Record<string, unknown> = { ...payload };
  for (const [k, v] of Object.entries(options as Record<string, unknown>)) {
    if (PROTECTED.has(k)) continue;
    if (v === null) delete out[k];
    else out[k] = v;
  }
  return out as T;
}

export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
