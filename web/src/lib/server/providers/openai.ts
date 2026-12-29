import "server-only";

import { createHash } from "node:crypto";

import type { ResolvedConnection } from "@/lib/models/providers";

import { guardedFetch } from "./endpoint";
import { ExtrasCollector, hasReasoning, restoreExtras, takesReasoning, withoutReasoning } from "./kept-reasoning";
import { NOT_HERE, responsesChat } from "./responses";
import { mergeOptions, providerError, takesVideo, type ChatBody, type ListedModel, type OpenAIMessage } from "./shared";

/**
 * OpenAI-compatible providers: OpenAI itself, OpenRouter and any custom endpoint (vLLM, Ollama,
 * LM Studio, llama-server, a proxy). They take our requests almost as they are; what differs:
 * - OpenAI rejects fields it doesn't know (llama.cpp's sampler settings, `chat_template_kwargs`),
 *   so only standard fields go, and `max_tokens` is sent as `max_completion_tokens` (its reasoning
 *   models refuse the old name). A model that only takes the default sampling gets the request again
 *   without `temperature` and `top_p`.
 * - OpenRouter takes the common extra samplers too, turns reasoning on with `reasoning`, and streams
 *   it as `delta.reasoning`, renamed here to the `reasoning_content` the app reads.
 * - A custom endpoint gets everything, since it may be another llama-server.
 * - OpenAI caches long prompt prefixes by itself; a `prompt_cache_key` that stays the same for a whole
 *   conversation sends its requests to the same cache. It is a hash of what doesn't change between turns
 *   (model, tool names, the first user message), so it needs no conversation id and says nothing new.
 * - Claude on OpenRouter caches only when asked: a top-level `cache_control` puts the breakpoint on the
 *   last block and moves it forward as the conversation grows, the same prefix anthropic.ts caches.
 *   Other models on OpenRouter cache by themselves or not at all, so they get nothing.
 * - Reasoning between tool steps (kept-reasoning.ts): the text goes back as `reasoning_content` to the providers that
 *   take it, and what a provider signed (OpenRouter's `reasoning_details`, Gemini's `extra_content` on a call) goes back
 *   as it came. One that refuses it gets the request again without, and no reasoning for that model from then on.
 */

/** OpenRouter's Claude ids: `anthropic/claude-…`, or `~anthropic/…` for its "latest" aliases. */
const CLAUDE_ON_OPENROUTER = /^~?anthropic\//;

const STANDARD = [
  "messages",
  "stream",
  "stream_options",
  "temperature",
  "top_p",
  "max_tokens",
  "stop",
  "tools",
  "tool_choice",
  "parallel_tool_calls",
  "response_format",
  "frequency_penalty",
  "presence_penalty",
  "seed",
  "reasoning_effort",
];
const OPENROUTER_EXTRA = ["top_k", "min_p", "repetition_penalty"];
/**
 * What the newer OpenAI-compatible APIs all take. They are stricter than OpenAI about fields they
 * don't know, so each gets this core plus only what its own docs list.
 */
const CORE = ["messages", "stream", "stream_options", "temperature", "top_p", "max_tokens", "stop", "tools", "tool_choice", "response_format"];
const FIELDS: Partial<Record<ResolvedConnection["kind"], string[]>> = {
  openrouter: [...STANDARD, ...OPENROUTER_EXTRA],
  deepseek: [...CORE, "frequency_penalty", "presence_penalty"],
  gemini: [...CORE, "reasoning_effort", "seed"],
  xai: [...CORE, "seed"],
  // Mistral answers 422 to fields it doesn't list, `stream_options` among them (it sends usage by itself).
  mistral: [...CORE.filter((k) => k !== "stream_options"), "frequency_penalty", "presence_penalty", "parallel_tool_calls"],
  groq: [...CORE, "frequency_penalty", "presence_penalty", "seed", "parallel_tool_calls", "reasoning_effort"],
  cerebras: [...CORE, "seed", "parallel_tool_calls", "reasoning_effort"],
  together: [...CORE, "frequency_penalty", "presence_penalty", "seed"],
  fireworks: [...CORE, "frequency_penalty", "presence_penalty", "seed"],
  // The other hosts: the core every one of them takes, and nothing they might refuse.
  ...Object.fromEntries((["huggingface", "nvidia", "deepinfra", "moonshot", "qwen", "zai", "minimax", "cohere", "sambanova", "nebius", "hyperbolic", "novita", "featherless", "chutes", "siliconflow", "venice", "upstage", "ai21", "scaleway", "meta", "vercel"] as const).map((k) => [k, CORE])),
};

