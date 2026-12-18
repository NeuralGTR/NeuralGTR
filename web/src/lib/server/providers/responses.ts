import "server-only";

import { createHash } from "node:crypto";

import type { ResolvedConnection } from "@/lib/models/providers";

import { guardedFetch } from "./endpoint";
import { mergeOptions, providerError, type ChatBody, type OpenAIMessage, type OpenAIPart } from "./shared";

/**
 * OpenAI's Responses API (`/v1/responses`) behind our OpenAI-style chat route (docs/product/providers.md#openai-responses-api).
 * The app speaks Chat Completions everywhere; this file is the one place that turns a chat request into a Responses
 * request and the Responses event stream back into Chat Completions chunks, so the page, the agent loop, `ngtr` and the
 * desktop app's relay see the same format whatever the route.
 *
 * - Requests are stateless (`store: false`): OpenAI keeps nothing between requests, as with Chat Completions.
 * - Leading system messages become `instructions`; later ones go in place as `developer` messages.
 * - Tool calls and their results become `function_call` and `function_call_output` items, matched by `call_id`.
 * - Images become `input_image` parts; other parts the Responses API has no use for are dropped.
 * - Think on (or an effort) asks for reasoning with readable summaries, streamed as `reasoning_content`.
 * - Reasoning between tool rounds: a reasoning model's encrypted reasoning items come back at the end of a reply that
 *   calls tools. They are kept here in memory for a short while, keyed by the connection's key and the call ids, and
 *   put back in front of those calls in the next request, so the model goes on from its own reasoning instead of
 *   starting over. Nothing is written to disk; an unknown or expired call id simply sends no reasoning.
 * - `stop` has no Responses equivalent and is dropped; `max_tokens` becomes `max_output_tokens`.
 * - A request the API refuses for one of the optional features (sampling, reasoning, kept reasoning) is sent again
 *   without it, the way openai.ts drops sampling for models that take only the defaults.
 */

type Item = Record<string, unknown>;

/** OpenAI's smallest `max_output_tokens`. */
const MIN_OUTPUT = 16;

// --- Kept reasoning -------------------------------------------------------------------------------------------------

const KEEP_MS = 30 * 60_000;
const KEEP_MAX = 500;
const kept = new Map<string, { at: number; items: Item[] }>();

const keyOf = (conn: Pick<ResolvedConnection, "id" | "key" | "baseUrl">) =>
  createHash("sha256").update(`${conn.baseUrl}\n${conn.id}\n${conn.key}`).digest("hex").slice(0, 24);

function keep(conn: Pick<ResolvedConnection, "id" | "key" | "baseUrl">, callIds: string[], items: Item[]) {
  if (!callIds.length || !items.length) return;
  const now = Date.now();
  for (const [k, v] of kept) if (now - v.at > KEEP_MS) kept.delete(k);
  kept.set(`${keyOf(conn)}:${callIds[0]}`, { at: now, items });
  while (kept.size > KEEP_MAX) kept.delete(kept.keys().next().value!);
}

function keptFor(conn: Pick<ResolvedConnection, "id" | "key" | "baseUrl">, callId: string): Item[] {
  const hit = kept.get(`${keyOf(conn)}:${callId}`);
  return hit && Date.now() - hit.at <= KEEP_MS ? hit.items : [];
}

// --- Request --------------------------------------------------------------------------------------------------------

const textOf = (content: OpenAIMessage["content"]): string =>
  typeof content === "string" ? content : (content ?? []).map((p) => (p.type === "text" && typeof p.text === "string" ? p.text : "")).join("");

function userParts(content: OpenAIMessage["content"]): Item[] {
  if (typeof content === "string") return content ? [{ type: "input_text", text: content }] : [];
  const out: Item[] = [];
  for (const p of (content ?? []) as OpenAIPart[]) {
    if (p.type === "text" && typeof p.text === "string" && p.text) out.push({ type: "input_text", text: p.text });
    else if (p.type === "image_url") {
      const image = (p as { image_url?: { url?: string; detail?: string } }).image_url;
      if (image?.url) out.push({ type: "input_image", image_url: image.url, detail: image.detail ?? "auto" });
    } else if (p.type === "file") {
      const file = (p as { file?: { file_data?: string; filename?: string } }).file;
      if (file?.file_data) out.push({ type: "input_file", file_data: file.file_data, ...(file.filename ? { filename: file.filename } : {}) });
    }
  }
  return out;
}

