/**
 * What a NeuralGTR Code session has done so far, for the Inspector's overview (docs/product/code.md#inspector):
 * turns, tool calls by kind, files saved, commands and failures, subagents, and a rough context estimate.
 */

import { compactionMessage, lastCompaction } from "./compaction";
import { usageOf } from "./limits";
import { toolEdits, type AgentItem } from "./loop";
import { formatter, translator } from "@/lib/i18n/core";

export interface SessionStats {
  turns: number;
  toolCalls: number;
  reads: number;
  edits: number;
  filesChanged: number;
  commands: number;
  failedCommands: number;
  subagents: number;
  errors: number;
  startedAt: number | null;
  /** Tokens subagents used over their own steps, apart from the session's `usage`. */
  subagentTokens: number;
  /** Rough tokens the next request carries (`contextParts`), for the context bar. */
  tokens: number;
  /** Tokens the providers counted over every step, where they sent a count (`cached` is inside `input`). */
  usage: { input: number; output: number; cached: number };
}

const READS = new Set(["read_file", "read_files", "outline", "list_dir", "glob", "grep", "git_status", "git_diff"]);
const COMMANDS = new Set(["run_command", "start_background", "read_background", "stop_background", "run_terminal", "read_terminal"]);
const WEB = new Set(["web_search", "fetch_url"]);

export type ContextPart = "instructions" | "summary" | "messages" | "files" | "images" | "replies" | "thinking" | "reading" | "edits" | "commands" | "web" | "subagents" | "tools";

/** A picture's share of the window, roughly: providers count about a thousand tokens for one of this size. */
const IMAGE_CHARS = 4000;

/**
 * What the model's window holds now, by what took it, largest first (docs/product/code.md#inspector): the same items
 * `toMessages` sends, so nothing before the last summary counts. About 4 characters a token; `instructions` (the
 * system prompt, AGENTS.md and the tools' definitions) is what the provider counted on the last step beyond the rest.
 */
export function contextParts(items: readonly AgentItem[]): { part: ContextPart; tokens: number }[] {
  const chars = new Map<ContextPart, number>();
  let total = 0;
  const add = (part: ContextPart, n: number) => {
    if (n <= 0) return;
    chars.set(part, (chars.get(part) ?? 0) + n);
    total += n;
  };
  const from = lastCompaction(items);
  if (from >= 0) add("summary", compactionMessage(items, from).length);
  // Reasoning goes back to the model only within the turn it was written in.
  const turn = items.findLastIndex((it) => it.kind === "user" && !it.auto);
  let instructions = 0;
  for (let i = from + 1; i < items.length; i++) {
    const it = items[i];
    if (it.kind === "user") {
      add("messages", it.text.length);
      for (const a of it.attachments ?? []) add(a.kind === "image" ? "images" : "files", a.kind === "image" ? IMAGE_CHARS : a.text.length);
    } else if (it.kind === "assistant") {
      // Counted before this step's own reply is added: `input` is what was sent for it.
      if (it.usage?.input) instructions = Math.max(0, it.usage.input * 4 - total);
      add("replies", it.text.length);
      if (it.calls.length && i > turn) add("thinking", it.reasoning?.length ?? 0);
    } else if (it.kind === "tool") {
      const part = READS.has(it.name) ? "reading" : COMMANDS.has(it.name) ? "commands" : WEB.has(it.name) ? "web" : it.name === "task" ? "subagents" : toolEdits(it).length ? "edits" : "tools";
      add(part, JSON.stringify(it.args).length + (it.output?.length ?? 0));
      if (it.image) add("images", IMAGE_CHARS);
    }
  }
  if (instructions) chars.set("instructions", instructions);
  return [...chars].map(([part, n]) => ({ part, tokens: Math.round(n / 4) })).sort((a, b) => b.tokens - a.tokens);
}

/** Subagents started in these steps, and by those subagents. */
const subagentsIn = (items: readonly AgentItem[]): number => items.reduce((n, it) => (it.kind === "tool" ? n + (it.name === "task" ? 1 : 0) + subagentsIn(it.sub ?? []) : n), 0);

export function sessionStats(items: AgentItem[]): SessionStats {
  const s: SessionStats = { turns: 0, toolCalls: 0, reads: 0, edits: 0, filesChanged: 0, commands: 0, failedCommands: 0, subagents: 0, errors: 0, startedAt: null, subagentTokens: 0, tokens: 0, usage: { input: 0, output: 0, cached: 0 } };
  const files = new Set<string>();
  for (const it of items) {
    if (it.kind === "user") {
      if (!it.auto) s.turns++;
      s.startedAt ??= it.at;
    } else if (it.kind === "assistant") {
      s.usage.input += it.usage?.input ?? 0;
      s.usage.output += it.usage?.output ?? 0;
      s.usage.cached += it.usage?.cached ?? 0;
    }
    else if (it.kind === "error") s.errors++;
    else if (it.kind === "tool") {
      s.toolCalls++;
      if (it.sub) s.subagentTokens += usageOf(it.sub).tokens;
      if (READS.has(it.name)) s.reads++;
      s.subagents += subagentsIn([it]);
      if (it.name === "run_command" && it.status !== "denied") {
        s.commands++;
        if (it.status === "error" || (it.exitCode !== undefined && it.exitCode !== 0)) s.failedCommands++;
      }
      const changed = toolEdits(it);
      if (changed.length) s.edits++;
      for (const e of changed) files.add(e.path);
    }
  }
  s.filesChanged = files.size;
  s.tokens = contextParts(items).reduce((n, p) => n + p.tokens, 0);
  return s;
}

/** "just now", "5 min ago", "2 h ago", else the date. */
export function ago(at: number, now = Date.now()): string {
  const t = translator("common");
  const m = Math.floor((now - at) / 60_000);
  if (m < 1) return t("ago.justNow");
  if (m < 60) return t("ago.minutes", { count: m });
  if (m < 24 * 60) return t("ago.hours", { count: Math.round(m / 60) });
  return formatter().dateTime(at, "short");
}
