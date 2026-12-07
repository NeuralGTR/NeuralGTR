/**
 * Computer access (docs/product/desktop.md#computer-access): tools that run a terminal command or read, list
 * and write files anywhere on the computer, offered to the model in a Code session or a chat that turned it on
 * (desktop app only). The desktop's main process asks the user in a native dialog before every call
 * (desktop/src/code/host.ts), so the page never decides on its own; keys and credentials stay out of reach.
 */

import { desktopCall, type ToolRunResult } from "./desktop-bridge";
import { SCREEN_TOOL_NAMES, describeScreenCall, isScreenTool, markScreenUsed, type ScreenToolName } from "./screen";

const obj = (properties: Record<string, unknown>, required: string[]) => ({ type: "object", properties, required, additionalProperties: false });
const str = (description: string) => ({ type: "string", description });

export const COMPUTER_TOOL_NAMES = [
  "run_terminal",
  "read_computer_file",
  "list_computer_dir",
  "write_computer_file",
  "open_url",
  "read_clipboard",
  "write_clipboard",
  "take_screenshot",
  "notify",
] as const;
/** The screen-control tools (./screen.ts) run the same way, through `computer:tool`, so they count as computer tools too. */
export type ComputerToolName = (typeof COMPUTER_TOOL_NAMES)[number] | ScreenToolName;

export const isComputerTool = (name: string): name is ComputerToolName => (COMPUTER_TOOL_NAMES as readonly string[]).includes(name) || (SCREEN_TOOL_NAMES as readonly string[]).includes(name);

/** OpenAI function specs. The user approves each call in the app, so the descriptions say so (fewer surprised replies). */
export const COMPUTER_TOOLS = [
  {
    type: "function",
    function: {
      name: "run_terminal",
      description:
        "Run a shell command (zsh) on the user's computer, as the user, with network, outside any sandbox: installs (brew, npm -g, pip), system info, git push, starting tools. The user must approve every call in a dialog, so use it only for what the user asked for and what other tools can't do. In NeuralGTR Code, never use it for work in the project: tests, builds, scripts and git status/diff/log go to run_command and the git tools, commits to git_commit.",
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
  {
    type: "function",
    function: {
      name: "open_url",
      description: "Open a web page (http or https) in the user's default browser. The user approves it first.",
      parameters: obj({ url: str("The full URL") }, ["url"]),
    },
  },
  {
    type: "function",
    function: {
      name: "read_clipboard",
      description: "Read the text on the user's clipboard (when they say they copied something). The user approves it first.",
      parameters: obj({}, []),
    },
  },
  {
    type: "function",
    function: {
      name: "write_clipboard",
      description: "Put text on the user's clipboard so they can paste it. The user approves it first.",
      parameters: obj({ text: str("The text to copy") }, ["text"]),
    },
  },
  {
    type: "function",
    function: {
      name: "take_screenshot",
      description: "Take a screenshot of the user's main screen and look at it (when they ask about what's on their screen). The user approves it first.",
      parameters: obj({}, []),
    },
  },
  {
    type: "function",
    function: {
      name: "notify",
      description: "Show the user a desktop notification, e.g. when a long task they asked about is done.",
      parameters: obj({ title: str("Short title"), body: str("One or two sentences") }, ["title"]),
    },
  },
] as const;

/** Extras that change something or act for the user: not offered in Code's plan mode. */
export const ACTING_COMPUTER_TOOLS: readonly string[] = ["run_terminal", "write_computer_file", "open_url", "write_clipboard", "notify"];

/** Runs one call in the desktop app (after the user's OK there). A refusal or error comes back as the tool's text. */
export async function runComputerTool(name: ComputerToolName, args: Record<string, unknown>, opts: { callId?: string; project?: string } = {}): Promise<ToolRunResult & { ok: boolean }> {
  if (isScreenTool(name)) markScreenUsed();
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
  if (isScreenTool(name)) return describeScreenCall(name, args, running);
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
    case "open_url":
      return `${running ? "Opening" : "Opened"} ${s("url")}`;
    case "read_clipboard":
      return running ? "Reading the clipboard" : "Read the clipboard";
    case "write_clipboard":
      return running ? "Copying to the clipboard" : "Copied to the clipboard";
    case "take_screenshot":
      return running ? "Taking a screenshot" : "Took a screenshot";
    case "notify":
      return `${running ? "Notifying" : "Notified"}: ${s("title")}`;
    default:
      return name;
  }
}

/** Rounds of calls and answers per message in a chat (a Code session has its own step limit). */
export const MAX_COMPUTER_ROUNDS = 12;

/**
 * The computer tools a chat or Code session is offered. With screen control on, its screen_screenshot takes
 * take_screenshot's place: one way to see the screen, asked about only as Settings → Ask before using each app says
 * (two tools for the same thing and the model picks the one that asks every time).
 */
export const computerTools = (screen: boolean) => (screen ? COMPUTER_TOOLS.filter((t) => t.function.name !== "take_screenshot") : COMPUTER_TOOLS);

/** The chat's system-prompt line when computer access is on (`screen`: screen control is offered too). */
export const computerPrompt = (screen: boolean) =>
  `Computer access is on: you are running in the NeuralGTR desktop app on the user's own computer, and you can use run_terminal, read_computer_file, list_computer_dir and write_computer_file when the user asks for something on their computer (a command, a file, a folder), plus open_url, read_clipboard, write_clipboard, ${screen ? "" : "take_screenshot, "}and notify. The user approves each call in a dialog. Use full paths (~/... is the home folder). Don't use these tools for questions you can answer without the computer.`;