/** OpenAI-style messages -> `instructions` and Responses input items. */
export function toResponsesInput(
  messages: OpenAIMessage[],
  reasoningFor: (callId: string) => Item[] = () => [],
): { instructions: string; input: Item[] } {
  const instructions: string[] = [];
  const input: Item[] = [];
  for (const m of messages) {
    if (m.role === "system" || m.role === "developer") {
      const t = textOf(m.content).trim();
      if (!t) continue;
      if (input.length) input.push({ role: "developer", content: t });
      else instructions.push(t);
    } else if (m.role === "assistant") {
      const t = textOf(m.content);
      if (t.trim()) input.push({ role: "assistant", content: t });
      const calls = m.tool_calls ?? [];
      // The reasoning that led to these calls goes right before them, as the model wrote it.
      for (const c of calls) {
        const reasoning = reasoningFor(c.id);
        if (reasoning.length) {
          input.push(...reasoning);
          break;
        }
      }
      for (const c of calls) input.push({ type: "function_call", call_id: c.id, name: c.function.name, arguments: c.function.arguments || "{}" });
    } else if (m.role === "tool") {
      input.push({ type: "function_call_output", call_id: m.tool_call_id ?? "", output: textOf(m.content) || "(no output)" });
    } else {
      const parts = userParts(m.content);
      if (parts.length) input.push({ role: "user", content: parts });
    }
  }
  return { instructions: instructions.join("\n\n"), input };
}

/** Chat Completions' `response_format` -> Responses' `text.format`. */
function textFormat(format: unknown): Item | undefined {
  if (!format || typeof format !== "object") return undefined;
  const f = format as { type?: string; json_schema?: { name?: string; schema?: unknown; strict?: boolean; description?: string } };
  if (f.type === "json_object") return { type: "json_object" };
  if (f.type === "json_schema" && f.json_schema?.schema) {
    return { type: "json_schema", name: f.json_schema.name ?? "answer", schema: f.json_schema.schema, ...(f.json_schema.strict !== undefined ? { strict: f.json_schema.strict } : {}) };
  }
  return undefined;
}

function toolChoice(choice: unknown): unknown {
  if (choice === "auto" || choice === "none" || choice === "required") return choice;
  const named = (choice as { function?: { name?: string } } | null)?.function?.name;
  return named ? { type: "function", name: named } : undefined;
}

export interface ResponsesOptions {
  /** The ChatGPT plan route takes no sampling fields and no output limit (docs/product/providers.md#chatgpt-plan). */
  plan?: boolean;
  /** The prompt cache key (openai.ts), the same one Chat Completions gets. */
  cacheKey?: string;
  reasoningFor?: (callId: string) => Item[];
  /** The plan route's own reading of a refused request (its error codes); null leaves it to `providerError`. */
  refusal?: (status: number, body: string) => Response | null;
}

export function responsesPayload(model: string, body: ChatBody, opts: ResponsesOptions = {}): Record<string, unknown> {
  const { instructions, input } = toResponsesInput(body.messages, opts.reasoningFor);
  // The plan route takes only streamed requests: a whole answer is gathered from the stream (responsesChat).
  const out: Record<string, unknown> = { model, input, store: false, stream: !!body.stream || !!opts.plan };
  if (instructions) out.instructions = instructions;
  if (body.tools?.length) {
    out.tools = body.tools.map((t) => ({
      type: "function",
      name: t.function.name,
      ...(t.function.description ? { description: t.function.description } : {}),
      parameters: t.function.parameters ?? { type: "object", properties: {} },
      // Our tools' schemas aren't written for strict mode (optional fields, open objects).
      strict: false,
    }));
    const choice = toolChoice(body.tool_choice);
    if (choice !== undefined) out.tool_choice = choice;
    if (typeof body.parallel_tool_calls === "boolean") out.parallel_tool_calls = body.parallel_tool_calls;
  }
  const format = textFormat(body.response_format);
  if (format) out.text = { format };
  if (!opts.plan) {
    if (typeof body.max_tokens === "number") out.max_output_tokens = Math.max(MIN_OUTPUT, body.max_tokens);
    for (const k of ["temperature", "top_p"] as const) if (typeof body[k] === "number") out[k] = body[k];
  }
  const effort = typeof body.reasoning_effort === "string" ? body.reasoning_effort : undefined;
  if (effort || body.chat_template_kwargs?.enable_thinking) {
    out.reasoning = { ...(effort ? { effort } : {}), summary: "auto" };
    out.include = ["reasoning.encrypted_content"];
  }
  if (opts.cacheKey) out.prompt_cache_key = opts.cacheKey;
  const merged = mergeOptions(out, body.provider_options);
  // Fields the plan route refuses stay out whatever the model's raw options say.
  if (opts.plan) for (const k of PLAN_REFUSES) delete merged[k];
  return merged;
}

