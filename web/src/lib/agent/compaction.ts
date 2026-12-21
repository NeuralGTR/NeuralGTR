/**
 * Compaction for long Code sessions (docs/product/code.md#compaction): when what the next model call would
 * send nears the model's window, the work so far is folded into a structured checkpoint (objective,
 * requirements, decisions, files, done, open; the same format and prompt as a long chat's summary,
 * lib/chat/checkpoint.ts). The checkpoint, the user's own messages and the latest step go to the model instead
 * of the whole transcript, and the next compaction updates the checkpoint rather than starting over, so a
 * session can run for hours. The checkpoint is started in the background a little before it is needed
 * (`earlyCompactAtChars`), or when the user asks for it between turns (`/compact`), so the agent keeps working while it is written, and a step waits for it only when the
 * session reaches the limit first. Works with any model: the reply is read forgivingly and kept as free-form notes
 * when it has no sections; when compaction fails the loop carries on shortening old outputs (`fitMessages`).
 */

import type { StreamHandlers } from "@/lib/chat/api-client";
import { checkpointBlock, checkpointPrompt, cleanCheckpoint } from "@/lib/chat/checkpoint";

import type { AgentItem } from "./loop";
import { translator } from "@/lib/i18n/core";

export type CompactionItem = Extract<AgentItem, { kind: "compaction" }>;

/** Tokens kept free for the reply and the next steps: 15% of the window, at least 16K, at most half of it. */
export const reserveTokens = (contextTokens: number) => Math.min(Math.floor(contextTokens / 2), Math.max(16_000, Math.round(contextTokens * 0.15)));

/** About 3 characters a token, as `fitMessages` counts. */
const CHARS_PER_TOKEN = 3;

/**
 * The most tokens of a window a session fills before it is folded, however large the window is: past a few hundred
 * thousand, models follow the work less well, and every step pays for all of it again.
 */
export const MAX_FILLED = 400_000;

/** Past this many characters the next step waits for a checkpoint (one being written, or a new one). */
export const compactAtChars = (contextTokens: number) => {
  const window = Math.min(contextTokens, MAX_FILLED);
  return (window - reserveTokens(window)) * CHARS_PER_TOKEN;
};

/** Past this many characters (80% of `compactAtChars`) a checkpoint is started in the background while the agent works. */
export const earlyCompactAtChars = (contextTokens: number) => Math.floor(compactAtChars(contextTokens) * 0.8);

/** Fewer items than this since the last compaction (or failed try) and it waits: one huge output isn't worth a pass. */
const MIN_NEW_ITEMS = 4;

/** The latest finished compaction, or -1. Items before it are what it covers. */
export function lastCompaction(items: readonly AgentItem[]): number {
  return items.findLastIndex((it) => it.kind === "compaction" && it.status === "done");
}

/**
 * Whether to compact now: the messages are past the threshold (`early`: the one a background checkpoint starts at,
 * else the one a step waits at) and enough happened since the last try.
 */
export function shouldCompact(items: readonly AgentItem[], messageChars: number, contextTokens: number, early = false): boolean {
  if (messageChars <= (early ? earlyCompactAtChars : compactAtChars)(contextTokens)) return false;
  const lastTry = items.findLastIndex((it) => it.kind === "compaction");
  return items.length - (lastTry + 1) >= MIN_NEW_ITEMS;
}

/**
 * Where a new compaction goes: before the latest step (the last assistant reply and the tool results after it),
 * so the model still sees exactly what it just did, unless that step alone is a large part of the budget.
 */
export function compactionPoint(items: readonly AgentItem[], budgetChars: number): number {
  const from = lastCompaction(items) + 1;
  const last = items.findLastIndex((it) => it.kind === "assistant");
  if (last <= from) return items.length;
  const tail = items.slice(last).reduce((n, it) => n + (it.kind === "tool" ? it.output.length : it.kind === "assistant" ? it.text.length : 0), 0);
  return tail > budgetChars * 0.3 ? items.length : last;
}

/** Whether there is work to fold since the last checkpoint, for one asked for by hand (`/compact`). */
export const canCompact = (items: readonly AgentItem[]) =>
  items.slice(lastCompaction(items) + 1, items.findLastIndex((it) => it.kind === "assistant")).some((it) => it.kind === "assistant");

