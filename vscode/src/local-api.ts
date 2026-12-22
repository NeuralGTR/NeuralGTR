/**
 * The local API as VS Code's chat uses it (docs/product/vscode.md#local-models-in-vs-codes-chat), without VS Code in it so
 * it can be tested against a real server: the models it offers, a chat turned into the API's request, and the reply read
 * back as text and tool calls. models.ts is the VS Code side.
 */
import http from "node:http";
import { Readable } from "node:stream";
import type { ReadableStream } from "node:stream/web";

import { estimateTokens } from "@/lib/chat/attachment-content";
import { ConnectionLost, readReply } from "@/lib/chat/sse";
import { answerRoom, modelsFrom, type LocalApiModel } from "@/lib/models/local-api";
import { repairToolCall, type ToolSchema } from "@/lib/tools/repair";

/** One piece of a message, as VS Code's parts say it. */
export type Part =
  | { type: "text"; text: string }
  | { type: "image"; mime: string; data: Uint8Array }
  | { type: "call"; id: string; name: string; input: unknown }
  | { type: "result"; id: string; parts: Part[] };

export interface Message {
  role: "system" | "user" | "assistant";
  parts: Part[];
}

export interface Tool {
  name: string;
  description: string;
  schema?: object;
}

/** Why the API didn't do what was asked: nothing answers there, it refused the key, or anything else (`detail`). */
export class ApiError extends Error {
  readonly why: "down" | "key" | "cut" | "other";
  constructor(why: ApiError["why"], detail = "") {
    super(detail || why);
    this.why = why;
  }
}

export interface Api {
  origin: string;
  key: string;
}

/**
 * One request. `http` rather than `fetch`, whose five-minute limits would end a chat while a large model is still being
 * loaded or a slow computer is still reading a long prompt.
 */
function send(api: Api, path: string, o: { body?: unknown; signal?: AbortSignal; timeout?: number }): Promise<http.IncomingMessage> {
  const body = o.body === undefined ? undefined : JSON.stringify(o.body);
  return new Promise((resolve, reject) => {
    const req = http.request(
      `${api.origin}${path}`,
      {
        method: body === undefined ? "GET" : "POST",
        headers: { authorization: `Bearer ${api.key}`, ...(body === undefined ? {} : { "content-type": "application/json", "content-length": Buffer.byteLength(body) }) },
        signal: o.signal,
        timeout: o.timeout,
      },
      resolve,
    );
    req.once("timeout", () => req.destroy(new Error("ETIMEDOUT")));
    req.on("error", (e: NodeJS.ErrnoException) => reject(o.signal?.aborted ? e : e.code === "ECONNREFUSED" ? new ApiError("down") : new ApiError("other", e.message)));
    req.end(body);
  });
}

/** An answer that isn't a success, as the reason. */
async function refused(res: http.IncomingMessage): Promise<ApiError> {
  let text = "";
  try {
    for await (const chunk of res) text += String(chunk);
  } catch {
    // What came is enough to say what happened.
  }
  if (res.statusCode === 401 || res.statusCode === 403) return new ApiError("key");
  let said: unknown;
  try {
    said = (JSON.parse(text) as { error?: { message?: unknown } }).error?.message;
  } catch {
    // Not the API's own JSON: the status says it.
  }
  return new ApiError("other", typeof said === "string" && said ? said : `HTTP ${res.statusCode}`);
}

/** The local models that can chat (never an embedding model). */
export async function listModels(api: Api, signal?: AbortSignal): Promise<LocalApiModel[]> {
  const res = await send(api, "/v1/models", { signal, timeout: 5000 });
  if (res.statusCode !== 200) throw await refused(res);
  let text = "";
  for await (const chunk of res) text += String(chunk);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new ApiError("other", "not JSON");
  }
  return modelsFrom(body).filter((m) => !m.endpoints || m.endpoints.includes("/v1/chat/completions"));
}

/** What VS Code is told a model takes and gives; a small window when the API doesn't say its context. */
export function limits(m: LocalApiModel): { input: number; output: number } {
  const context = m.context ?? 8192;
  const output = answerRoom(context);
  return { input: context - output, output };
}

