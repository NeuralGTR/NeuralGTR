import type { ChatMessage, CodeRun } from "@/types/chat";

/**
 * How a chat's tool calls are shown (docs/product/web.md#tools): a run of them (Python, web, memory, computer access,
 * MCP, skills) folds into one quiet line that opens to their cards, like Code's transcript (lib/agent/transcript.ts).
 * A picture or video the model made stays on its own card, open: it is the answer, not a step.
 */

export type ToolRunMessage = ChatMessage & { codeRun: CodeRun };

export type ChatEntry = { kind: "message"; message: ChatMessage } | { kind: "tools"; id: string; runs: ToolRunMessage[] };

const folds = (m: ChatMessage): m is ToolRunMessage => !!m.codeRun && !m.codeRun.media;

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

const times = (n: number) => (n === 1 ? "" : n === 2 ? " twice" : ` ${n} times`);
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const KINDS: [test: (tool: string | undefined) => boolean, line: (n: number) => string][] = [
  [(t) => t === undefined || t === "run_python", (n) => `ran Python${times(n)}`],
  [(t) => t === "web_search", (n) => `searched the web${times(n)}`],
  [(t) => t === "fetch_url", (n) => `read ${count(n, "page", "pages")}`],
  [(t) => t === "recall", (n) => `checked memory${times(n)}`],
  [(t) => t === "remember", (n) => `remembered ${count(n, "thing", "things")}`],
  [(t) => t === "forget", (n) => `forgot ${count(n, "thing", "things")}`],
];

/** The folded row's line: "Searched the web twice, read 3 pages", or a lone call's own line ("Recalled: user"). */
export function toolRunsSummary(runs: readonly ToolRunMessage[]): string {
  if (runs.length === 1) return runs[0].codeRun.tool ? runs[0].codeRun.code : "Ran Python";
  const parts: string[] = [];
  let rest = runs.length;
  for (const [test, line] of KINDS) {
    const n = runs.filter((r) => test(r.codeRun.tool)).length;
    if (!n) continue;
    parts.push(line(n));
    rest -= n;
  }
  if (rest) parts.push(parts.length ? `used ${count(rest, "more tool", "more tools")}` : `used ${count(rest, "tool", "tools")}`);
  const text = parts.join(", ");
  return text[0].toUpperCase() + text.slice(1);
}

/** Of a folded row: how many calls failed, and what the running one does (shown instead of the summary). */
export function toolRunsState(runs: readonly ToolRunMessage[]): {
  failed: number;
  running: string | null;
} {
  const now = runs.find((r) => r.codeRun.running)?.codeRun;
  return {
    failed: runs.filter((r) => !r.codeRun.running && !r.codeRun.ok).length,
    running: now ? (now.tool ? now.code : "Running Python…") : null,
  };
}