/** What OpenAI's plan route doesn't take (developers.openai.com/siwc, models and inference). */
const PLAN_REFUSES = ["background", "conversation", "max_output_tokens", "max_tool_calls", "metadata", "moderation", "prompt", "prompt_cache_retention", "safety_identifier", "temperature", "top_logprobs", "top_p", "truncation", "user", "previous_response_id"];

// --- Response -------------------------------------------------------------------------------------------------------

interface Usage {
  input_tokens?: number;
  input_tokens_details?: { cached_tokens?: number } | null;
  output_tokens?: number;
  output_tokens_details?: { reasoning_tokens?: number } | null;
}

/** Responses usage -> Chat Completions usage (cached input is counted inside the input in both). */
function usageOf(u: Usage | null | undefined) {
  const input = u?.input_tokens ?? 0;
  const output = u?.output_tokens ?? 0;
  const cached = u?.input_tokens_details?.cached_tokens ?? 0;
  const reasoning = u?.output_tokens_details?.reasoning_tokens ?? 0;
  return {
    prompt_tokens: input,
    completion_tokens: output,
    total_tokens: input + output,
    ...(cached ? { prompt_tokens_details: { cached_tokens: cached } } : {}),
    ...(reasoning ? { completion_tokens_details: { reasoning_tokens: reasoning } } : {}),
  };
}

interface ResponseObject {
  id?: string;
  model?: string;
  status?: string;
  output?: Item[];
  usage?: Usage | null;
  error?: { message?: string; code?: string } | null;
  incomplete_details?: { reason?: string } | null;
}

const finishOf = (r: ResponseObject, calls: number) =>
  r.status === "incomplete" ? (r.incomplete_details?.reason === "content_filter" ? "content_filter" : "length") : calls ? "tool_calls" : "stop";

/** A Responses error event or failed response, in words. */
function failure(e: { message?: string; code?: string; error?: { message?: string; code?: string } | null } | undefined): string {
  const inner = e?.error ?? e;
  return inner?.message || inner?.code || "the request failed";
}

/** A whole response -> a Chat Completions answer. */
export function toChatCompletion(r: ResponseObject, model: string) {
  let text = "";
  let reasoning = "";
  const calls: { id: string; type: "function"; function: { name: string; arguments: string } }[] = [];
  for (const item of r.output ?? []) {
    if (item.type === "message") {
      for (const c of (item.content as Item[] | undefined) ?? []) {
        if (c.type === "output_text" && typeof c.text === "string") text += c.text;
        else if (c.type === "refusal" && typeof c.refusal === "string") text += c.refusal;
      }
    } else if (item.type === "function_call") {
      calls.push({ id: String(item.call_id), type: "function", function: { name: String(item.name), arguments: String(item.arguments ?? "{}") } });
    } else if (item.type === "reasoning") {
      const parts = ((item.summary as Item[] | undefined) ?? []).map((s) => (typeof s.text === "string" ? s.text : "")).filter(Boolean);
      if (parts.length) reasoning += (reasoning ? "\n\n" : "") + parts.join("\n\n");
    }
  }
  return {
    id: r.id ?? `chatcmpl-${Date.now().toString(36)}`,
    object: "chat.completion",
    model: r.model ?? model,
    choices: [
      {
        index: 0,
        message: { role: "assistant", content: text, ...(reasoning ? { reasoning_content: reasoning } : {}), ...(calls.length ? { tool_calls: calls } : {}) },
        finish_reason: finishOf(r, calls.length),
      },
    ],
    usage: usageOf(r.usage),
  };
}

/** A Responses event stream's events, from the SSE bytes (`event:` lines are ignored: each event names its `type`). */
export async function* sseEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<Item> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const parse = function* (block: string) {
    const data = block
      .split(/\r?\n/)
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trimStart())
      .join("\n");
    if (!data || data === "[DONE]") return;
    yield JSON.parse(data) as Item;
  };
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() ?? "";
      for (const b of blocks) yield* parse(b);
    }
    buffer += decoder.decode();
    if (buffer.trim()) yield* parse(buffer);
  } finally {
    reader.releaseLock();
  }
}

/** Thrown when the stream ends without the response's last event: the connection broke mid-reply. */
export class StreamEnded extends Error {}

/**
 * Responses events -> Chat Completions chunks. `onReasoning` gets the reasoning items of a reply that ended in tool
 * calls, with those calls' ids, to keep for the next round.
 */