export function openaiPayload(conn: Pick<ResolvedConnection, "kind">, model: string, body: ChatBody): Record<string, unknown> {
  const fields = FIELDS[conn.kind] ?? STANDARD;
  const { provider_options: options, ...rest } = body;
  const out: Record<string, unknown> =
    conn.kind === "custom" ? { ...rest } : Object.fromEntries(fields.filter((k) => body[k] !== undefined).map((k) => [k, body[k]]));
  if (!takesReasoning(conn.kind)) out.messages = withoutReasoning(body.messages);
  out.model = model;
  if (!out.stream) delete out.stream_options;
  if (conn.kind === "openai") out.prompt_cache_key = cacheKey(model, body);
  if (conn.kind === "openai" && out.max_tokens !== undefined) {
    out.max_completion_tokens = out.max_tokens;
    delete out.max_tokens;
  }
  if (conn.kind === "openrouter") {
    if (CLAUDE_ON_OPENROUTER.test(model)) out.cache_control = { type: "ephemeral" };
    if (body.reasoning_effort) {
      out.reasoning = { effort: body.reasoning_effort };
      delete out.reasoning_effort;
    } else if (body.chat_template_kwargs?.enable_thinking) out.reasoning = { enabled: true };
  }
  return mergeOptions(out, options);
}

function cacheKey(model: string, body: ChatBody): string {
  const first = body.messages.find((m) => m.role === "user");
  const text = typeof first?.content === "string" ? first.content : JSON.stringify(first?.content ?? "");
  const tools = (body.tools ?? []).map((t) => t.function.name).join(",");
  return createHash("sha256").update(`${model}\n${tools}\n${text}`).digest("hex").slice(0, 32);
}

const headers = (conn: ResolvedConnection): Record<string, string> => ({
  ...(conn.key ? { Authorization: `Bearer ${conn.key}` } : {}),
  ...conn.headers,
  "Content-Type": "application/json",
});

/** Sampling fields some models refuse (OpenAI's reasoning models take only the defaults). */
const SAMPLING = ["temperature", "top_p", "frequency_penalty", "presence_penalty"];

/**
 * OpenAI's own endpoint goes through the Responses API (responses.ts), and back to Chat Completions when that API isn't
 * there for the model. Every other provider keeps Chat Completions.
 */
export const usesResponses = (conn: Pick<ResolvedConnection, "kind">) => conn.kind === "openai";

export async function openaiChat(conn: ResolvedConnection, model: string, body: ChatBody, signal: AbortSignal): Promise<Response> {
  if (usesResponses(conn)) {
    const res = await responsesChat(conn, model, body, signal, { cacheKey: cacheKey(model, body) });
    if (res !== NOT_HERE) return res;
  }
  let payload = openaiPayload(conn, model, body);
  const refuses = `${conn.baseUrl}|${model}`;
  if (REFUSES_REASONING.has(refuses)) payload.messages = withoutReasoning(body.messages);
  else payload.messages = restoreExtras(conn, model, payload.messages as OpenAIMessage[]);
  const send = () => guardedFetch(`${conn.baseUrl}/chat/completions`, { method: "POST", headers: headers(conn), body: JSON.stringify(payload), signal });
  let res = await send();
  if ((res.status === 400 || res.status === 422) && hasReasoning(payload.messages as OpenAIMessage[])) {
    const text = await res.text();
    if (!/reason|think|signature|extra|unknown|unrecogni|unexpected|not (?:permitted|allowed|supported)|unsupported|invalid (?:field|param)|template/i.test(text)) return providerError(conn, res.status, text);
    payload = { ...payload, messages: withoutReasoning(payload.messages as OpenAIMessage[]) };
    res = await send();
    // Only when that was the reason: a request refused for something else says nothing about reasoning.
    if (res.ok) REFUSES_REASONING.add(refuses);
  }
  if (res.status === 400 && SAMPLING.some((k) => k in payload)) {
    const text = await res.text();
    if (!/temperature|top_p|penalty|unsupported/i.test(text)) return providerError(conn, 400, text);
    payload = Object.fromEntries(Object.entries(payload).filter(([k]) => !SAMPLING.includes(k)));
    res = await send();
  }
  if (!res.ok || !res.body) return providerError(conn, res.status, await res.text(), res.headers);
  const type = res.headers.get("Content-Type") ?? (body.stream ? "text/event-stream" : "application/json");
  const extras = new ExtrasCollector();
  const stream = body.stream ? res.body.pipeThrough(readReply(extras, () => extras.keep(conn, model))) : res.body;
  return new Response(stream, { status: 200, headers: { "Content-Type": type } });
}

/** Endpoints and models that refused reasoning sent back to them, for as long as this process runs. */
const REFUSES_REASONING = new Set<string>();

/**
 * A reply's stream on its way to the page, line by line: `delta.reasoning` (OpenRouter) becomes
 * `delta.reasoning_content`, and what the provider wants back with its calls is collected into `extras`.
 */
