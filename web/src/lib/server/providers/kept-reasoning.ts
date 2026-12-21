import "server-only";

import { createHash } from "node:crypto";

import type { ResolvedConnection } from "@/lib/models/providers";

import type { OpenAIMessage } from "./shared";

/**
 * Reasoning kept between the steps of a reply that calls tools (docs/product/providers.md#reasoning-between-tool-steps).
 * Providers that sign or encrypt a model's reasoning want it back, unchanged, with the results of the calls it led to;
 * the app's own format has no place for it. So it is kept here, in this process's memory, for a short while, keyed by
 * the connection's key, the model and the call id, and the adapters put it back in the next request. Nothing is written
 * to disk or sent anywhere but to the provider it came from; an unknown or expired call id sends no reasoning.
 *
 * Reasoning a provider sends as plain text (`reasoning_content`) needs none of this: the agent loop has it and sends
 * it back itself (lib/agent/loop.ts `toMessages`), and `takesReasoning` says who gets it.
 */

type Conn = Pick<ResolvedConnection, "id" | "key" | "baseUrl">;

/** Long enough for a step that waits on the user's OK or a slow test run. */
const KEEP_MS = 2 * 60 * 60_000;
const KEEP_CHARS = 48_000_000;

const kept = new Map<string, { at: number; size: number; value: unknown }>();
let total = 0;

const keyFor = (conn: Conn, model: string, callId: string) =>
  createHash("sha256").update(JSON.stringify([conn.baseUrl, conn.id, conn.key, model, callId])).digest("base64");

function drop(key: string) {
  total -= kept.get(key)?.size ?? 0;
  kept.delete(key);
}

export function keepReasoning(conn: Conn, model: string, callId: string, value: unknown): void {
  if (!callId) return;
  const now = Date.now();
  // Oldest first (a Map keeps insertion order): expired ones, then whatever is over the size cap.
  for (const [k, v] of kept) {
    if (now - v.at <= KEEP_MS) break;
    drop(k);
  }
  const key = keyFor(conn, model, callId);
  drop(key);
  const size = JSON.stringify(value).length;
  kept.set(key, { at: now, size, value });
  total += size;
  for (const k of kept.keys()) {
    if (total <= KEEP_CHARS) break;
    drop(k);
  }
}

export function keptReasoning<T>(conn: Conn, model: string, callId: string): T | null {
  const hit = kept.get(keyFor(conn, model, callId));
  return hit && Date.now() - hit.at <= KEEP_MS ? (hit.value as T) : null;
}

/** The messages without any reasoning on them, for a server that doesn't take it. */
export function withoutReasoning(messages: readonly OpenAIMessage[]): OpenAIMessage[] {
  return messages.map((m) => {
    if (m.role !== "assistant") return m;
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { reasoning_content, reasoning_details, ...rest } = m;
    return { ...rest, ...(rest.tool_calls ? { tool_calls: rest.tool_calls.map(({ id, type, function: f }) => ({ id, type, function: f })) } : {}) };
  });
}

/** Whether any message carries reasoning (`withoutReasoning` would change something). */
export const hasReasoning = (messages: readonly OpenAIMessage[]) =>
  messages.some((m) => m.role === "assistant" && (m.reasoning_content !== undefined || m.reasoning_details !== undefined || !!m.tool_calls?.some((c) => c.extra_content !== undefined)));

/**
 * OpenAI-compatible providers that take a model's plain-text reasoning back as `reasoning_content`: the ones whose
 * models are built for it (DeepSeek and Kimi refuse a tool loop without it), and endpoints that may be a llama-server
 * or vLLM. The others reject fields they don't list, or have no use for it.
 */
const TAKES_REASONING = new Set<ResolvedConnection["kind"]>(["custom", "deepseek", "moonshot", "zai", "minimax", "qwen", "openrouter", "fireworks", "siliconflow", "novita"]);
export const takesReasoning = (kind: ResolvedConnection["kind"]) => TAKES_REASONING.has(kind);

// --- What an OpenAI-compatible provider adds to its replies -----------------------------------------------------------

/** A reply's own extras: OpenRouter's `reasoning_details`, and Gemini's signature on each tool call (`extra_content`). */
interface Extras {
  details?: unknown[];
  calls?: Record<string, unknown>;
}

/** Puts back what this provider sent with the calls in `messages` (its `reasoning_details` replace the plain text). */
export function restoreExtras(conn: Conn, model: string, messages: readonly OpenAIMessage[]): OpenAIMessage[] {
  return messages.map((m) => {
    const first = m.role === "assistant" ? m.tool_calls?.[0]?.id : undefined;
    const extras = first ? keptReasoning<Extras>(conn, model, first) : null;
    if (!extras) return m;
    const out: OpenAIMessage = { ...m, tool_calls: m.tool_calls!.map((c) => (extras.calls?.[c.id] !== undefined ? { ...c, extra_content: extras.calls[c.id] } : c)) };
    if (extras.details) {
      delete out.reasoning_content;
      out.reasoning_details = extras.details;
    }
    return out;
  });
}

interface Delta {
  reasoning_details?: unknown;
  tool_calls?: { index?: number; id?: string; extra_content?: unknown }[];
}

/** Collects a reply's extras from its deltas (or a whole message) and keeps them once it has called tools. */
export class ExtrasCollector {
  private details: Record<string, unknown>[] = [];
  private ids: string[] = [];
  private signed: unknown[] = [];

  add(d: Delta | undefined): void {
    for (const [i, c] of (d?.tool_calls ?? []).entries()) {
      const at = c.index ?? i;
      if (c.id) this.ids[at] = c.id;
      if (c.extra_content !== undefined) this.signed[at] = c.extra_content;
    }
    if (!Array.isArray(d?.reasoning_details)) return;
    for (const raw of d.reasoning_details as unknown[]) {
      if (!raw || typeof raw !== "object") continue;
      const part = raw as Record<string, unknown>;
      const last = this.details.at(-1);
      // Text comes in pieces: the pieces of one block are joined, its signature arriving with the last.
      if (last && part.type !== "reasoning.encrypted" && last.type === part.type && (last.index ?? 0) === (part.index ?? 0) && !last.signature) {
        for (const [k, v] of Object.entries(part)) {
          if ((k === "text" || k === "summary") && typeof v === "string") last[k] = `${typeof last[k] === "string" ? last[k] : ""}${v}`;
          else if (v !== null && v !== undefined) last[k] = v;
        }
      } else this.details.push({ ...part });
    }
  }

  keep(conn: Conn, model: string): void {
    const first = this.ids.find(Boolean);
    if (!first) return;
    const calls = Object.fromEntries(this.ids.flatMap((id, i) => (id && this.signed[i] !== undefined ? [[id, this.signed[i]]] : [])));
    const extras: Extras = { ...(this.details.length ? { details: this.details } : {}), ...(Object.keys(calls).length ? { calls } : {}) };
    if (extras.details || extras.calls) keepReasoning(conn, model, first, extras);
  }
}
