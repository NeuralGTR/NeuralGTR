/**
 * Compaction for long Code sessions (docs/product/code.md#compaction): when what the next model call would
 * send nears the model's window, the work so far is folded into a structured checkpoint (objective,
 * requirements, decisions, files, done, open; the same format and prompt as a long chat's summary,
 * lib/chat/checkpoint.ts). The checkpoint, the user's own messages and the latest step go to the model instead
 * of the whole transcript, and the next compaction updates the checkpoint rather than starting over, so a
 * session can run for hours. The checkpoint is started in the background a little before it is needed
 * (`earlyCompactAtChars`), or when the user asks for it between turns (`/compact`), so the agent keeps working while it is written, and a step waits for it only when the
 * session reaches the limit first. Works with any model: the reply is read forgivingly and kept as free-form notes
 * when it has no sections, and when the model writes none the app writes one from the session itself (`appCheckpoint`),
 * so a session never stalls on it. Thinking is off for it: it isn't a problem to reason about, and a model that did spent
 * its whole reply thinking.
 */

import type { StreamHandlers } from "@/lib/chat/api-client";
import { CHECKPOINT_WORDS, SECTIONS, checkpointBlock, checkpointPrompt, cleanCheckpoint, formatCheckpoint, parseCheckpoint, type Checkpoint } from "@/lib/chat/checkpoint";
import { effortLevels } from "@/lib/models/model-strengths";
import { isExternalModel } from "@/lib/models/providers";

import { CHARS_PER_TOKEN, messageChars, replyTokens, type Message } from "@/lib/chat/fit";
import type { AgentItem } from "./loop";
import { toolKind, type ToolSpec } from "./tools";

export type CompactionItem = Extract<AgentItem, { kind: "compaction" }>;

/** Tokens kept free for the reply and the next steps: 15% of the window, at least 16K, at most half of it. */
export const reserveTokens = (contextTokens: number) => Math.min(Math.floor(contextTokens / 2), Math.max(16_000, Math.round(contextTokens * 0.15)));

/**
 * The most tokens of a window a session fills before it is folded, however large the window is: past a few hundred
 * thousand, models follow the work less well, and every step pays for all of it again.
 */
export const MAX_FILLED = 400_000;

/** Past this many characters the next step waits for a checkpoint (one being written, or a new one). */
export const compactAtChars = (contextTokens: number, perToken = CHARS_PER_TOKEN) => {
  const window = Math.min(contextTokens, MAX_FILLED);
  return Math.floor((window - reserveTokens(window)) * perToken);
};

/** Past this many characters (80% of `compactAtChars`) a checkpoint is started in the background while the agent works. */
export const earlyCompactAtChars = (contextTokens: number, perToken = CHARS_PER_TOKEN) => Math.floor(compactAtChars(contextTokens, perToken) * 0.8);

/** Fewer items than this since the last compaction (or failed try) and it waits: one huge output isn't worth a pass. */
const MIN_NEW_ITEMS = 4;

/** The latest finished compaction, or -1. Items before it are what it covers. */
export function lastCompaction(items: readonly AgentItem[]): number {
  return items.findLastIndex((it) => it.kind === "compaction" && it.status === "done");
}

/**
 * Whether to compact now: the messages are past the threshold (`early`: the one a background checkpoint starts at,
 * else the one a step waits at), enough happened since the last try, and what would be folded (`fresh`: all but the
 * system prompt and the tools) is a real part of it. When a small window is mostly the project's instructions, folding
 * the little that is left again and again would free nothing.
 */
