import type { ChatMessage, CodeRun } from "@/types/chat";
import { formatter, translator } from "@/lib/i18n/core";

/**
 * How a chat's tool calls are shown (docs/product/web.md#tools): a run of them (Python, web, memory, computer access,
 * MCP, skills) folds into one quiet line that opens to their cards, like Code's transcript (lib/agent/transcript.ts).
 * A picture or video the model made, and an MCP server's app, stay on their own card, open: they are the answer, not a step.
 */

export type ToolRunMessage = ChatMessage & { codeRun: CodeRun };

export type ChatEntry = { kind: "message"; message: ChatMessage } | { kind: "tools"; id: string; runs: ToolRunMessage[] };

const folds = (m: ChatMessage): m is ToolRunMessage => !!m.codeRun && !m.codeRun.media && !m.codeRun.app;

/** An assistant message that only called tools: nothing to read, no thinking, no versions to switch between. */
const onlyCalls = (m: ChatMessage, streaming: boolean) =>
  m.role === "assistant" && !streaming && !!m.toolCalls?.length && !m.content.trim() && !m.reasoning?.trim() && !m.search && !m.branches;

/**
 * The chat's rows: each message as itself, except tool runs, which become one `tools` row together with the call-only
 * assistant messages that start and join them. Its id is its first run's, so an open row stays open while more join it.
 * `streamingId` is the reply being written now, which always shows (its dots or words).
 */
export function chatEntries(messages: readonly ChatMessage[], streamingId?: string): ChatEntry[] {
  const out: ChatEntry[] = [];
  let run: ToolRunMessage[] | null = null;
  const flush = () => {
    if (run) out.push({ kind: "tools", id: run[0].id, runs: run });
    run = null;
  };
  messages.forEach((m, i) => {
    const next = messages[i + 1];
    if (folds(m)) {
      run ??= [];
      run.push(m);
      return;
    }
    // A reply that only calls tools shows nothing: it joins the run it starts or continues. The last message keeps its actions (Regenerate).
    if (next && (run || folds(next)) && onlyCalls(m, m.id === streamingId)) return;
    flush();
    out.push({ kind: "message", message: m });
  });
  flush();
  return out;
}

/** Part of the model's turn: its replies, tool rows and made pictures (anything but a message the user wrote). */
const turnPart = (e: ChatEntry) => e.kind === "tools" || e.message.role === "assistant" || !!e.message.codeRun;

/**
 * Whether `next` carries on the same turn as `e` ("Let me search", the search row, the answer): the list sets such
 * rows close together, and a reply with more of its turn after it leaves its actions to the turn's last message.
 */
export const sameTurn = (e: ChatEntry, next: ChatEntry | undefined): boolean => !!next && turnPart(e) && turnPart(next);

/**
 * The model's replies in the turn that row `i` belongs to, first to last. The turn's last reply carries the actions for
 * all of them: versions live on the first (a regenerated turn starts there), and copy and read-aloud take every part.
 */
export function turnReplies(entries: readonly ChatEntry[], i: number): ChatMessage[] {
  let start = i;
  while (start > 0 && sameTurn(entries[start - 1], entries[start])) start--;
  let end = i;
  while (sameTurn(entries[end], entries[end + 1])) end++;
  return entries
    .slice(start, end + 1)
    .flatMap((e) => (e.kind === "message" && e.message.role === "assistant" && !e.message.codeRun ? [e.message] : []));
}

/** Each kind of call the summary counts, as its `toolRuns.kind` message's `kind`. */
const KINDS: [test: (tool: string | undefined) => boolean, kind: string][] = [
  [(t) => t === undefined || t === "run_python", "python"],
  [(t) => t === "web_search", "search"],
  [(t) => t === "fetch_url", "fetch"],
  [(t) => t === "recall", "recall"],
  [(t) => t === "remember", "remember"],
  [(t) => t === "forget", "forget"],
];

/** The folded row's line: "Searched the web twice, read 3 pages", or a lone call's own line ("Recalled: user"). */
export function toolRunsSummary(runs: readonly ToolRunMessage[]): string {
  const t = translator("chat");
  if (runs.length === 1) return runs[0].codeRun.tool ? runs[0].codeRun.code : t("toolRuns.ranPython");
  const parts: string[] = [];
  let rest = runs.length;
  for (const [test, kind] of KINDS) {
    const n = runs.filter((r) => test(r.codeRun.tool)).length;
    if (!n) continue;
    parts.push(t("toolRuns.kind", { kind, count: n, first: String(!parts.length) }));
    rest -= n;
  }
  if (rest) parts.push(t("toolRuns.other", { count: rest, first: String(!parts.length) }));
  return formatter().list(parts, "unit");
}

/** Of a folded row: how many calls failed, and what the running one does (shown instead of the summary). */
export function toolRunsState(runs: readonly ToolRunMessage[]): {
  failed: number;
  running: string | null;
} {
  const t = translator("chat");
  const now = runs.find((r) => r.codeRun.running)?.codeRun;
  return {
    failed: runs.filter((r) => !r.codeRun.running && !r.codeRun.ok).length,
    running: now ? (now.tool ? now.code : t("toolRuns.runningPython")) : null,
  };
}
