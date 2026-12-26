import "server-only";

import { createHash } from "node:crypto";

import Anthropic from "@anthropic-ai/sdk";

import type { ResolvedConnection } from "@/lib/models/providers";

import { EndpointError, guardedFetch } from "./endpoint";
import { keepReasoning, keptReasoning } from "./kept-reasoning";
import { EFFORTS, mergeOptions, providerError, type ChatBody, type ListedModel, type OpenAIMessage, type OpenAIPart } from "./shared";

/**
 * Anthropic's Messages API behind our OpenAI-style chat route: the request is translated in, the
 * streamed events are translated back into OpenAI chunks, so the browser and the search layer see
 * one format whatever the model.
 *
 * - System messages become the `system` field; tool calls and results become `tool_use` and
 *   `tool_result` blocks; images become image blocks.
 * - Think on asks for adaptive thinking with readable summaries, streamed as `reasoning_content`.
 *   Think off sends nothing (newer models think by themselves when it helps). A model that
 *   doesn't take adaptive thinking gets the request again without it.
 * - No `temperature`, `top_p` or `top_k`: the current API version rejects them on every model.
 * - `max_tokens` has a floor, since models that always think spend part of it on thinking.
 * - Prompt caching: cache breakpoints on the last tool, the system prompt and the newest message, so
 *   each tool round of a reply (and each turn whose system prompt didn't change) reads the earlier
 *   prefix from the cache instead of paying for it again. Prompts shorter than the model's minimum are
 *   simply not cached. Cache reads come back as `prompt_tokens_details.cached_tokens`.
 * - Thinking between tool steps: a reply's signed thinking blocks go back, unchanged, in front of the calls they led to
 *   (`restoreThinking`), so Claude goes on from its own reasoning.
 */

type Params = Anthropic.MessageCreateParamsNonStreaming;

const MIN_TOKENS = 1024;
const CACHE = { type: "ephemeral" } as const;
const DEFAULT_TOKENS = 4096;

function client(conn: ResolvedConnection): Anthropic {
  return new Anthropic({ apiKey: conn.key, baseURL: conn.baseUrl, fetch: guardedFetch, maxRetries: 1, defaultHeaders: conn.headers });
}

const textOf = (content: OpenAIMessage["content"]): string =>
  typeof content === "string" ? content : (content ?? []).map((p) => (p.type === "text" && typeof p.text === "string" ? p.text : "")).join("");