const clip = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, Math.floor(n * 0.6))}\n[…]\n${s.slice(-Math.floor(n * 0.4))}`);

/**
 * The items as text for the checkpoint prompt, within `budgetChars`, giving up detail in steps: tool outputs
 * clipped, then tool outputs left out (the call stays), then the user's messages and the agent's replies only.
 */
export function sessionTranscript(items: readonly AgentItem[], budgetChars: number): string {
  const levels: ((it: AgentItem) => string)[] = [1500, 300, 0, -1].map((out) => (it) => {
    switch (it.kind) {
      case "user":
        return it.auto ? "" : `User: ${clip(it.text, 4000)}`;
      case "assistant": {
        const calls = out < 0 ? "" : it.calls.map((c) => `\n→ ${c.name}(${clip(c.arguments, 300)})`).join("");
        return it.text || calls ? `Agent: ${clip(it.text, out < 0 ? 600 : 2000)}${calls}` : "";
      }
      case "tool":
        if (out < 0) return "";
        return out === 0 ? `[${it.name}: ${it.status}]` : `[${it.name} ${it.status}${it.exitCode ? `, exit ${it.exitCode}` : ""}]\n${clip(it.output, out)}`;
      case "plan":
        return `Plan (${it.status}):\n${clip(it.plan, 2000)}`;
      case "compaction":
        return "";
      case "checkpoint":
        return "";
      case "error":
        return `Error: ${clip(it.text, 300)}`;
    }
  });
  let text = "";
  for (const level of levels) {
    text = items.map(level).filter(Boolean).join("\n\n");
    if (text.length <= budgetChars) return text;
  }
  // Even the user's messages alone don't fit: keep the latest part.
  return text.slice(-budgetChars);
}

/** The user's own messages (not the app's notes), latest last, kept word for word next to the checkpoint. */
export function userMessages(items: readonly AgentItem[], maxChars = 6000): string {
  const out: string[] = [];
  let used = 0;
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it.kind !== "user" || it.auto) continue;
    const line = `- ${clip(it.text.trim(), 1500)}`;
    if (used + line.length > maxChars && out.length) break;
    out.unshift(line);
    used += line.length;
  }
  return out.join("\n");
}

/** The message that stands in for everything a compaction covers (the first after the system prompt). */
export function compactionMessage(items: readonly AgentItem[], at: number): string {
  const c = items[at] as CompactionItem;
  const said = userMessages(items.slice(0, at));
  return [
    "(Sent by NeuralGTR Code, not the user.)",
    checkpointBlock(c.text, "code"),
    said ? `The user's messages so far, latest last:\n${said}` : "",
    "Carry on from here: the work after this point follows.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

export interface CompactOptions {
  model: string;
  contextTokens: number;
  extra?: Record<string, unknown>;
  complete: (body: Record<string, unknown>, handlers: StreamHandlers, signal: AbortSignal) => Promise<void>;
  signal: AbortSignal;
}

/**
 * Starts folding the work since the last compaction into an updated checkpoint. Returns the compaction item (status
 * "running") and where it goes, for the caller to put in place right away, and `result`: the change that finishes it
 * (done with its text, or failed with the reason), or null when the session was stopped (take the item out). The
 * items it covers are fixed when it starts, so the agent can keep working while it is written.
 */
export function startCompaction(
  items: readonly AgentItem[],
  o: CompactOptions,
): { item: CompactionItem; point: number; result: Promise<Partial<CompactionItem> | null> } {
  const budget = Math.max(8000, Math.min(o.contextTokens * CHARS_PER_TOKEN * 0.6, 240_000));
  const prevAt = lastCompaction(items);
  const previous = prevAt >= 0 ? (items[prevAt] as CompactionItem).text : "";
  const point = compactionPoint(items, budget);
  const covered = items.slice(prevAt + 1, point);
  const item: CompactionItem = { kind: "compaction", id: Math.random().toString(36).slice(2, 10) + Date.now().toString(36), at: Date.now(), status: "running", text: "", steps: covered.length };
  const result = (async (): Promise<Partial<CompactionItem> | null> => {
  const t = translator("code");
    let reply = "";
    try {
      const prompt = checkpointPrompt(previous, sessionTranscript(covered, budget - previous.length), "code");
      await o.complete(
        { model: o.model, messages: [{ role: "user", content: prompt }], temperature: 0.2, max_tokens: 2500, ...o.extra },
        { onDelta: (t) => void (reply += t), onFinish: () => undefined, verbatim: true },
        o.signal,
      );
    } catch (e) {
      if (o.signal.aborted) return null;
      return { status: "failed", error: e instanceof Error ? e.message : String(e) };
    }
    const text = cleanCheckpoint(reply);
    return text ? { status: "done", text } : { status: "failed", error: t("compaction.noCheckpoint") };
  })();
  return { item, point, result };
}
