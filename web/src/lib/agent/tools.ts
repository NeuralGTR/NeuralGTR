/**
 * NeuralGTR Code's tools as the model sees them (OpenAI function format, which every provider route
 * converts), and which of them need the user's OK in each mode (docs/product/desktop.md#permissions).
 * The tools run in the desktop app's main process (desktop/src/code/tools.ts), except the page's own:
 * `update_todos`, `propose_plan` and `task` (a read-only subagent the page runs, loop.ts `runSubagent`).
 * With computer access on, the session also gets the computer tools (lib/desktop/computer.ts), which the
 * desktop app asks the user about itself, in a native dialog, before each call.
 */

import { COMPUTER_TOOLS, describeComputerCall, isComputerTool } from "@/lib/desktop/computer";

export type Mode = "ask" | "auto-edit" | "full-auto" | "plan";

export const MODES: { id: Mode; label: string; hint: string }[] = [
  {
    id: "ask",
    label: "Ask first",
    hint: "Reads freely, asks before edits and commands",
  },
  {
    id: "auto-edit",
    label: "Auto-edit",
    hint: "Edits freely, asks before commands",
  },
  {
    id: "full-auto",
    label: "Full auto",
    hint: "Edits and runs commands in the sandbox without asking",
  },
  {
    id: "plan",
    label: "Plan",
    hint: "Reads only, then proposes a plan for you to approve",
  },
];

export type ToolKind = "read" | "edit" | "exec" | "page";

interface ToolDef {
  name: string;
  kind: ToolKind;
  description: string;
  parameters: Record<string, unknown>;
}

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});
const str = (description: string) => ({ type: "string", description });
const int = (description: string) => ({ type: "integer", description });

export const TOOL_DEFS: ToolDef[] = [
  {
    name: "read_file",
    kind: "read",
    description: "Read a text file in the project. Returns numbered lines. Read a file before editing it.",
    parameters: obj(
      {
        path: str("Path relative to the project folder"),
        offset: int("First line to read (1-based)"),
        limit: int("How many lines (default 2000)"),
      },
      ["path"],
    ),
  },
  {
    name: "list_dir",
    kind: "read",
    description: "List a folder in the project (folders end with /).",
    parameters: obj({
      path: str("Folder relative to the project; default the project root"),
    }),
  },
  {
    name: "glob",
    kind: "read",
    description: "Find files by name pattern, e.g. **/*.ts or src/**/test_*.py. Skips node_modules, .git and build folders.",
    parameters: obj(
      {
        pattern: str("Glob pattern relative to the project"),
        path: str("Folder to search in (default: project root)"),
      },
      ["pattern"],
    ),
  },
  {
    name: "grep",
    kind: "read",
    description: "Search file contents with a regular expression. Returns file:line:text matches. Respects .gitignore.",
    parameters: obj(
      {
        pattern: str("Regular expression"),
        path: str("Folder or file to search (default: project root)"),
        glob: str("Only files matching this glob, e.g. *.ts"),
        ignore_case: { type: "boolean" },
      },
      ["pattern"],
    ),
  },
  {
    name: "git_status",
    kind: "read",
    description: "Show the git branch and changed files.",
    parameters: obj({}),
  },
  {
    name: "git_diff",
    kind: "read",
    description: "Show uncommitted changes as a diff.",
    parameters: obj({
      staged: { type: "boolean" },
      path: str("Only this file"),
    }),
  },
  {
    name: "edit_file",
    kind: "edit",
    description:
      "Replace exact text in a file. old_string must match the file exactly (including indentation) and occur once, unless replace_all is true. Include a few surrounding lines to make it unique.",
    parameters: obj(
      {
        path: str("File path relative to the project"),
        old_string: str("Exact text to replace"),
        new_string: str("Replacement text"),
        replace_all: { type: "boolean" },
      },
      ["path", "old_string", "new_string"],
    ),
  },
  {
    name: "write_file",
    kind: "edit",
    description: "Create a file, or replace a whole file. Prefer edit_file for changes to existing files.",
    parameters: obj({ path: str("File path"), content: str("The full file content") }, ["path", "content"]),
  },
  {
    name: "run_command",
    kind: "exec",
    description:
      "Run a shell command (bash) in the project folder: tests, builds, linters, scripts. Runs in a sandbox: it can write only inside the project and temp folders, and has no network unless the user turned it on. Output is cut when very long.",
    parameters: obj(
      {
        command: str("The command line"),
        timeout_ms: int("Stop after this many milliseconds (default 120000, max 600000)"),
      },
      ["command"],
    ),
  },
  {
    name: "update_todos",
    kind: "page",
    description:
      "Keep a short task list for multi-step work, shown to the user. Send the whole list each time; mark exactly one item in_progress while working.",
    parameters: obj(
      {
        todos: {
          type: "array",
          items: obj(
            {
              content: str("The step, a few words"),
              status: {
                type: "string",
                enum: ["pending", "in_progress", "completed"],
              },
            },
            ["content", "status"],
          ),
        },
      },
      ["todos"],
    ),
  },
  {
    name: "task",
    kind: "page",
    description:
      "Hand a self-contained question to a subagent: a read-only helper with its own context that searches and reads the project, then returns a short report. Use it for broad searches across many files or for several independent questions (call it more than once in one reply and they run at the same time). It can't edit or run commands, and it doesn't see this conversation, so say everything it needs in the prompt. Do quick lookups yourself.",
    parameters: obj(
      {
        description: str("What it looks into, in a few words (shown to the user)"),
        prompt: str("The full task: what to find out, where to look, and what the report should contain"),
      },
      ["description", "prompt"],
    ),
  },
  {
    name: "propose_plan",
    kind: "page",
    description: "Plan mode only: present your plan for the user to approve before you change anything. Call it once, when you have read enough.",
    parameters: obj(
      {
        plan: str("The plan in Markdown: what you will change, file by file, and how you will check it"),
      },
      ["plan"],
    ),
  },
];