const textOf = (parts: Part[]) => parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("");
const imagesOf = (parts: Part[], vision: boolean) =>
  vision ? parts.flatMap((p) => (p.type === "image" ? [{ type: "image_url", image_url: { url: `data:${p.mime};base64,${Buffer.from(p.data).toString("base64")}` } }] : [])) : [];

/** VS Code's messages as OpenAI's: tool results become messages of their own, right after the calls they answer. */
export function toMessages(messages: Message[], vision: boolean): object[] {
  return messages.flatMap((m): object[] => {
    const text = textOf(m.parts);
    if (m.role === "assistant") {
      const calls = m.parts.flatMap((p) => (p.type === "call" ? [{ id: p.id, type: "function", function: { name: p.name, arguments: JSON.stringify(p.input ?? {}) } }] : []));
      return text || calls.length ? [{ role: "assistant", content: text, ...(calls.length ? { tool_calls: calls } : {}) }] : [];
    }
    const results = m.parts.flatMap((p) => (p.type === "result" ? [p] : []));
    // A tool message holds text only, so a picture a tool returned goes with the message after it.
    const images = [...results.flatMap((r) => imagesOf(r.parts, vision)), ...imagesOf(m.parts, vision)];
    const own = images.length ? [{ role: m.role, content: [...(text ? [{ type: "text", text }] : []), ...images] }] : text ? [{ role: m.role, content: text }] : [];
    return [...results.map((r) => ({ role: "tool", tool_call_id: r.id, content: textOf(r.parts) })), ...own];
  });
}

const toolSchemas = (tools: readonly Tool[]): ToolSchema[] =>
  tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: (t.schema ?? { type: "object", properties: {} }) as Record<string, unknown> } }));

/** The settings an extension may pass on with its request; anything else is left out. */
const PASSED = ["temperature", "top_p", "max_tokens", "stop", "seed"];

export interface ChatRequest {
  model: { id: string; vision: boolean };
  messages: Message[];
  tools: readonly Tool[];
  /** The model must call a tool. */
  required: boolean;
  options?: Readonly<Record<string, unknown>>;
}

export function toBody(r: ChatRequest): Record<string, unknown> {
  return {
    ...Object.fromEntries(Object.entries(r.options ?? {}).filter(([k]) => PASSED.includes(k))),
    model: r.model.id,
    messages: toMessages(r.messages, r.model.vision),
    stream: true,
    ...(r.tools.length ? { tools: toolSchemas(r.tools), tool_choice: r.required ? "required" : "auto" } : {}),
  };
}

/** Sends a chat and hands on its reply as it comes; tool calls come whole, at the end, with common slips repaired. */
export async function chat(api: Api, r: ChatRequest, on: { text: (text: string) => void; call: (id: string, name: string, input: object) => void }, signal: AbortSignal): Promise<void> {
  const res = await send(api, "/v1/chat/completions", { body: toBody(r), signal });
  if (res.statusCode !== 200) throw await refused(res);
  const tools = toolSchemas(r.tools);
  try {
    await readReply(Readable.toWeb(res) as ReadableStream as globalThis.ReadableStream<Uint8Array<ArrayBuffer>>, {
      // The reply is often code VS Code writes to a file: exactly as the model wrote it.
      verbatim: true,
      onDelta: on.text,
      onFinish: (_reason, _usage, calls) => {
        for (const c of calls) {
          const fixed = repairToolCall(c, tools);
          // One that can't be read goes on empty: VS Code's own check tells the model what is missing.
          on.call(c.id, fixed.name, fixed.ok ? fixed.args : {});
        }
      },
    });
  } catch (e) {
    if (signal.aborted) throw e;
    throw e instanceof ConnectionLost ? new ApiError("cut") : new ApiError("other", e instanceof Error ? e.message : String(e));
  }
}

/** About how many tokens a message takes; a picture as many as most local vision models use for one. */
export const tokensOf = (parts: Part[]): number => parts.reduce((n, p) => n + partTokens(p), 0);

function partTokens(p: Part): number {
  if (p.type === "text") return estimateTokens(p.text);
  if (p.type === "image") return 1024;
  if (p.type === "call") return estimateTokens(p.name + JSON.stringify(p.input ?? {}));
  return tokensOf(p.parts);
}
