/**
 * NeuralGTR Code's tools as the model sees them (OpenAI function format, which every provider route
 * converts), and which of them need the user's OK in each mode (docs/product/desktop.md#permissions).
 * The tools run in the desktop app's main process (desktop/src/code/tools.ts), except the page's own:
 * `update_todos`, `propose_plan` and `task` (a read-only subagent the page runs, loop.ts `runSubagent`).
 * With computer access on, the session also gets the computer tools (lib/desktop/computer.ts), which the
 * desktop app asks the user about itself, in a native dialog, before each call.
 */

import { ACTING_COMPUTER_TOOLS, COMPUTER_TOOLS, describeComputerCall, isComputerTool } from "@/lib/desktop/computer";
import { WEB_TOOLS, describeWebCall, isWebTool } from "@/lib/tools/web-tools";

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
    name: "skill",
    kind: "read",
    description:
      "Load a skill: instructions (and files) for a kind of task, listed under Skills in the system prompt. Call it before doing a task a skill covers, then follow what it says. With file, read one of the skill's own files.",
    parameters: obj({ name: str("The skill's name, as listed"), file: str("Optional: a file of the skill, as listed when you loaded it") }, ["name"]),
  },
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
      "Replace exact text in a file. Read it with read_file first (not sed or cat) and copy old_string from that output without the line-number prefix. old_string must match the file (including indentation) and occur once, unless replace_all is true; include a few surrounding lines to make it unique. If it fails, the error shows the closest lines: copy from those.",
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
    name: "multi_edit",
    kind: "edit",
    description:
      "Several exact replacements in one file, applied in order, all or none: if one old_string doesn't match, nothing changes. Each old_string must occur once unless replace_all is true. Use it instead of several edit_file calls on the same file.",
    parameters: obj(
      {
        path: str("File path relative to the project"),
        edits: {
          type: "array",
          items: obj({ old_string: str("Exact text to replace"), new_string: str("Replacement text"), replace_all: { type: "boolean" } }, ["old_string", "new_string"]),
        },
      },
      ["path", "edits"],
    ),
  },
  {
    name: "move_file",
    kind: "edit",
    description: "Move or rename a file or folder in the project. Fails if the destination exists.",
    parameters: obj({ from: str("Current path"), to: str("New path") }, ["from", "to"]),
  },
  {
    name: "delete_file",
    kind: "edit",
    description: "Delete a file, or an empty folder, in the project. Asked about unless the session is in full auto.",
    parameters: obj({ path: str("Path relative to the project") }, ["path"]),
  },
  {
    name: "git_log",
    kind: "read",
    description: "Show recent commits (hash, date, author, subject), optionally only those touching a path.",
    parameters: obj({ count: int("How many (default 15, max 100)"), path: str("Only commits touching this path") }),
  },
  {
    name: "git_branch",
    kind: "exec",
    description: "List branches (no name), or switch to a branch (name; create: true makes it first).",
    parameters: obj({ name: str("Branch to switch to"), create: { type: "boolean" } }),
  },
  {
    name: "git_commit",
    kind: "exec",
    description: "Commit changes, only when the user asked for a commit. Stages the given paths (or everything) and commits with the message. Always asked about.",
    parameters: obj({ message: str("The commit message"), paths: { type: "array", items: { type: "string" }, description: "Files to commit (default: all changes)" } }, ["message"]),
  },
  {
    name: "start_background",
    kind: "exec",
    description:
      "Start a long-running command in the background (dev server, watcher) in the same sandbox as run_command. Returns an id and its first output. Read more with read_background; stop it with stop_background when you are done.",
    parameters: obj({ command: str("The command line") }, ["command"]),
  },
  {
    name: "read_background",
    kind: "read",
    description: "Read the new output of a background command since you last read it, and whether it is still running.",
    parameters: obj({ id: str("The id start_background returned") }, ["id"]),
  },
  {
    name: "stop_background",
    kind: "read",
    description: "Stop a background command.",
    parameters: obj({ id: str("The id start_background returned") }, ["id"]),
  },
  {
    name: "read_terminal",
    kind: "read",
    description:
      "Read the last lines of the user's own terminal in this project (the Terminal tab), to see what they ran and its output, e.g. an error they mention. Read only: you can't type into it; run commands with run_command.",
    parameters: obj({ lines: { type: "integer", description: "How many lines from the end (default 100, at most 500)" } }, []),
  },
  {
    name: "web_search",
    kind: "page",
    description: WEB_TOOLS[0].function.description,
    parameters: WEB_TOOLS[0].function.parameters as unknown as Record<string, unknown>,
  },
  {
    name: "fetch_url",
    kind: "page",
    description: WEB_TOOLS[1].function.description,
    parameters: WEB_TOOLS[1].function.parameters as unknown as Record<string, unknown>,
  },
  {
    name: "ask_user",
    kind: "page",
    description:
      "Ask the user a question when you need their decision to go on (which approach, a missing detail). Give 2-4 short choices when the answer is one of a few options; the user can also type their own. Your turn ends here; their answer comes as the next message.",
    parameters: obj(
      { question: str("The question, one or two sentences"), choices: { type: "array", items: { type: "string" }, description: "2-4 short answers to pick from" } },
      ["question"],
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

/** A tool from an MCP server the user connected (desktop/src/code/mcp-host.ts, docs/product/desktop.md#mcp-servers). */
export interface McpToolInfo {
  /** What the model calls it: mcp__<server>__<tool>. */
  name: string;
  server: string;
  tool: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** The server marks it as only reading (readOnlyHint): offered in plan mode and run without asking. */
  readOnly: boolean;
}

export const isMcpTool = (name: string) => name.startsWith("mcp__");

const mcpSpec = (t: McpToolInfo): ToolSpec => ({
  type: "function",
  function: { name: t.name, description: `[MCP server ${t.server}] ${t.description || t.tool}`.slice(0, 1024), parameters: t.inputSchema },
});

/** The MCP tools offered in a mode: plan mode gets only the ones that read. */
export const mcpToolsFor = (mode: Mode, tools: readonly McpToolInfo[]): ToolSpec[] => tools.filter((t) => mode !== "plan" || t.readOnly).map(mcpSpec);

/**
 * The tools offered in a mode: plan mode reads only (and can propose its plan and ask subagents, which
 * only read too); the others can't propose a plan.
 */
export function toolsFor(
  mode: Mode,
  opts: { computer?: boolean; skills?: boolean; web?: boolean; subagents?: boolean; mcp?: readonly McpToolInfo[] } = {},
): ToolSpec[] {
  const own = TOOL_DEFS.filter((t) =>
    (opts.web === false && WEB.includes(t.name)) || (opts.subagents === false && t.name === "task")
      ? false
      : t.name === "skill"
      ? !!opts.skills
      : mode === "plan"
      ? (t.kind === "read" && !BACKGROUND.has(t.name)) || ["propose_plan", "update_todos", "task", "ask_user", ...WEB].includes(t.name)
      : t.name !== "propose_plan",
  ).map(spec);
  // Plan mode only reads, so it gets the computer tools that only look (still asked about in the app).
  const computer = COMPUTER_TOOLS.filter((t) => mode !== "plan" || !ACTING_COMPUTER_TOOLS.includes(t.function.name));
  return [...own, ...(opts.computer ? (computer as unknown as ToolSpec[]) : []), ...mcpToolsFor(mode, opts.mcp ?? [])];
}

const BACKGROUND = new Set(["read_background", "stop_background"]);
const WEB = ["web_search", "fetch_url"];

/** A subagent's tools: reading the project and the web only (no edits, commands, task lists, plans or subagents of its own). */
export const subagentTools = (opts: { skills?: boolean; web?: boolean } = {}): ToolSpec[] =>
  TOOL_DEFS.filter((t) =>
    t.name === "skill" ? !!opts.skills : WEB.includes(t.name) ? opts.web !== false : t.kind === "read" && !BACKGROUND.has(t.name),
  ).map(spec);

/** Tools that run in the page rather than the desktop app (the loop handles them, or `exec` sends them to our server). */
export const isPageTool = (name: string) => toolKind(name) === "page";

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
export function needsApproval(
  name: string,
  args: Record<string, unknown>,
  mode: Mode,
  opts: { sandbox: boolean; rules: readonly string[]; mcp?: readonly McpToolInfo[] },
): boolean {
  // Computer access: the desktop app asks in its own dialog, every time (desktop/src/code/host.ts).
  if (isComputerTool(name)) return false;
  // MCP tools act outside the project (an API, a database, a browser): asked unless they only read, the mode is
  // full auto, or the user allowed that tool for the project ("Always").
  if (isMcpTool(name)) return !opts.mcp?.find((t) => t.name === name)?.readOnly && mode !== "full-auto" && !opts.rules.includes(name);
  const kind = toolKind(name);
  if (kind === "read" || kind === "page" || kind === null) return false;
  // A commit is always the user's call; a delete too, unless they chose full auto.
  if (name === "git_commit") return true;
  if (name === "delete_file") return mode !== "full-auto";
  if (kind === "edit") return mode === "ask";
  // Listing branches only reads.
  if (name === "git_branch" && !args.name) return false;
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
    case "multi_edit":
      return `Edited ${s("path")}`;
    case "move_file":
      return `Moved ${s("from")} to ${s("to")}`;
    case "delete_file":
      return `Deleted ${s("path")}`;
    case "git_log":
      return "Read the git log";
    case "skill":
      return args.file ? `Read ${s("file")} from the skill ${s("name")}` : `Loaded the skill ${s("name")}`;
    case "git_branch":
      return args.name ? `${args.create ? "Created" : "Switched to"} branch ${s("name")}` : "Listed branches";
    case "git_commit":
      return `Commit: ${s("message").split("\n")[0]}`;
    case "start_background":
      return `Started in background: ${s("command")}`;
    case "read_background":
      return `Read output of ${s("id")}`;
    case "stop_background":
      return `Stopped ${s("id")}`;
    case "read_terminal":
      return "Read your terminal";
    case "ask_user":
      return s("question") || "Asked you a question";
    default:
      if (isMcpTool(name)) {
        const [, server, tool] = name.split("__");
        return `${tool ?? name} (${server})`;
      }
      return isComputerTool(name) ? describeComputerCall(name, args) : isWebTool(name) ? describeWebCall(name, args) : name;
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
