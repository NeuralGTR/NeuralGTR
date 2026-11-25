/**
 * Computer access (docs/product/desktop.md#computer-access): tools that run a terminal command or read, list
 * and write files anywhere on the computer, offered to the model in a Code session or a chat that turned it on
 * (desktop app only). The desktop's main process asks the user in a native dialog before every call
 * (desktop/src/code/host.ts), so the page never decides on its own; keys and credentials stay out of reach.
 */

import { desktopCall, type ToolRunResult } from "./desktop-bridge";

const obj = (properties: Record<string, unknown>, required: string[]) => ({ type: "object", properties, required, additionalProperties: false });
const str = (description: string) => ({ type: "string", description });

export const COMPUTER_TOOL_NAMES = ["run_terminal", "read_computer_file", "list_computer_dir", "write_computer_file"] as const;
export type ComputerToolName = (typeof COMPUTER_TOOL_NAMES)[number];

export const isComputerTool = (name: string): name is ComputerToolName => (COMPUTER_TOOL_NAMES as readonly string[]).includes(name);

/** OpenAI function specs. The user approves each call in the app, so the descriptions say so (fewer surprised replies). */
export const COMPUTER_TOOLS = [
  {
    type: "function",
    function: {
      name: "run_terminal",
      description:
        "Run a shell command (zsh) on the user's computer, as the user, with network: installs (brew, npm -g, pip), system info, git push, starting tools. The user approves each command in a dialog first. Use it only for what the user asked for.",
      parameters: obj(
        {
          command: str("The command line"),
          cwd: str("Folder to run in: a full path or ~/... (default: the project folder in Code, the home folder in chat)"),
          timeout_ms: { type: "integer", description: "Stop after this many milliseconds (default 120000, max 600000)" },
        },
        ["command"],
      ),
    },
  },
  {
    type: "function",
    function: {
      name: "read_computer_file",
      description: "Read a text file anywhere on the user's computer, by full path (/... or ~/...). The user approves it first. Keys and credentials can't be read.",
      parameters: obj({ path: str("Full path, e.g. ~/Documents/notes.txt") }, ["path"]),
    },
  },
  {
    type: "function",
    function: {
      name: "list_computer_dir",
      description: "List a folder anywhere on the user's computer, by full path (folders end with /). The user approves it first.",
      parameters: obj({ path: str("Full path, e.g. ~/Downloads") }, ["path"]),
    },
  },
  {
    type: "function",
    function: {
      name: "write_computer_file",
      description: "Create or replace a file anywhere on the user's computer, by full path. The user approves it first.",
      parameters: obj({ path: str("Full path"), content: str("The full file content") }, ["path", "content"]),
    },
  },
] as const;

/** Runs one call in the desktop app (after the user's OK there). A refusal or error comes back as the tool's text. */
export async function runComputerTool(name: ComputerToolName, args: Record<string, unknown>, opts: { callId?: string; project?: string } = {}): Promise<ToolRunResult & { ok: boolean }> {
  try {
    const r = await desktopCall<ToolRunResult>("computer:tool", { name, args, ...(opts.callId ? { callId: opts.callId } : {}), ...(opts.project ? { project: opts.project } : {}) });
    return { ...r, ok: r.exitCode === undefined || r.exitCode === 0 };
  } catch (e) {
    return { output: e instanceof Error ? e.message : String(e), ok: false };
  }
}

/** Stops a running command (its callId). */
export const stopComputerTool = (callId: string) => desktopCall("code:abort", { callId }).catch(() => {});

/** The arguments of a call as an object (they arrive as a JSON string). */
export function parseArgs(args: string): Record<string, unknown> {
  try {
    const v = JSON.parse(args) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** A short line for the transcript: "Ran in Terminal: brew install jq", "Read ~/notes.txt". */
export function describeComputerCall(name: string, args: Record<string, unknown>, running = false): string {
  const s = (k: string) => String(args[k] ?? "");
  switch (name) {
    case "run_terminal":
      return `${running ? "Running" : "Ran"} in Terminal: ${s("command")}`;
    case "read_computer_file":
      return `${running ? "Reading" : "Read"} ${s("path")}`;
    case "list_computer_dir":
      return `${running ? "Listing" : "Listed"} ${s("path")}`;
    case "write_computer_file":
      return `${running ? "Writing" : "Wrote"} ${s("path")}`;
    default:
      return name;
  }
}

/** Rounds of calls and answers per message in a chat (a Code session has its own step limit). */
export const MAX_COMPUTER_ROUNDS = 12;

/** The chat's system-prompt line when computer access is on. */
export const COMPUTER_PROMPT =
  "Computer access is on: you are running in the NeuralGTR desktop app on the user's own computer, and you can use run_terminal, read_computer_file, list_computer_dir and write_computer_file when the user asks for something on their computer (a command, a file, a folder). The user approves each call in a dialog. Use full paths (~/... is the home folder). Don't use these tools for questions you can answer without the computer.";
