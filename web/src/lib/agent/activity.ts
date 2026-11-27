/**
 * What a Code session is doing right now, in a few words, for the sidebar and the session list
 * (docs/product/desktop.md#using-it): "Running npm test", "Editing lib/posts.ts",
 * "Waiting for your OK". Pure, so it is tested without the app.
 */

import type { AgentItem, Todo } from "./loop";

export type ActivityTone = "working" | "waiting" | "idle" | "error";

export interface Activity {
  text: string;
  tone: ActivityTone;
}

const clip = (s: string, n = 48) => (s.length <= n ? s : `${s.slice(0, n - 1)}…`);
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** A tool call as a short present-tense phrase. */
export function toolActivity(name: string, args: Record<string, unknown>): string {
  const path = str(args.path);
  switch (name) {
    case "read_file":
      return `Reading ${path}`;
    case "edit_file":
    case "multi_edit":
      return `Editing ${path}`;
    case "write_file":
      return `Writing ${path}`;
    case "apply_patch":
      return "Applying a patch";
    case "show_artifact":
      return `Sharing ${path}`;
    case "list_dir":
      return `Looking in ${path || "the project"}`;
    case "glob":
    case "grep":
      return `Searching for ${clip(str(args.pattern), 32)}`;
    case "run_command":
    case "start_background":
    case "run_terminal":
      return `Running ${clip(str(args.command).split("\n")[0], 40)}`;
    case "git_commit":
      return "Committing";
    case "git_status":
    case "git_diff":
    case "git_log":
      return "Checking git";
    case "web_search":
      return `Searching the web for ${clip(str(args.query), 32)}`;
    case "fetch_url":
      return "Reading a web page";
    case "task":
      return `Subagent: ${clip(str(args.description) || str(args.prompt), 36)}`;
    case "update_todos":
      return "Updating the task list";
    case "propose_plan":
      return "Writing a plan";
    default:
      return name.startsWith("mcp__") ? `Using ${name.split("__")[1] ?? "a tool"}` : `Using ${name}`;
  }
}

/** The session's state: `running` and `waiting` come from the run state, the rest from the transcript. */
export function sessionActivity(items: readonly AgentItem[], todos: readonly Todo[], run: { running: boolean; waiting: boolean }): Activity {
  const last = items.at(-1);
  if (run.waiting) return { text: "Waiting for your OK", tone: "waiting" };
  if (!run.running) {
    if (!last) return { text: "Not started", tone: "idle" };
    if (last.kind === "error") return { text: clip(`Stopped: ${last.text}`, 60), tone: "error" };
    if (last.kind === "plan" && last.status === "proposed") return { text: "Plan ready for review", tone: "waiting" };
    if (last.kind === "tool" && last.name === "ask_user") return { text: "Asked you a question", tone: "waiting" };
    const open = todos.filter((t) => t.status !== "completed").length;
    return { text: open ? `Paused, ${open} of ${todos.length} steps left` : "Done", tone: "idle" };
  }
  if (items.some((it) => it.kind === "compaction" && it.status === "running")) return { text: "Summarizing earlier work", tone: "working" };
  // The newest thing in flight: a running tool, else the reply being written.
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it.kind === "tool" && (it.status === "running" || it.status === "waiting")) {
      const inner = it.sub?.findLast((s) => s.kind === "tool" && s.status === "running");
      return { text: inner?.kind === "tool" ? `Subagent: ${toolActivity(inner.name, inner.args)}` : toolActivity(it.name, it.args), tone: "working" };
    }
    if (it.kind === "assistant" && it.streaming) {
      if (it.drafting) return { text: it.drafting.path ? `Writing ${it.drafting.path}` : toolActivity(it.drafting.name, {}), tone: "working" };
      if (it.text) return { text: "Writing a reply", tone: "working" };
      break;
    }
    if (it.kind === "user" || it.kind === "assistant") break;
  }
  const step = todos.find((t) => t.status === "in_progress");
  return { text: step ? clip(step.content) : "Thinking", tone: "working" };
}