/** An image part's data URL or link -> an image block (anything else is dropped). */
function imageBlock(url: string): Anthropic.ImageBlockParam | null {
  const data = /^data:(image\/(?:png|jpeg|gif|webp));base64,(.+)$/.exec(url);
  if (data) return { type: "image", source: { type: "base64", media_type: data[1] as "image/png", data: data[2] } };
  if (/^https:\/\//.test(url)) return { type: "image", source: { type: "url", url } };
  return null;
}

function userBlocks(content: OpenAIMessage["content"]): Anthropic.ContentBlockParam[] {
  if (typeof content === "string") return content ? [{ type: "text", text: content }] : [];
  const out: Anthropic.ContentBlockParam[] = [];
  for (const p of (content ?? []) as OpenAIPart[]) {
    if (p.type === "text" && typeof p.text === "string" && p.text) out.push({ type: "text", text: p.text });
    if (p.type === "image_url") {
      const url = (p as { image_url?: { url?: string } }).image_url?.url;
      const block = url ? imageBlock(url) : null;
      if (block) out.push(block);
    }
  }
  return out;
}

function parseArgs(raw: string): Record<string, unknown> {
  try {
    const v = JSON.parse(raw || "{}") as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : { value: v };
  } catch {
    return { raw };
  }
}

/** OpenAI-style messages -> `system` and Anthropic messages (same-role neighbours merged). */
export function toAnthropicMessages(messages: OpenAIMessage[]): { system: string; messages: Anthropic.MessageParam[] } {
  const system: string[] = [];
  const out: Anthropic.MessageParam[] = [];
  const push = (role: "user" | "assistant", blocks: Anthropic.ContentBlockParam[]) => {
    if (!blocks.length) return;
    const last = out.at(-1);
    if (last?.role === role) last.content = [...(last.content as Anthropic.ContentBlockParam[]), ...blocks];
    else out.push({ role, content: blocks });
  };
  for (const m of messages) {
    if (m.role === "system" || m.role === "developer") {
      const t = textOf(m.content).trim();
      if (t) system.push(t);
    } else if (m.role === "assistant") {
      const blocks: Anthropic.ContentBlockParam[] = [];
      const t = textOf(m.content);
      if (t.trim()) blocks.push({ type: "text", text: t });
      for (const c of m.tool_calls ?? []) blocks.push({ type: "tool_use", id: c.id, name: c.function.name, input: parseArgs(c.function.arguments) });
      push("assistant", blocks);
    } else if (m.role === "tool") {
      push("user", [{ type: "tool_result", tool_use_id: m.tool_call_id ?? "", content: textOf(m.content) || "(no output)" }]);
    } else {
      push("user", userBlocks(m.content));
    }
  }
  // The conversation must open with the user (a trimmed history may start with a reply).
  if (out[0]?.role !== "user") out.unshift({ role: "user", content: [{ type: "text", text: "(The conversation so far.)" }] });
  return { system: system.join("\n\n"), messages: out };
}

export function anthropicParams(model: string, body: ChatBody, withThinking = true): Params {
  const { system, messages } = toAnthropicMessages(body.messages);
  const think = body.chat_template_kwargs?.enable_thinking === true;
  // Three of the four breakpoints the API allows: tools, system, and the newest message. The API finds an
  // earlier cached prefix by itself from the newest breakpoint, so one moving breakpoint covers the history.
  const last = messages.at(-1)?.content as Anthropic.ContentBlockParam[] | undefined;
  const tail = last?.at(-1);
  if (tail && tail.type !== "thinking" && tail.type !== "redacted_thinking") tail.cache_control = CACHE;
  const params: Params = {
    model,
    max_tokens: Math.max(MIN_TOKENS, body.max_tokens ?? DEFAULT_TOKENS),
    messages,
    ...(system ? { system: [{ type: "text" as const, text: system, cache_control: CACHE }] } : {}),
    ...(body.tools?.length
      ? {
          tools: body.tools.map((t, i, all) => ({
            name: t.function.name,
            ...(t.function.description ? { description: t.function.description } : {}),
            input_schema: { type: "object" as const, ...(t.function.parameters ?? {}) },
            ...(i === all.length - 1 ? { cache_control: CACHE } : {}),
          })),
        }
      : {}),
  };
  // OpenAI's names -> Anthropic's. "none" keeps the tools listed (and the cached prefix) while no call is allowed.
  const choice = body.tool_choice === "none" ? "none" : body.tool_choice === "required" ? "any" : body.tool_choice === "auto" ? "auto" : null;
  if (choice && params.tools) params.tool_choice = { type: choice };
  if (think && withThinking) params.thinking = { type: "adaptive", display: "summarized" };
  const effort = body.reasoning_effort;
  if (withThinking && typeof effort === "string" && (EFFORTS as readonly string[]).includes(effort)) {
    params.output_config = { effort: effort as (typeof EFFORTS)[number] };
  }
  if (Array.isArray(body.stop) && body.stop.length) params.stop_sequences = (body.stop as unknown[]).filter((s): s is string => typeof s === "string");
  // Sampling fields are dropped on purpose (see above); a user's raw options are their own choice.
  return mergeOptions(params as unknown as Record<string, unknown>, body.provider_options) as unknown as Params;
}

type ThinkingBlock = Anthropic.ThinkingBlockParam | Anthropic.RedactedThinkingBlockParam;

/** A reply's thinking as it was kept: what came before it, and the reply whose thinking was the last one before it. */
interface KeptThinking {
  blocks: ThinkingBlock[];
  prefix: string;
  previous: string | null;
}

const isThinking = (b: Anthropic.ContentBlockParam): b is ThinkingBlock => b.type === "thinking" || b.type === "redacted_thinking";
const blocksOf = (m: Anthropic.MessageParam) => m.content as Anthropic.ContentBlockParam[];
const withBlocks = (m: Anthropic.MessageParam, content: Anthropic.ContentBlockParam[]) => ({ ...m, content }) as Anthropic.MessageParam;
const firstCall = (m: Anthropic.MessageParam) => (m.role === "assistant" ? blocksOf(m).find((b) => b.type === "tool_use")?.id : undefined);

/**
 * Puts the kept thinking back into the request. Claude ties each block to everything before it (system, tools,
 * messages) and to the thinking block before that, and refuses one whose surroundings changed: a shortened old output,
 * a dropped screenshot, another tool list. So the newest unbroken run whose surroundings are still the same goes back,
 * and nothing older. Also returns how the reply to this request will be tied (`prefix`, `previous`), to keep with it.
 */
export function restoreThinking(params: Params, kept: (callId: string) => KeptThinking | null): { params: Params; prefix: string; previous: string | null } {
  // Cache breakpoints move from request to request and aren't content.
  const text = (v: unknown) => JSON.stringify(v, (k, x: unknown) => (k === "cache_control" ? undefined : x));
  const hash = createHash("sha256").update(text([params.system ?? null, params.tools ?? null]));
  const before = params.messages.map((m) => {
    const prefix = hash.copy().digest("base64");
    hash.update(text(m));
    return prefix;
  });
  const back = new Map<number, ThinkingBlock[]>();
  let previous: string | null = null;
  let want: string | null | undefined;
  for (let i = params.messages.length - 1; i >= 0; i--) {
    const id = firstCall(params.messages[i]);
    const entry = id ? kept(id) : null;
    // The run may start anywhere, but after that each block must be the one the next was made after.
    if (!id || (want !== undefined && id !== want)) continue;
    if (!entry || entry.prefix !== before[i]) {
      if (want === undefined) continue;
      break;
    }
    back.set(i, entry.blocks);
    previous ??= id;
    want = entry.previous;
    if (want === null) break;
  }
  const messages = back.size ? params.messages.map((m, i) => (back.has(i) ? withBlocks(m, [...back.get(i)!, ...blocksOf(m)]) : m)) : params.messages;
  return { params: { ...params, messages }, prefix: hash.digest("base64"), previous };
}

const FINISH: Record<string, string> = { end_turn: "stop", stop_sequence: "stop", max_tokens: "length", tool_use: "tool_calls", pause_turn: "stop", refusal: "stop", model_context_window_exceeded: "length" };

const REFUSED = "\n\n(The provider declined to answer this.)";

/** Anthropic counts cached input apart; OpenAI's shape counts it inside `prompt_tokens`. */
function usageOf(u: { input_tokens?: number | null; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null }, output: number) {
  const cached = u.cache_read_input_tokens ?? 0;
  const input = (u.input_tokens ?? 0) + cached + (u.cache_creation_input_tokens ?? 0);
  return { prompt_tokens: input, completion_tokens: output, total_tokens: input + output, ...(cached ? { prompt_tokens_details: { cached_tokens: cached } } : {}) };
}

const hasThinking = (p: Params) => p.messages.some((m) => typeof m.content !== "string" && m.content.some(isThinking));

/**
 * Sends the request. Refused over the thinking sent back with it (a block Claude no longer accepts), it goes again
 * without that; then, for an older model that rejects adaptive thinking or effort, without those.
 */
async function send<T>(params: Params, call: (p: Params) => Promise<T>, onDropped: () => void = () => undefined): Promise<T> {
  try {
    return await call(params);
  } catch (e) {
    if (!(e instanceof Anthropic.BadRequestError)) throw e;
    if (hasThinking(params) && /thinking|signature/i.test(e.message)) {
      onDropped();
      return send({ ...params, messages: params.messages.map((m) => withBlocks(m, blocksOf(m).filter((b) => !isThinking(b)))) }, call);
    }
    if ((params.thinking || params.output_config) && /thinking|adaptive|effort|output_config/i.test(e.message)) {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { thinking, output_config, ...rest } = params;
      return call(rest);
    }
    throw e;
  }
}

function errorResponse(conn: ResolvedConnection, e: unknown): Response {
  if (e instanceof Anthropic.APIError && typeof e.status === "number") return providerError(conn, e.status, JSON.stringify(e.error ?? { message: e.message }), e.headers);
  if (e instanceof EndpointError) return Response.json({ error: e.message }, { status: 400 });
  throw e;
}

export async function anthropicChat(conn: ResolvedConnection, model: string, body: ChatBody, signal: AbortSignal): Promise<Response> {
  const api = client(conn);
  const { params, prefix, previous: last } = restoreThinking(anthropicParams(model, body), (id) => keptReasoning<KeptThinking>(conn, model, id));
  let previous = last;
  const dropped = () => void (previous = null);
  const keep = (callId: string, blocks: ThinkingBlock[]) => keepReasoning(conn, model, callId, { blocks, prefix, previous } satisfies KeptThinking);
  if (!body.stream) {
    try {
      const msg = await send(params, (p) => api.messages.create(p, { signal }), dropped);
      const call = msg.content.find((b) => b.type === "tool_use");
      const thinking = (msg.content as Anthropic.ContentBlockParam[]).filter(isThinking);
      if (call && thinking.length) keep(call.id, thinking);
      return Response.json(toChatCompletion(msg));
    } catch (e) {
      return errorResponse(conn, e);
    }
  }
  let events: AsyncIterable<Anthropic.RawMessageStreamEvent>;
  try {
    events = await send(params, (p) => api.messages.create({ ...p, stream: true }, { signal }), dropped);
  } catch (e) {
    return errorResponse(conn, e);
  }
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (data: unknown) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
      try {
        for await (const chunk of streamChunks(events, model, keep)) emit(chunk);
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      } catch (e) {
        if (signal.aborted) return controller.close();
        // An error the provider sent in the stream (overloaded, a bad request) is the provider's answer. Anything
        // else is the connection breaking mid-reply: break ours too, as a piped OpenAI-compatible body does, so the
        // page reads it as a cut and the agent loop continues from what came (lib/chat/api-client.ts StreamCut).
        // The SDK reports that break as APIConnectionError, an APIError subclass, so it is checked first.
        if (!(e instanceof Anthropic.APIError) || e instanceof Anthropic.APIConnectionError) return controller.error(e);
        emit({ error: `${conn.label}: ${e.message}` });
      }
      controller.close();
    },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform" } });
}

