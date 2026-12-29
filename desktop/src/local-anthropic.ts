/**
 * Anthropic-style requests for engines that speak only OpenAI's format (MLX's server), translated in the gateway
 * (local-runner.ts; docs/product/local-models.md#a-local-api-for-other-apps). Pure, so it is tested as tables: a Messages
 * request becomes a chat completion request, and the engine's answer, whole or streamed, becomes a message or the
 * Messages stream's events. Fields the engine has no use for (cache control, metadata, thinking budgets) are dropped.
 */

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** A block's text: a string, or text blocks joined. */
function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  return list(content)
    .map((b) => (obj(b).type === "text" ? str(obj(b).text) : ""))
    .filter(Boolean)
    .join("\n\n");
}

function imagePart(block: Obj): Obj | null {
  const src = obj(block.source);
  if (src.type === "base64" && str(src.media_type) && str(src.data)) return { type: "image_url", image_url: { url: `data:${str(src.media_type)};base64,${str(src.data)}` } };
  if (src.type === "url" && str(src.url)) return { type: "image_url", image_url: { url: str(src.url) } };
  return null;
}

/** One Anthropic message as the OpenAI messages it stands for: tool results become `tool` messages of their own. */
function messagesOf(m: Obj): Obj[] {
  const role = m.role === "assistant" ? "assistant" : "user";
  if (typeof m.content === "string") return [{ role, content: m.content }];
  const blocks = list(m.content).map(obj);
  if (role === "assistant") {
    const text = blocks.filter((b) => b.type === "text").map((b) => str(b.text)).join("");
    const calls = blocks
      .filter((b) => b.type === "tool_use")
      .map((b) => ({ id: str(b.id), type: "function", function: { name: str(b.name), arguments: JSON.stringify(b.input ?? {}) } }));
    return [{ role, content: text, ...(calls.length ? { tool_calls: calls } : {}) }];
  }
  const out: Obj[] = [];
  const parts: Obj[] = [];
  for (const b of blocks) {
    if (b.type === "tool_result") out.push({ role: "tool", tool_call_id: str(b.tool_use_id), content: (b.is_error === true ? "Error: " : "") + textOf(b.content) });
    else if (b.type === "text") parts.push({ type: "text", text: str(b.text) });
    else if (b.type === "image") {
      const p = imagePart(b);
      if (p) parts.push(p);
    }
  }
  if (parts.length) out.push({ role, content: parts.every((p) => p.type === "text") ? parts.map((p) => p.text).join("\n\n") : parts });
  return out;
}

function toolChoice(c: Obj): unknown {
  if (c.type === "any") return "required";
  if (c.type === "none") return "none";
  if (c.type === "tool" && str(c.name)) return { type: "function", function: { name: str(c.name) } };
  return c.type === "auto" ? "auto" : undefined;
}

/** A Messages request as a chat completion request. `count` asks for the prompt's size only: one token written. */
export function chatRequest(body: unknown, count = false): Obj {
  const b = obj(body);
  const system = textOf(b.system);
  const tools = list(b.tools)
    .map(obj)
    // Server tools (web search, code execution) have a `type` and no schema: the engine can't run them.
    .filter((t) => str(t.name) && t.input_schema)
    .map((t) => ({ type: "function", function: { name: str(t.name), ...(str(t.description) ? { description: str(t.description) } : {}), parameters: t.input_schema } }));
  const out: Obj = {
    model: b.model,
    messages: [...(system ? [{ role: "system", content: system }] : []), ...list(b.messages).flatMap((m) => messagesOf(obj(m)))],
    ...(tools.length ? { tools } : {}),
  };
  const choice = toolChoice(obj(b.tool_choice));
  if (tools.length && choice !== undefined) out.tool_choice = choice;
  if (count) return { ...out, max_tokens: 1, stream: false };
  for (const [from, to] of [
    ["max_tokens", "max_tokens"],
    ["temperature", "temperature"],
    ["top_p", "top_p"],
    ["top_k", "top_k"],
    ["stop_sequences", "stop"],
  ] as const) {
    if (b[from] !== undefined) out[to] = b[from];
  }
  if (b.stream === true) Object.assign(out, { stream: true, stream_options: { include_usage: true } });
  return out;
}

const STOP: Record<string, string> = { stop: "end_turn", length: "max_tokens", tool_calls: "tool_use", function_call: "tool_use" };
const stopReason = (finish: unknown) => STOP[str(finish)] ?? "end_turn";