export function readReply(extras: ExtrasCollector, end: () => void): TransformStream<Uint8Array, Uint8Array> {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let buffer = "";
  const fix = (line: string) => {
    const rename = line.includes('"reasoning"');
    if (!line.startsWith("data:") || !(rename || line.includes('"tool_calls"') || line.includes('"reasoning_details"'))) return line;
    try {
      const chunk = JSON.parse(line.slice(5)) as { choices?: { delta?: Record<string, unknown> }[] };
      for (const c of chunk.choices ?? []) {
        extras.add(c.delta);
        if (c.delta && typeof c.delta.reasoning === "string" && !c.delta.reasoning_content) {
          c.delta.reasoning_content = c.delta.reasoning;
          delete c.delta.reasoning;
        }
      }
      return rename ? `data: ${JSON.stringify(chunk)}` : line;
    } catch {
      return line;
    }
  };
  return new TransformStream({
    transform(bytes, controller) {
      buffer += decoder.decode(bytes, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      if (lines.length) controller.enqueue(encoder.encode(lines.map(fix).join("\n") + "\n"));
    },
    flush(controller) {
      if (buffer) controller.enqueue(encoder.encode(fix(buffer)));
      end();
    },
  });
}

/** Gemini's list has embedding, image, video and speech models too: keep the ones that chat. */
export const isGeminiChatModel = (id: string) => /gemini|gemma/.test(id) && !/(embedding|image|tts|live|native-audio|aqa)/.test(id);

/** The open-model hosts list speech, embedding, image, moderation and rerank models too: keep the ones that chat. */
const HOSTS = new Set<ResolvedConnection["kind"]>(["mistral", "groq", "cerebras", "together", "fireworks", "huggingface", "nvidia", "deepinfra", "sambanova", "nebius", "hyperbolic", "novita", "featherless", "chutes", "siliconflow", "venice", "scaleway"]);
export const isHostedChatModel = (id: string) => !/(embed|whisper|tts|playai|ocr|moderation|guard|rerank|flux|stable-diffusion|sdxl|image|transcri)/i.test(id);

/** OpenAI lists embedding, audio and image models too: keep the ones that chat. */
export const isOpenAIChatModel = (id: string) =>
  /^(gpt-|o\d|chatgpt-)/.test(id) && !/(audio|realtime|transcribe|tts|image|embedding|search|moderation|instruct)/.test(id);

interface UpstreamModel {
  id: string;
  context_length?: number;
  architecture?: { input_modalities?: string[] };
}

export async function openaiModels(conn: ResolvedConnection, signal: AbortSignal): Promise<ListedModel[]> {
  const res = await guardedFetch(`${conn.baseUrl}/models`, { headers: headers(conn), signal });
  if (!res.ok) throw new Error((await providerError(conn, res.status, await res.text()).json() as { error: string }).error);
  const data = ((await res.json()) as { data?: UpstreamModel[] }).data ?? [];
  return data
    .filter(
      (m) =>
        typeof m.id === "string" &&
        (conn.kind !== "openai" || isOpenAIChatModel(m.id)) &&
        (conn.kind !== "gemini" || isGeminiChatModel(m.id)) &&
        (!HOSTS.has(conn.kind) || isHostedChatModel(m.id)),
    )
    .map((m) => ({
      id: m.id,
      context_length: typeof m.context_length === "number" ? m.context_length : undefined,
      vision: m.architecture?.input_modalities?.includes("image") ?? (conn.kind === "openai" && /^(gpt-4o|gpt-4\.1|gpt-5|o\d)/.test(m.id)),
      ...(takesVideo(conn.kind) && m.architecture?.input_modalities?.includes("video") ? { video: true } : {}),
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * Starts a realtime voice call (docs/product/web.md#realtime-voice) on the user's own OpenAI key: the page's WebRTC
 * offer goes to OpenAI's `/realtime/calls` with the session settings, and the answer comes back for the page. The
 * key never reaches the browser; only the call's audio then flows between the browser and OpenAI.
 */
export async function openaiRealtimeCall(conn: ResolvedConnection, sdp: string, session: Record<string, unknown>, signal: AbortSignal): Promise<Response> {
  const form = new FormData();
  form.set("sdp", sdp);
  form.set("session", JSON.stringify(session));
  // FormData sets its own multipart Content-Type.
  const auth = headers(conn);
  delete auth["Content-Type"];
  const res = await guardedFetch(`${conn.baseUrl}/realtime/calls`, { method: "POST", headers: auth, body: form, signal });
  if (!res.ok) return providerError(conn, res.status, await res.text(), res.headers);
  return new Response(await res.text(), { headers: { "Content-Type": "application/sdp", "Cache-Control": "no-store" } });
}

/**
 * A secret for one realtime call from the native app's own process, which opens a WebSocket with it: the user's key stays
 * here. It is good for a minute.
 */
export async function openaiRealtimeSecret(conn: ResolvedConnection, session: Record<string, unknown>, signal: AbortSignal): Promise<Response> {
  const body = JSON.stringify({ expires_after: { anchor: "created_at", seconds: 60 }, session });
  const res = await guardedFetch(`${conn.baseUrl}/realtime/client_secrets`, { method: "POST", headers: headers(conn), body, signal });
  if (!res.ok) return providerError(conn, res.status, await res.text(), res.headers);
  const made = (await res.json().catch(() => null)) as { value?: unknown } | null;
  if (typeof made?.value !== "string") return providerError(conn, 502, "");
  return Response.json({ secret: made.value, model: session.model }, { headers: { "Cache-Control": "no-store" } });
}
