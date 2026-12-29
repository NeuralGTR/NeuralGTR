/**
 * What a Code session is doing right now, in a few words, for the sidebar and the session list
 * (docs/product/code.md#using-it): "Running npm test", "Editing lib/posts.ts",
 * "Waiting for your OK". Pure, so it is tested without the app.
 */

import type { AgentItem, Todo } from "./loop";
import { translator } from "@/lib/i18n/core";

export type ActivityTone = "working" | "waiting" | "idle" | "error";

export interface Activity {
  text: string;
  tone: ActivityTone;
}

const clip = (s: string, n = 48) => (s.length <= n ? s : `${s.slice(0, n - 1)}…`);
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** A tool call as a short present-tense phrase. */
export function toolActivity(name: string, args: Record<string, unknown>): string {
  const t = translator("code");
  const path = str(args.path);
  switch (name) {
    case "read_file":
    case "outline":
      return t("activity.reading", { path });
    case "read_files":
      return t("activity.readingFiles", { count: Array.isArray(args.files) ? args.files.length : 0 });
    case "edit_file":
    case "multi_edit":
      return t("activity.editing", { path });
    case "write_file":
      return t("activity.writing", { path });
    case "apply_patch":
      return t("activity.patching");
    case "show_artifact":
      return t("activity.sharing", { path });
    case "list_dir":
      return path ? t("activity.lookingIn", { path }) : t("activity.lookingInProject");
    case "glob":
    case "grep":
      return t("activity.searchingFor", { pattern: clip(str(args.pattern), 32) });
    case "run_command":
    case "start_background":
    case "run_terminal":
      return t("activity.running", { command: clip(str(args.command).split("\n")[0], 40) });
    case "git_commit":
      return t("activity.committing");
    case "git_status":
    case "git_diff":
    case "git_log":
    case "git_blame":
      return t("activity.checkingGit");
    case "web_search":
      return t("activity.searchingWeb", { query: clip(str(args.query), 32) });
    case "fetch_url":
      return t("activity.readingPage");
    case "task":
      return t("activity.subagent", { what: clip(str(args.description) || str(args.prompt), 36) });
    case "update_todos":
      return t("activity.updatingTodos");
    case "propose_plan":
      return t("activity.writingPlan");
    default:
      return t("activity.using", { tool: name.startsWith("mcp__") ? (name.split("__")[1] ?? "") : name });
  }
}

/** The call running deepest inside this one: a subagent's own, or one of a subagent it started. */
function innermost(it: Extract<AgentItem, { kind: "tool" }>): Extract<AgentItem, { kind: "tool" }> {
  const inner = it.sub?.findLast((s) => s.kind === "tool" && s.status === "running");
  return inner?.kind === "tool" ? innermost(inner) : it;
}

/** The session's state: `running` and `waiting` come from the run state, the rest from the transcript. */
export function sessionActivity(items: readonly AgentItem[], todos: readonly Todo[], run: { running: boolean; waiting: boolean }): Activity {
  const t = translator("code");
  const last = items.at(-1);
  if (run.waiting) return { text: t("activity.waitingOk"), tone: "waiting" };
  if (!run.running) {
    if (!last) return { text: t("activity.notStarted"), tone: "idle" };
    if (last.kind === "error") return { text: clip(t("activity.stopped", { error: last.text }), 60), tone: "error" };
    if (last.kind === "plan" && last.status === "proposed") return { text: t("activity.planReady"), tone: "waiting" };
    if (last.kind === "tool" && last.name === "ask_user") return { text: t("activity.asked"), tone: "waiting" };
    const open = todos.filter((t) => t.status !== "completed").length;
    return { text: open ? t("activity.paused", { open, total: todos.length }) : t("activity.done"), tone: "idle" };
  }
  if (items.some((it) => it.kind === "compaction" && it.status === "running")) return { text: t("activity.compacting"), tone: "working" };
  // The newest thing in flight: a running tool, else the reply being written.
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it.kind === "tool" && (it.status === "running" || it.status === "waiting")) {
      const inner = innermost(it);
      return { text: inner !== it ? t("activity.subagent", { what: toolActivity(inner.name, inner.args) }) : toolActivity(it.name, it.args), tone: "working" };
    }
    if (it.kind === "assistant" && it.streaming) {
      if (it.drafting) return { text: it.drafting.path ? t("activity.writing", { path: it.drafting.path }) : toolActivity(it.drafting.name, {}), tone: "working" };
      if (it.text) return { text: t("activity.replying"), tone: "working" };
      break;
    }
    if (it.kind === "user" || it.kind === "assistant") break;
  }
  const step = todos.find((t) => t.status === "in_progress");
  return { text: step ? clip(step.content) : t("activity.thinking"), tone: "working" };
}