function parsedArgs(raw: string): unknown {
  try {
    const v: unknown = JSON.parse(raw || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

const messageId = () => `msg_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
/** Engines put a reasoning model's thinking in one of two fields. */
const reasoningOf = (m: Obj) => str(m.reasoning_content) || str(m.reasoning);

/** The engine's chat completion as a Message. */
export function messageFrom(completion: unknown, model: string): Obj {
  const c = obj(completion);
  const choice = obj(list(c.choices)[0]);
  const m = obj(choice.message);
  const usage = obj(c.usage);
  const thinking = reasoningOf(m);
  const content = [
    ...(thinking ? [{ type: "thinking", thinking, signature: "" }] : []),
    ...(str(m.content) ? [{ type: "text", text: str(m.content) }] : []),
    ...list(m.tool_calls).map((t) => {
      const call = obj(t);
      const fn = obj(call.function);
      return { type: "tool_use", id: str(call.id) || `toolu_${messageId().slice(4)}`, name: str(fn.name), input: parsedArgs(str(fn.arguments)) };
    }),
  ];
  return {
    id: messageId(),
    type: "message",
    role: "assistant",
    model,
    content,
    stop_reason: content.some((b) => b.type === "tool_use") ? "tool_use" : stopReason(choice.finish_reason),
    stop_sequence: null,
    usage: { input_tokens: Number(usage.prompt_tokens) || 0, output_tokens: Number(usage.completion_tokens) || 0 },
  };
}

/** The prompt's size from the engine's answer to `chatRequest(body, true)`. */
export const countFrom = (completion: unknown): Obj => ({ input_tokens: Number(obj(obj(completion).usage).prompt_tokens) || 0 });

/** An engine's error in the shape Anthropic's clients read. */
export function errorFrom(status: number, text: string): Obj {
  let message = text.trim();
  try {
    const e = JSON.parse(text) as unknown;
    message = str(obj(obj(e).error).message) || str(obj(e).error) || str(obj(e).detail) || message;
  } catch {
    // not JSON: the text as it is
  }
  const type = status === 400 || status === 422 ? "invalid_request_error" : status === 404 ? "not_found_error" : status === 429 ? "rate_limit_error" : "api_error";
  return { type: "error", error: { type, message: message || `HTTP ${status}` } };
}

const event = (name: string, data: Obj) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;

/**
 * A streamed chat completion, as the Messages stream's events: feed it the engine's bytes as they come (`push`), and
 * `end` once the engine is done. Text, thinking and each tool call become content blocks of their own, in order.
 */
export class MessageStream {
  private rest = "";
  private started = false;
  private ended = false;
  private block: { index: number; kind: "text" | "thinking" | "tool"; tool?: number } | null = null;
  private next = 0;
  private stop: string | null = null;
  private tools = false;
  private usage = { input_tokens: 0, output_tokens: 0 };
  private readonly model: string;

  constructor(model: string) {
    this.model = model;
  }

  private open(kind: "text" | "thinking" | "tool", start: Obj, tool?: number): string {
    const out = this.close();
    this.block = { index: this.next++, kind, tool };
    return out + event("content_block_start", { type: "content_block_start", index: this.block.index, content_block: start });
  }

  private close(): string {
    if (!this.block) return "";
    const out = event("content_block_stop", { type: "content_block_stop", index: this.block.index });
    this.block = null;
    return out;
  }

  private begin(): string {
    if (this.started) return "";
    this.started = true;
    const message = { id: messageId(), type: "message", role: "assistant", model: this.model, content: [], stop_reason: null, stop_sequence: null, usage: { ...this.usage } };
    return event("message_start", { type: "message_start", message });
  }

  private chunk(c: Obj): string {
    let out = this.begin();
    const usage = obj(c.usage);
    if (usage.prompt_tokens !== undefined) this.usage = { input_tokens: Number(usage.prompt_tokens) || 0, output_tokens: Number(usage.completion_tokens) || 0 };
    const choice = obj(list(c.choices)[0]);
    const d = obj(choice.delta);
    const thinking = reasoningOf(d);
    if (thinking) {
      if (this.block?.kind !== "thinking") out += this.open("thinking", { type: "thinking", thinking: "", signature: "" });
      out += event("content_block_delta", { type: "content_block_delta", index: this.block!.index, delta: { type: "thinking_delta", thinking } });
    }
    if (str(d.content)) {
      if (this.block?.kind !== "text") out += this.open("text", { type: "text", text: "" });
      out += event("content_block_delta", { type: "content_block_delta", index: this.block!.index, delta: { type: "text_delta", text: str(d.content) } });
    }
    for (const t of list(d.tool_calls).map(obj)) {
      const fn = obj(t.function);
      const index = typeof t.index === "number" ? t.index : 0;
      if (this.block?.kind !== "tool" || this.block.tool !== index) {
        this.tools = true;
        out += this.open("tool", { type: "tool_use", id: str(t.id) || `toolu_${messageId().slice(4)}`, name: str(fn.name), input: {} }, index);
      }
      if (str(fn.arguments)) out += event("content_block_delta", { type: "content_block_delta", index: this.block!.index, delta: { type: "input_json_delta", partial_json: str(fn.arguments) } });
    }
    if (choice.finish_reason) this.stop = stopReason(choice.finish_reason);
    return out;
  }

  /** The events for the next bytes of the engine's stream. */
  push(text: string): string {
    const lines = (this.rest + text).split("\n");
    this.rest = lines.pop() ?? "";
    let out = "";
    for (const line of lines) {
      const data = line.startsWith("data:") ? line.slice(5).trim() : "";
      if (!data || data === "[DONE]") continue;
      try {
        out += this.chunk(obj(JSON.parse(data)));
      } catch {
        // a line that isn't JSON carries nothing to pass on
      }
    }
    return out;
  }

  /** The closing events; once only. */
  end(): string {
    if (this.ended) return "";
    this.ended = true;
    const out = this.push("\n") + this.begin() + this.close();
    const stop_reason = this.tools ? "tool_use" : (this.stop ?? "end_turn");
    return out + event("message_delta", { type: "message_delta", delta: { stop_reason, stop_sequence: null }, usage: { ...this.usage } }) + event("message_stop", { type: "message_stop" });
  }
}
