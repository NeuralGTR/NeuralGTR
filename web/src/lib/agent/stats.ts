/**
 * What a NeuralGTR Code session has done so far, for the Inspector's overview (docs/product/desktop.md#inspector):
 * turns, tool calls by kind, files saved, commands and failures, subagents, and a rough context estimate.
 */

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
  /** Rough tokens in the conversation (about 4 characters a token), for the context bar. */
  tokens: number;
  /** Tokens the providers counted over every step, where they sent a count (`cached` is inside `input`). */
  usage: { input: number; output: number; cached: number };
}

const READS = new Set(["read_file", "read_files", "outline", "list_dir", "glob", "grep", "git_status", "git_diff"]);

export function sessionStats(items: AgentItem[]): SessionStats {
  const s: SessionStats = { turns: 0, toolCalls: 0, reads: 0, edits: 0, filesChanged: 0, commands: 0, failedCommands: 0, subagents: 0, errors: 0, startedAt: null, tokens: 0, usage: { input: 0, output: 0, cached: 0 } };
  const files = new Set<string>();
  let chars = 0;
  for (const it of items) {
    if (it.kind === "user") {
      if (!it.auto) s.turns++;
      s.startedAt ??= it.at;
      chars += it.text.length + (it.attachments ?? []).reduce((n, a) => n + (a.kind === "image" ? 4000 : a.text.length), 0);
    } else if (it.kind === "assistant") {
      chars += it.text.length + (it.reasoning?.length ?? 0);
      s.usage.input += it.usage?.input ?? 0;
      s.usage.output += it.usage?.output ?? 0;
      s.usage.cached += it.usage?.cached ?? 0;
    }
    else if (it.kind === "error") s.errors++;
    else if (it.kind === "plan") chars += it.plan.length;
    else if (it.kind === "tool") {
      s.toolCalls++;
      chars += JSON.stringify(it.args).length + (it.output?.length ?? 0);
      if (READS.has(it.name)) s.reads++;
      if (it.name === "task") s.subagents++;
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
  s.tokens = Math.round(chars / 4);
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