/**
 * Anthropic stream events -> OpenAI chat completion chunks. `onThinking` gets the thinking blocks of a reply that called
 * tools, whole (the text and its signature arrive apart; a redacted block has no text), with the first call's id.
 */
export async function* streamChunks(
  events: AsyncIterable<Anthropic.RawMessageStreamEvent>,
  model: string,
  onThinking?: (callId: string, blocks: ThinkingBlock[]) => void,
): AsyncGenerator<Record<string, unknown>> {
  const id = `chatcmpl-${Date.now().toString(36)}`;
  const chunk = (delta: Record<string, unknown>, finish: string | null = null) => ({
    id,
    object: "chat.completion.chunk",
    model,
    choices: [{ index: 0, delta, finish_reason: finish }],
  });
  /** Content block index -> tool call index, for tool_use blocks. */
  const tools = new Map<number, number>();
  const thinking = new Map<number, ThinkingBlock>();
  let firstCallId: string | null = null;
  let input: Anthropic.Usage | null = null;
  let output = 0;
  for await (const e of events) {
    if (e.type === "message_start") {
      input = e.message.usage;
      output = input.output_tokens ?? 0;
    } else if (e.type === "content_block_start" && (e.content_block.type === "thinking" || e.content_block.type === "redacted_thinking")) {
      thinking.set(e.index, { ...e.content_block });
    } else if (e.type === "content_block_start" && e.content_block.type === "tool_use") {
      firstCallId ??= e.content_block.id;
      const index = tools.size;
      tools.set(e.index, index);
      yield chunk({ tool_calls: [{ index, id: e.content_block.id, type: "function", function: { name: e.content_block.name, arguments: "" } }] });
    } else if (e.type === "content_block_delta") {
      const d = e.delta;
      const thought = thinking.get(e.index);
      if (thought?.type === "thinking") {
        if (d.type === "thinking_delta") thought.thinking += d.thinking;
        else if (d.type === "signature_delta") thought.signature = d.signature;
      }
      if (d.type === "text_delta" && d.text) yield chunk({ content: d.text });
      else if (d.type === "thinking_delta" && d.thinking) yield chunk({ reasoning_content: d.thinking });
      else if (d.type === "input_json_delta" && d.partial_json && tools.has(e.index)) {
        yield chunk({ tool_calls: [{ index: tools.get(e.index), function: { arguments: d.partial_json } }] });
      }
    } else if (e.type === "message_delta") {
      if (e.usage?.output_tokens) output = e.usage.output_tokens;
      const reason = e.delta.stop_reason;
      if (reason === "refusal") yield chunk({ content: REFUSED });
      if (reason) yield chunk({}, FINISH[reason] ?? "stop");
    }
  }
  // Before the last chunk: the next step's request can come as soon as the reply has ended.
  if (firstCallId && thinking.size) onThinking?.(firstCallId, [...thinking.values()]);
  yield { id, object: "chat.completion.chunk", model, choices: [], usage: usageOf(input ?? {}, output) };
}

