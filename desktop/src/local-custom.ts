/**
 * Custom local models (docs/product/local-models.md#your-own-models): how one's instructions and settings go into a request,
 * and the file one is shared as. local-core.ts keeps the list and local-runner.ts applies it in the gateway, so chats,
 * Code, the local API and a server all answer the same way. Pure.
 */

import { cleanCustom, type CustomOptions } from "@/lib/models/local-custom";

import { readZip, writeZip } from "./code/zip.js";

type Body = Record<string, unknown>;

/** The settings' names in each format. Anthropic's has no others, and always names `max_tokens` itself. */
const CHAT: Partial<Record<keyof CustomOptions, string[]>> = {
  temperature: ["temperature"],
  topP: ["top_p"],
  topK: ["top_k"],
  minP: ["min_p"],
  // llama-server's name, and MLX's.
  repeatPenalty: ["repeat_penalty", "repetition_penalty"],
  maxTokens: ["max_tokens", "max_completion_tokens"],
};
const NAMES: Record<string, typeof CHAT> = {
  "/v1/chat/completions": CHAT,
  "/v1/completions": CHAT,
  "/v1/responses": { temperature: CHAT.temperature, topP: CHAT.topP, maxTokens: ["max_output_tokens"] },
  "/v1/messages": { temperature: CHAT.temperature, topP: CHAT.topP, topK: CHAT.topK },
};

const text = (t: string) => ({ type: "text", text: t });
const isSystem = (m: unknown): m is { role: string; content: unknown } => !!m && typeof m === "object" && ["system", "developer"].includes((m as { role?: string }).role ?? "");

/** The model's own instructions, then the caller's: both hold, and the caller's come last. */
function before(own: string, theirs: unknown): unknown {
  if (typeof theirs === "string" && theirs) return `${own}\n\n${theirs}`;
  return Array.isArray(theirs) ? [text(own), ...(theirs as unknown[])] : own;
}

/** A request with a custom model's instructions, and its settings where the request doesn't set them itself. */
export function applyCustom(path: string, body: Body, custom: { system: string; options: CustomOptions }): Body {
  const out: Body = { ...body };
  for (const [key, names] of Object.entries(NAMES[path] ?? {})) {
    const value = custom.options[key as keyof CustomOptions];
    if (value === undefined || names.some((n) => out[n] !== undefined && out[n] !== null)) continue;
    // One name for a limit; both engines' names for the penalty, since each ignores the other's.
    for (const n of key === "repeatPenalty" ? names : names.slice(0, 1)) out[n] = value;
  }
  const { system } = custom;
  if (!system) return out;
  if (path === "/v1/chat/completions" && Array.isArray(out.messages)) {
    const [head, ...rest] = out.messages as unknown[];
    out.messages = isSystem(head) ? [{ ...head, content: before(system, head.content) }, ...rest] : [{ role: "system", content: system }, ...(out.messages as unknown[])];
  } else if (path === "/v1/responses") out.instructions = before(system, out.instructions);
  else if (path === "/v1/messages" || path === "/v1/messages/count_tokens") out.system = before(system, out.system);
  return out;
}

// ---- The file one is shared as: a zip with model.json and the adapter. The base is named, never included. ----

export const SHARED_EXT = "ngtrmodel";
/** Adapters are tens to hundreds of megabytes; a file past this isn't one. */
export const MAX_SHARED = 2_000_000_000;
const FORMAT = 1;
const ADAPTER = "adapter.gguf";

export interface SharedModel {
  name: string;
  system: string;
  options: CustomOptions;
  scale: number;
  base: { name: string; repo: string | null; quant: string | null };
  adapter: { name: string; data: Buffer } | null;
}

export function writeShared(m: SharedModel): Buffer {
  const { adapter, ...about } = m;
  const json = JSON.stringify({ format: FORMAT, ...about, adapter: adapter?.name ?? null }, null, 2);
  // Weights don't get smaller, so the adapter is stored as it is.
  return writeZip([{ name: "model.json", data: Buffer.from(json) }, ...(adapter ? [{ name: ADAPTER, data: adapter.data, store: true }] : [])]);
}

/** A shared model, checked; null when the file isn't one, or was made by a newer version. */
export function readShared(file: Buffer): SharedModel | null {
  try {
    const entries = readZip(file, MAX_SHARED);
    const json = JSON.parse(entries.find((e) => e.name === "model.json")?.data.toString("utf8") ?? "") as Body;
    const own = cleanCustom(json);
    const base = json.base as { name?: unknown; repo?: unknown; quant?: unknown } | undefined;
    if (json.format !== FORMAT || !own || typeof base?.name !== "string") return null;
    const word = (v: unknown) => (typeof v === "string" && v.length <= 200 ? v : null);
    const data = entries.find((e) => e.name === ADAPTER)?.data;
    if (!data !== (json.adapter === null)) return null;
    return { ...own, base: { name: base.name.slice(0, 200), repo: word(base.repo), quant: word(base.quant) }, adapter: data ? { name: word(json.adapter) ?? ADAPTER, data } : null };
  } catch {
    return null;
  }
}