export const toolKind = (name: string): ToolKind | null => TOOL_DEFS.find((t) => t.name === name)?.kind ?? null;

export type ToolSpec = {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
};

const spec = (t: ToolDef): ToolSpec => ({
  type: "function",
  function: {
    name: t.name,
    description: t.description,
    parameters: t.parameters,
  },
});

/**
 * The tools offered in a mode: plan mode reads only (and can propose its plan and ask subagents, which
 * only read too); the others can't propose a plan.
 */
export function toolsFor(mode: Mode, opts: { computer?: boolean } = {}): ToolSpec[] {
  const own = TOOL_DEFS.filter((t) =>
    mode === "plan" ? t.kind === "read" || ["propose_plan", "update_todos", "task"].includes(t.name) : t.name !== "propose_plan",
  ).map(spec);
  // Plan mode only reads, so it gets the reading ones (still asked about in the app).
  const computer = COMPUTER_TOOLS.filter((t) => mode !== "plan" || !t.function.name.startsWith("run_") && !t.function.name.startsWith("write_"));
  return opts.computer ? [...own, ...(computer as unknown as ToolSpec[])] : own;
}

/** A subagent's tools: the reading ones only (no edits, commands, task lists, plans or subagents of its own). */
export const subagentTools = (): ToolSpec[] => TOOL_DEFS.filter((t) => t.kind === "read").map(spec);

/**
 * The prefix a command is remembered by when the user allows it for the project: the program and its
 * first argument ("npm test", "pytest tests"), or just the program. Commands that chain or redirect are
 * never covered by a rule.
 */
export function commandRule(command: string): string | null {
  const c = command.trim();
  if (!c || /[;&|`$<>(){}\n]/.test(c)) return null;
  const words = c.split(/\s+/);
  return words.slice(0, words[1] && !words[1].startsWith("-") ? 2 : 1).join(" ");
}

export function ruleCovers(rules: readonly string[], command: string): boolean {
  const c = command.trim();
  if (/[;&|`$<>(){}\n]/.test(c)) return false;
  return rules.some((r) => c === r || c.startsWith(r + " "));
}

/**
 * Whether a tool call needs the user's OK first. Reads never do. Edits do in "ask" mode. Commands do
 * unless the mode is full auto with the sandbox on, or a project rule covers them (also only with the
 * sandbox: without it, every command is asked).
 */
export function needsApproval(name: string, args: Record<string, unknown>, mode: Mode, opts: { sandbox: boolean; rules: readonly string[] }): boolean {
  // Computer access: the desktop app asks in its own dialog, every time (desktop/src/code/host.ts).
  if (isComputerTool(name)) return false;
  const kind = toolKind(name);
  if (kind === "read" || kind === "page" || kind === null) return false;
  if (kind === "edit") return mode === "ask";
  if (!opts.sandbox) return true;
  if (mode === "full-auto") return false;
  return !ruleCovers(opts.rules, String(args.command ?? ""));
}

/** A short line for a tool call in the transcript ("Read src/app.ts", "Ran npm test"). */
export function describeCall(name: string, args: Record<string, unknown>): string {
  const s = (k: string) => String(args[k] ?? "");
  switch (name) {
    case "read_file":
      return `Read ${s("path")}`;
    case "list_dir":
      return `Listed ${s("path") || "the project"}`;
    case "glob":
      return `Found files ${s("pattern")}`;
    case "grep":
      return `Searched for ${s("pattern")}`;
    case "git_status":
      return "Checked git status";
    case "git_diff":
      return "Read the diff";
    case "edit_file":
      return `Edited ${s("path")}`;
    case "write_file":
      return `Wrote ${s("path")}`;
    case "run_command":
      return s("command");
    case "update_todos":
      return "Updated the task list";
    case "propose_plan":
      return "Proposed a plan";
    case "task":
      return `Subagent: ${s("description") || "research"}`;
    default:
      return isComputerTool(name) ? describeComputerCall(name, args) : name;
  }
}

/**
 * Whether a model is known to work the agent's tools. Today's GTR models were never trained on them and
 * answer with code instead of writing files (docs/product/desktop.md#when-a-model-answers-with-code);
 * this turns true for GTR once a version is trained on coding-agent rows and passes the agent eval.
 */
export function agentReady(m: { id: string; provider?: unknown }): boolean {
  return !!m.provider || !/^gtr-/.test(m.id);
}
