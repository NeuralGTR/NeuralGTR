import type { AgentItem } from "./loop";
import { describeCall } from "./tools";

/**
 * How a Code session's transcript is shown (docs/product/desktop.md#a-quieter-transcript): runs of lookups (reads,
 * searches, listings) and commands fold into one line, and the session as plain messages for a side question.
 */

type ToolItem = Extract<AgentItem, { kind: "tool" }>;

/**
 * Calls that fold: one, or a run of them, becomes one quiet line that opens to the cards. Lookups only look at things;
 * commands are there because an agent often runs a dozen in a row (tests, lint, git) and each card would take a row.
 * Edits stay out: what changed should show on its own.
 */
const QUIET = new Set([
  "run_command",
  "read_file",
  "read_files",
  "outline",
  "list_dir",
  "glob",
  "grep",
  "git_status",
  "git_diff",
  "git_log",
  "git_blame",
  "search_sessions",
  "read_output",
  "read_background",
  "read_terminal",
  "read_computer_file",
  "list_computer_dir",
  "web_search",
  "fetch_url",
  "update_todos",
  "skill",
]);

/** A finished (or running) quiet call; one waiting for the user's OK always shows on its own. */
const quiet = (it: AgentItem): it is ToolItem => it.kind === "tool" && QUIET.has(it.name) && (it.status === "done" || it.status === "running" || it.status === "error");

/** An assistant message that shows nothing: only tool calls, no text or thinking, and no longer streaming. */
export const emptyAssistant = (it: AgentItem) => it.kind === "assistant" && !it.streaming && !it.text.trim() && !it.reasoning?.trim();

export type TranscriptEntry = { kind: "item"; item: AgentItem; index: number } | { kind: "lookups"; id: string; tools: ToolItem[] };

/**
 * The transcript's rows: every item as itself, except that lookups (commands count as lookups here) become one quiet
 * `lookups` row, alone or in a run with only empty assistant messages and checkpoints between them. Its id is its first
 * call's, so an open row stays open while more calls join it.
 */
export function transcriptEntries(items: readonly AgentItem[]): TranscriptEntry[] {
  const out: TranscriptEntry[] = [];
  let run: ToolItem[] | null = null;
  const flush = () => {
    if (run) out.push({ kind: "lookups", id: run[0].id, tools: run });
    run = null;
  };
  items.forEach((item, index) => {
    if (quiet(item)) {
      run ??= [];
      run.push(item);
      return;
    }
    // Nothing between two lookups that the user would see: the run goes on.
    if (run && (emptyAssistant(item) || item.kind === "checkpoint")) return;
    flush();
    out.push({ kind: "item", item, index });
  });
  flush();
  return out;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The files the run's read_files calls read. */
const filesIn = (tools: readonly ToolItem[]) => tools.reduce((k, t) => k + (t.name === "read_files" && Array.isArray(t.args.files) ? t.args.files.length : 0), 0);

/** The folded row's line: "Ran 4 commands, read 3 files, searched twice", or a lone call's own line ("Read a.ts"). */
export function lookupsSummary(tools: readonly ToolItem[]): string {
  if (tools.length === 1) return describeCall(tools[0].name, tools[0].args);
  const n = (names: string[]) => tools.filter((t) => names.includes(t.name)).length;
  const parts = [
    [n(["run_command"]), "ran", "command", "commands"],
    [n(["read_file", "read_computer_file", "outline"]) + filesIn(tools), "read", "file", "files"],
    [n(["grep", "glob", "search_sessions"]), "searched", "time", "times"],
    [n(["list_dir", "list_computer_dir"]), "listed", "folder", "folders"],
    [n(["web_search"]), "searched the web", "time", "times"],
    [n(["fetch_url"]), "read", "page", "pages"],
    [n(["git_status", "git_diff", "git_log", "git_blame"]), "checked git", "time", "times"],
    [n(["read_output", "read_background", "read_terminal"]), "read", "output", "outputs"],
    [n(["skill"]), "loaded", "skill", "skills"],
    [n(["update_todos"]), "updated the task list", "time", "times"],
  ] as const;
  const said = parts.filter(([k]) => k > 0).map(([k, verb, one, many]) => `${verb} ${count(k, one, many)}`.replace(/ 1 times?$/, " once").replace(/ 2 times$/, " twice"));
  return said.join(", ").replace(/^./, (c) => c.toUpperCase());
}

/** Of a folded row: how many calls failed, and the call that is running now (shown instead of the summary). */
export function lookupsState(tools: readonly ToolItem[]): { failed: number; running: string | null } {
  const now = tools.findLast((t) => t.status === "running");
  return { failed: tools.filter((t) => t.status === "error").length, running: now ? describeCall(now.name, now.args) : null };
}

/** Longest a tool call's line gets in a side question's view of the session. */
const CALL_CHARS = 200;

/**
 * The session as plain user and assistant messages, for a side question (lib/chat/side-question.ts): what you typed,
 * what the agent said, plans, and one line per tool call ("Edited src/app.ts"), with neighbours of the same role
 * joined (strict chat templates refuse two in a row).
 */
export function sessionAsMessages(items: readonly AgentItem[]): { role: "user" | "assistant"; content: string }[] {
  const out: { role: "user" | "assistant"; content: string }[] = [];
  const add = (role: "user" | "assistant", content: string) => {
    if (!content.trim()) return;
    const last = out.at(-1);
    if (last?.role === role) last.content += `\n\n${content}`;
    else out.push({ role, content });
  };
  for (const it of items) {
    if (it.kind === "user" && !it.auto) add("user", it.command ?? it.text);
    else if (it.kind === "assistant") add("assistant", it.text);
    else if (it.kind === "plan") add("assistant", `Plan:\n${it.plan}`);
    else if (it.kind === "tool") add("assistant", `[${describeCall(it.name, it.args).slice(0, CALL_CHARS)}${it.status === "error" ? " (failed)" : ""}]`);
    else if (it.kind === "compaction" && it.status === "done") add("assistant", `Summary of earlier work:\n${it.text}`);
  }
  return out;
}