export function shouldCompact(items: readonly AgentItem[], size: { chars: number; fresh: number }, at: { window: number; perToken?: number }, early = false): boolean {
  const limit = (early ? earlyCompactAtChars : compactAtChars)(at.window, at.perToken);
  if (size.chars <= limit || size.fresh < limit * 0.25) return false;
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

/** Checkpoint sections the app fills in itself keep only the newest. */
const newest = (list: string[], n: number) => [...new Set(list)].slice(-n);
const line = (s: string, n: number) => clip(s.replace(/\s+/g, " ").trim(), n).replace(/\n/g, " ");

/**
 * The checkpoint written by the app, when the model wrote none (it answered with nothing, or its server failed): what
 * the session's own record shows, with what the last checkpoint held. Plainer than a model's, but nothing is lost
 * that the agent needs to go on: the task, the files, the commands and how they ended, and where it was.
 */
export function appCheckpoint(previous: string, covered: readonly AgentItem[]): string {
  const before: Checkpoint = (previous && parseCheckpoint(previous)) || {};
  const files: string[] = [];
  const done: string[] = [];
  const failed: string[] = [];
  for (const it of covered) {
    if (it.kind !== "tool") continue;
    const path = typeof it.args.path === "string" ? it.args.path : "";
    if (it.status === "done" && path) files.push(toolKind(it.name) === "edit" ? `${path}: changed` : `${path}: read`);
    if (it.name === "run_command" && (it.status === "done" || it.status === "error")) {
      const command = line(String(it.args.command ?? ""), 120);
      if (it.exitCode || it.status === "error") failed.push(`\`${command}\` failed${it.exitCode ? ` (exit ${it.exitCode})` : ""}`);
      else done.push(`Ran \`${command}\``);
    }
    if (it.name === "task" && it.status === "done" && it.output) done.push(`Subagent: ${line(it.output, 300)}`);
  }
  const changed = files.filter((f) => f.endsWith(": changed"));
  const read = files.filter((f) => !changed.includes(f) && !changed.includes(f.replace(/: read$/, ": changed")));
  const first = covered.find((it) => it.kind === "user" && !it.auto);
  const plan = covered.findLast((it) => it.kind === "plan" && it.status === "approved");
  const said = covered.flatMap((it) => (it.kind === "assistant" && it.text.trim() ? [line(it.text, 500)] : []));
  const out: Checkpoint = {
    objective: before.objective ?? (first?.kind === "user" ? [line(first.text, 500)] : []),
    requirements: before.requirements ?? [],
    decisions: [...(before.decisions ?? []), ...(plan?.kind === "plan" ? [`Approved plan: ${line(plan.plan, 1200)}`] : [])],
    sources: newest([...(before.sources ?? []), ...read, ...changed], 15),
    done: newest([...(before.done ?? []), ...done, ...said.slice(0, -1).slice(-4)], 20),
    open: newest([...(before.open ?? []).slice(-3), ...failed.slice(-3), ...(said.length ? [`Last said: ${said.at(-1)}`] : [])], 8),
  };
  // Free-form notes from before (no sections) are carried whole.
  const notes = previous && !Object.keys(before).length ? `${clip(previous, 4000)}\n\n` : "";
  return notes + formatCheckpoint(out);
}

/** The request fields for a checkpoint: the model's own, with thinking off, or at its lowest effort where that is how it is set. */
export function withoutThinking(model: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const { reasoning_effort: effort, chat_template_kwargs: kwargs, max_tokens: _max, ...rest } = extra;
  void _max;
  const lowest = isExternalModel(model) ? (effort ? "low" : undefined) : effortLevels({ id: model })[0];
  // Qwen's templates refuse `enable_thinking` beside an effort.
  return lowest ? { ...rest, reasoning_effort: lowest } : { ...rest, chat_template_kwargs: { ...(kwargs as object | undefined), enable_thinking: false } };
}

/** Asks for the checkpoint at the end of the conversation itself, which the server has already read. */
const inlinePrompt = () =>
  [
    "(Sent by NeuralGTR Code, not the user.) The conversation is nearly as long as you can read, so everything above will be replaced by a checkpoint you write now. Don't call any tool and don't go on with the task in this reply: write only the checkpoint.",
    `Keep every fact, name, path, decision and instruction needed to carry on. Write these sections as short bullet points, leaving out a section with nothing in it, at most about ${CHECKPOINT_WORDS.code} words in all:`,
    ...SECTIONS.map((s) => `## ${s.title}\n- ${s.hint.code}`),
  ].join("\n\n");

export interface CompactOptions {
  model: string;
  contextTokens: number;
  extra?: Record<string, unknown>;
  complete: (body: Record<string, unknown>, handlers: StreamHandlers, signal: AbortSignal) => Promise<void>;
  signal: AbortSignal;
  /**
   * The conversation as it was last sent, for a model on this computer: asked for the checkpoint at its end, the server
   * reads only the question. A prompt of its own would be read from the start, minutes for a long session on a laptop.
   */
  history?: { messages: Message[]; tools?: ToolSpec[] };
}

/** Tokens a checkpoint may take: room for a model that thinks whatever it is told. */
const CHECKPOINT_TOKENS = 6000;

/**
 * Starts folding the work since the last compaction into an updated checkpoint. Returns the compaction item (status
 * "running") and where it goes, for the caller to put in place right away, and `result`: the change that finishes it
 * (its text, from the model or from the app when the model wrote none), or null when the session was stopped (take the
 * item out). The items it covers are fixed when it starts, so the agent can keep working while it is written.
 */
export function startCompaction(
  items: readonly AgentItem[],
  o: CompactOptions,
): { item: CompactionItem; point: number; result: Promise<Partial<CompactionItem> | null> } {
  const budget = Math.max(6000, Math.min(o.contextTokens * CHARS_PER_TOKEN * 0.6, 240_000));
  const prevAt = lastCompaction(items);
  const previous = prevAt >= 0 ? (items[prevAt] as CompactionItem).text : "";
  const point = compactionPoint(items, budget);
  const covered = items.slice(prevAt + 1, point);
  const item: CompactionItem = { kind: "compaction", id: Math.random().toString(36).slice(2, 10) + Date.now().toString(36), at: Date.now(), status: "running", text: "", steps: covered.length };
  const result = (async (): Promise<Partial<CompactionItem> | null> => {
    let reply = "";
    try {
      const messages: Message[] = o.history
        ? [...o.history.messages, { role: "user", content: inlinePrompt() }]
        : [{ role: "user", content: checkpointPrompt(previous, sessionTranscript(covered, budget - previous.length), "code") }];
      const room = Math.floor(o.contextTokens - messageChars(messages) / CHARS_PER_TOKEN);
      await o.complete(
        {
          model: o.model,
          messages,
          // Listed as in the steps, so the start of the prompt is the same; a call made instead of a checkpoint is dropped.
          ...(o.history?.tools ? { tools: o.history.tools } : {}),
          temperature: 0.2,
          ...withoutThinking(o.model, o.extra),
          max_tokens: Math.max(replyTokens(o.contextTokens) / 2, Math.min(CHECKPOINT_TOKENS, room)) | 0,
        },
        { onDelta: (t) => void (reply += t), onRestart: () => void (reply = ""), onFinish: () => undefined, verbatim: true },
        o.signal,
      );
    } catch {
      if (o.signal.aborted) return null;
      reply = "";
    }
    if (o.signal.aborted) return null;
    const written = cleanCheckpoint(reply);
    // Inside the conversation, a model may go on with the task instead: only sections count there.
    const text = o.history && !parseCheckpoint(reply) ? null : written;
    return text ? { status: "done", text } : { status: "done", text: appCheckpoint(previous, covered), byApp: true };
  })();
  return { item, point, result };
}