export async function* responsesChunks(
  events: AsyncIterable<Item>,
  model: string,
  onReasoning?: (callIds: string[], items: Item[]) => void,
): AsyncGenerator<Record<string, unknown>> {
  const id = `chatcmpl-${Date.now().toString(36)}`;
  const chunk = (delta: Record<string, unknown>, finish: string | null = null) => ({ id, object: "chat.completion.chunk", model, choices: [{ index: 0, delta, finish_reason: finish }] });
  /** Function call item id -> its tool call index, and whether its arguments came in pieces. */
  const calls = new Map<string, { index: number; callId: string; streamed: boolean }>();
  const reasoningItems: Item[] = [];
  let summaries = 0;
  for await (const e of events) {
    const type = e.type;
    if (type === "response.output_item.added") {
      const item = e.item as Item;
      if (item?.type === "function_call") {
        const index = calls.size;
        calls.set(String(item.id ?? item.call_id), { index, callId: String(item.call_id), streamed: false });
        yield chunk({ tool_calls: [{ index, id: item.call_id, type: "function", function: { name: item.name, arguments: "" } }] });
      }
    } else if (type === "response.output_text.delta" || type === "response.refusal.delta") {
      if (typeof e.delta === "string" && e.delta) yield chunk({ content: e.delta });
    } else if (type === "response.reasoning_summary_part.added") {
      // A new summary part is a new paragraph of the reasoning.
      if (summaries++ > 0) yield chunk({ reasoning_content: "\n\n" });
    } else if (type === "response.reasoning_summary_text.delta" || type === "response.reasoning_text.delta") {
      if (typeof e.delta === "string" && e.delta) yield chunk({ reasoning_content: e.delta });
    } else if (type === "response.function_call_arguments.delta") {
      const call = calls.get(String(e.item_id));
      if (call && typeof e.delta === "string" && e.delta) {
        call.streamed = true;
        yield chunk({ tool_calls: [{ index: call.index, function: { arguments: e.delta } }] });
      }
    } else if (type === "response.output_item.done") {
      const item = e.item as Item;
      if (item?.type === "reasoning") reasoningItems.push(item);
      else if (item?.type === "function_call") {
        // Arguments sent whole, without deltas, arrive only here.
        const call = calls.get(String(item.id ?? item.call_id));
        if (call && !call.streamed && typeof item.arguments === "string" && item.arguments) {
          call.streamed = true;
          yield chunk({ tool_calls: [{ index: call.index, function: { arguments: item.arguments } }] });
        }
      }
    } else if (type === "response.completed" || type === "response.incomplete") {
      const r = (e.response ?? {}) as ResponseObject;
      if (calls.size && reasoningItems.length) onReasoning?.([...calls.values()].map((c) => c.callId), reasoningItems);
      yield chunk({}, finishOf(r, calls.size));
      yield { id, object: "chat.completion.chunk", model, choices: [], usage: usageOf(r.usage) };
      return;
    } else if (type === "response.failed") {
      throw new ProviderStreamError(failure((e.response as ResponseObject | undefined)?.error ?? undefined));
    } else if (type === "error") {
      throw new ProviderStreamError(failure(e as { message?: string; code?: string }));
    }
  }
  throw new StreamEnded("The stream ended before the reply did.");
}

/** An error the provider sent in the stream: its answer, shown to the user (not a broken connection). */
export class ProviderStreamError extends Error {}

/** Chat Completions chunks gathered into one answer, for a caller that asked for a whole one. */
async function gather(chunks: AsyncIterable<Record<string, unknown>>, model: string) {
  let text = "";
  let reasoning = "";
  let finish = "stop";
  let usage: unknown;
  const calls: { id: string; type: "function"; function: { name: string; arguments: string } }[] = [];
  for await (const c of chunks) {
    if (c.usage) usage = c.usage;
    const choice = (c.choices as { delta: Record<string, unknown>; finish_reason: string | null }[])[0];
    if (!choice) continue;
    const d = choice.delta as { content?: string; reasoning_content?: string; tool_calls?: { index: number; id?: string; function: { name?: string; arguments?: string } }[] };
    if (d.content) text += d.content;
    if (d.reasoning_content) reasoning += d.reasoning_content;
    for (const t of d.tool_calls ?? []) {
      const call = (calls[t.index] ??= { id: "", type: "function", function: { name: "", arguments: "" } });
      if (t.id) call.id = t.id;
      if (t.function.name) call.function.name = t.function.name;
      if (t.function.arguments) call.function.arguments += t.function.arguments;
    }
    if (choice.finish_reason) finish = choice.finish_reason;
  }
  const message = { role: "assistant", content: text, ...(reasoning ? { reasoning_content: reasoning } : {}), ...(calls.length ? { tool_calls: calls } : {}) };
  return { id: `chatcmpl-${Date.now().toString(36)}`, object: "chat.completion", model, choices: [{ index: 0, message, finish_reason: finish }], usage };
}

