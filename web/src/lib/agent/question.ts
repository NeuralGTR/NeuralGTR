/**
 * The question a session waits with, for every client that puts it to someone: which one it is, the call it is about,
 * what that call would run, and when a yes may be taken.
 */
import type { AgentItem } from "./loop";
import type { Approval, RunView } from "./protocol";
import { COMMAND_TOOLS, isMcpTool, toolKind } from "./tools";
import { visible } from "./visible";

export type ToolItem = Extract<AgentItem, { kind: "tool" }>;
export type Waiting = NonNullable<RunView["pending"]>;

/** Which question waits, to tell it from the next; an older host names only the tool call. */
export const questionOf = (p: Waiting | null | undefined): string | null => (p ? (p.ask ?? p.toolId) : null);

/** The call inside a script that is what is asked about. The host names the script, whose card shows the question. */
export const callInside = (it: ToolItem): ToolItem | undefined =>
  it.name === "run_script" && it.status === "waiting" ? it.sub?.find((s): s is ToolItem => s.kind === "tool" && s.status === "waiting") : undefined;

/** The call the user is asked about, a subagent's or a script's too. */
export function waitingCall(items: readonly AgentItem[], pending: Waiting | null | undefined): ToolItem | undefined {
  if (!pending) return undefined;
  const find = (list: readonly AgentItem[]): ToolItem | undefined => {
    for (const it of list) {
      if (it.kind !== "tool") continue;
      const found = it.id === pending.toolId ? it : it.sub && find(it.sub);
      if (found) return found;
    }
  };
  const named = find(items);
  return named && (callInside(named) ?? named);
}

/** What a call would run, to be read before it is allowed: a command, a page's script, what is typed into a page, or what an MCP server's tool is given. */
export function wouldRun(it: Pick<ToolItem, "name" | "args">): string | null {
  if (COMMAND_TOOLS.has(it.name) || it.name === "run_terminal") return visible(String(it.args.command ?? ""));
  if (it.name === "browser_eval") return visible(String(it.args.script ?? ""));
  if (it.name === "browser_type") return visible(String(it.args.value ?? ""));
  return isMcpTool(it.name) ? visible(JSON.stringify(it.args, null, 2)) : null;
}

/** One replacement that an edit asks for; `everywhere`: in every place of the file that has the text. */
export type Change = { before: string; after: string; everywhere: boolean };

/** What an edit that waits would change, from the call itself; null when it isn't one, or doesn't say it in a way that can be shown. */
export function proposedChanges(it: Pick<ToolItem, "name" | "args">): Change[] | null {
  const change = (before: unknown, after: unknown, everywhere?: unknown): Change[] | null =>
    typeof before === "string" && typeof after === "string" ? [{ before, after, everywhere: !!everywhere }] : null;
  const edit = (e: Record<string, unknown> | null | undefined) => change(e?.old_string, e?.new_string, e?.replace_all);
  if (it.name === "write_file") return change("", it.args.content);
  if (it.name === "edit_file") return edit(it.args);
  if (it.name !== "multi_edit" || !Array.isArray(it.args.edits) || !it.args.edits.length) return null;
  const all = it.args.edits.map(edit);
  return all.includes(null) ? null : all.flatMap((c) => c ?? []);
}

/** What such a call does that its name and text don't say: which words (`also` in the catalogs), and the paths in them. */
export function alsoDoes(it: Pick<ToolItem, "name" | "args">): { say: "emptyFile" | "wholeFile" | "commitAll" | "commitPaths" | "newBranch"; paths: string } | null {
  if (it.name === "write_file" && typeof it.args.content === "string") return { say: it.args.content ? "wholeFile" : "emptyFile", paths: "" };
  if (it.name === "git_commit") {
    const paths = Array.isArray(it.args.paths) ? it.args.paths.map((p) => visible(String(p))) : [];
    return { say: paths.length ? "commitPaths" : "commitAll", paths: paths.join(", ") };
  }
  // Anything a model writes for yes makes one: the tool only asks whether it is there.
  return it.name === "git_branch" && it.args.create && it.args.name ? { say: "newBranch", paths: "" } : null;
}

/** Whether a device can show what this call would do. Of an edit that can't be read, or a tool newer than this page, it can't, and offers no yes. */
export function canShow(it: Pick<ToolItem, "name" | "args">): boolean {
  if (["edit_file", "write_file", "multi_edit"].includes(it.name)) return typeof it.args.path === "string" && proposedChanges(it) !== null;
  if (it.name === "apply_patch") return typeof it.args.patch === "string";
  if (COMMAND_TOOLS.has(it.name)) return typeof it.args.command === "string";
  if (it.name === "browser_eval") return typeof it.args.script === "string";
  if (it.name === "delete_file") return typeof it.args.path === "string";
  if (it.name === "move_file") return typeof it.args.from === "string" && typeof it.args.to === "string";
  if (it.name === "git_commit") return typeof it.args.message === "string" && (it.args.paths === undefined || (Array.isArray(it.args.paths) && it.args.paths.every((p) => typeof p === "string")));
  return isMcpTool(it.name) || toolKind(it.name) !== null;
}

/** How long a question has to be on the screen before a yes to it counts. */
export const YES_AFTER_MS = 500;

/**
 * Keeps a second press, meant for the question before, from allowing the next one: a yes counts only once the question
 * has been shown for a moment. One that comes too soon starts the moment again, so a key held down never gets through.
 */
export function yesGuard() {
  let of: unknown = null;
  let since = 0;
  return {
    shown(question: unknown) {
      if (question !== of) [of, since] = [question, Date.now()];
    },
    takes(approval: Approval): boolean {
      if (approval === "deny" || Date.now() - since >= YES_AFTER_MS) return true;
      since = Date.now();
      return false;
    },
  };
}
