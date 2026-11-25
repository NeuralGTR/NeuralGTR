import "server-only";

import type { ResolvedConnection } from "@/lib/models/providers";

import { guardedFetch } from "./endpoint";
import { mergeOptions, providerError, type ChatBody, type ListedModel } from "./shared";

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
 */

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
};

export function openaiPayload(conn: Pick<ResolvedConnection, "kind">, model: string, body: ChatBody): Record<string, unknown> {
  const fields = FIELDS[conn.kind] ?? STANDARD;
  const { provider_options: options, ...rest } = body;
  const out: Record<string, unknown> =
    conn.kind === "custom" ? { ...rest } : Object.fromEntries(fields.filter((k) => body[k] !== undefined).map((k) => [k, body[k]]));
  out.model = model;
  if (!out.stream) delete out.stream_options;
  if (conn.kind === "openai" && out.max_tokens !== undefined) {
    out.max_completion_tokens = out.max_tokens;
    delete out.max_tokens;
  }
  if (conn.kind === "openrouter") {
    if (body.reasoning_effort) {
      out.reasoning = { effort: body.reasoning_effort };
      delete out.reasoning_effort;
    } else if (body.chat_template_kwargs?.enable_thinking) out.reasoning = { enabled: true };
  }
  return mergeOptions(out, options);
}

const headers = (conn: ResolvedConnection): Record<string, string> => ({
  ...(conn.key ? { Authorization: `Bearer ${conn.key}` } : {}),
  ...conn.headers,
  "Content-Type": "application/json",
});

/** Sampling fields some models refuse (OpenAI's reasoning models take only the defaults). */
const SAMPLING = ["temperature", "top_p", "frequency_penalty", "presence_penalty"];

export async function openaiChat(conn: ResolvedConnection, model: string, body: ChatBody, signal: AbortSignal): Promise<Response> {
  let payload = openaiPayload(conn, model, body);
  const send = () => guardedFetch(`${conn.baseUrl}/chat/completions`, { method: "POST", headers: headers(conn), body: JSON.stringify(payload), signal });
  let res = await send();
  if (res.status === 400 && SAMPLING.some((k) => k in payload)) {
    const text = await res.text();
    if (!/temperature|top_p|penalty|unsupported/i.test(text)) return providerError(conn, 400, text);
    payload = Object.fromEntries(Object.entries(payload).filter(([k]) => !SAMPLING.includes(k)));
    res = await send();
  }
  if (!res.ok || !res.body) return providerError(conn, res.status, await res.text());
  const type = res.headers.get("Content-Type") ?? (body.stream ? "text/event-stream" : "application/json");
  const stream = conn.kind === "openrouter" && body.stream ? res.body.pipeThrough(renameReasoning()) : res.body;
  return new Response(stream, { status: 200, headers: { "Content-Type": type } });
}

/** OpenRouter's `delta.reasoning` -> `delta.reasoning_content`, line by line. */
export function renameReasoning(): TransformStream<Uint8Array, Uint8Array> {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let buffer = "";
  const fix = (line: string) => {
    if (!line.startsWith("data:") || !line.includes('"reasoning"')) return line;
    try {
      const chunk = JSON.parse(line.slice(5)) as { choices?: { delta?: Record<string, unknown> }[] };
      for (const c of chunk.choices ?? []) {
        if (c.delta && typeof c.delta.reasoning === "string" && !c.delta.reasoning_content) {
          c.delta.reasoning_content = c.delta.reasoning;
          delete c.delta.reasoning;
        }
      }
      return `data: ${JSON.stringify(chunk)}`;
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
    },
  });
}

/** Gemini's list has embedding, image, video and speech models too: keep the ones that chat. */
export const isGeminiChatModel = (id: string) => /gemini|gemma/.test(id) && !/(embedding|image|tts|live|native-audio|aqa)/.test(id);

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
    .filter((m) => typeof m.id === "string" && (conn.kind !== "openai" || isOpenAIChatModel(m.id)) && (conn.kind !== "gemini" || isGeminiChatModel(m.id)))
    .map((m) => ({
      id: m.id,
      context_length: typeof m.context_length === "number" ? m.context_length : undefined,
      vision: m.architecture?.input_modalities?.includes("image") ?? (conn.kind === "openai" && /^(gpt-4o|gpt-4\.1|gpt-5|o\d)/.test(m.id)),
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
}