// --- Sending --------------------------------------------------------------------------------------------------------

const headers = (conn: ResolvedConnection): Record<string, string> => ({
  ...(conn.key ? { Authorization: `Bearer ${conn.key}` } : {}),
  ...conn.headers,
  "Content-Type": "application/json",
});

/** Optional features a model may refuse, each dropped on a 400 that names it. */
const DROPPABLE: { test: RegExp; drop: (p: Record<string, unknown>) => Record<string, unknown> | null }[] = [
  {
    test: /temperature|top_p|sampling/i,
    drop: (p) => ("temperature" in p || "top_p" in p ? Object.fromEntries(Object.entries(p).filter(([k]) => k !== "temperature" && k !== "top_p")) : null),
  },
  {
    test: /encrypted|reasoning item|rs_[a-z0-9]/i,
    drop: (p) => {
      const input = p.input as Item[];
      return input.some((i) => i.type === "reasoning") ? { ...p, input: input.filter((i) => i.type !== "reasoning") } : null;
    },
  },
  {
    test: /reasoning|summary|effort/i,
    drop: (p) => {
      if (!("reasoning" in p)) return null;
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { reasoning, include, ...rest } = p;
      return rest;
    },
  },
];

/** What a refused request reads as when it isn't one of ours to fix: the route itself doesn't exist there. */
export const NOT_HERE = Symbol("responses not available");

/**
 * Sends a chat request through the Responses API and answers in Chat Completions format. Returns `NOT_HERE` when the
 * endpoint has no Responses API (404), so the caller can use Chat Completions instead.
 */
export async function responsesChat(
  conn: ResolvedConnection,
  model: string,
  body: ChatBody,
  signal: AbortSignal,
  opts: Omit<ResponsesOptions, "reasoningFor"> = {},
): Promise<Response | typeof NOT_HERE> {
  const refused = async (status: number, text: string) => opts.refusal?.(status, text) ?? providerError(conn, status, text);
  let payload = responsesPayload(model, body, { ...opts, reasoningFor: (callId) => keptFor(conn, callId) });
  const send = () => guardedFetch(`${conn.baseUrl}/responses`, { method: "POST", headers: headers(conn), body: JSON.stringify(payload), signal });
  let res = await send();
  for (let tries = 0; res.status === 400 && tries < DROPPABLE.length; tries++) {
    const text = await res.text();
    // A model this API doesn't serve (an older one) goes through Chat Completions instead.
    if (!opts.plan && /not supported (?:with|in|by|on) (?:the )?responses|only supported (?:in|by|on) (?:the )?chat/i.test(text)) return NOT_HERE;
    const fix = DROPPABLE.find((d) => d.test.test(text) && d.drop(payload));
    if (!fix) return refused(400, text);
    payload = fix.drop(payload)!;
    res = await send();
  }
  if (res.status === 404 && !opts.plan) {
    const text = await res.text();
    // A missing model is the provider's answer; a missing route means this endpoint has no Responses API.
    if (!/model/i.test(text)) return NOT_HERE;
    return providerError(conn, 404, text);
  }
  if (!res.ok || !res.body) return refused(res.status, await res.text());
  if (!body.stream && !payload.stream) return Response.json(toChatCompletion((await res.json()) as ResponseObject, model));
  const events = sseEvents(res.body);
  if (!body.stream) {
    try {
      return Response.json(await gather(responsesChunks(events, model, (ids, items) => keep(conn, ids, items)), model));
    } catch (e) {
      if (e instanceof ProviderStreamError) return Response.json({ error: `${conn.label}: ${e.message}` }, { status: 502 });
      throw e;
    }
  }
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (data: unknown) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
      try {
        for await (const c of responsesChunks(events, model, (ids, items) => keep(conn, ids, items))) emit(c);
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
      } catch (e) {
        if (signal.aborted) return controller.close();
        // The provider's own error is its answer. Anything else (the connection breaking, the stream ending early) is
        // a cut: break ours too, so the page reads it as one and the agent loop goes on from what came.
        if (!(e instanceof ProviderStreamError)) return controller.error(e);
        emit({ error: `${conn.label}: ${e.message}` });
      }
      controller.close();
    },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform" } });
}