/** A whole Anthropic message -> an OpenAI chat completion. */
export function toChatCompletion(msg: Anthropic.Message) {
  let text = msg.content.map((b) => (b.type === "text" ? b.text : "")).join("");
  if (msg.stop_reason === "refusal") text += REFUSED;
  const calls = msg.content
    .filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use")
    .map((b) => ({ id: b.id, type: "function", function: { name: b.name, arguments: JSON.stringify(b.input) } }));
  return {
    id: msg.id,
    object: "chat.completion",
    model: msg.model,
    choices: [{ index: 0, message: { role: "assistant", content: text, ...(calls.length ? { tool_calls: calls } : {}) }, finish_reason: FINISH[msg.stop_reason ?? ""] ?? "stop" }],
    usage: usageOf(msg.usage, msg.usage.output_tokens ?? 0),
  };
}

export async function anthropicModels(conn: ResolvedConnection, signal: AbortSignal): Promise<ListedModel[]> {
  const out: ListedModel[] = [];
  try {
    for await (const m of client(conn).models.list({ limit: 100 }, { signal })) {
      out.push({ id: m.id, context_length: m.max_input_tokens ?? undefined, vision: true });
      if (out.length >= 200) break;
    }
  } catch (e) {
    if (e instanceof Anthropic.APIError && typeof e.status === "number") {
      throw new Error(((await providerError(conn, e.status, JSON.stringify(e.error ?? { message: e.message })).json()) as { error: string }).error);
    }
    throw e;
  }
  return out;
}
