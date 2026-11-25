/**
 * Pure rules for the coding agent's tools (docs/product/desktop.md#the-coding-agent), kept free of Electron and
 * file-system calls so they can be unit tested: which paths a tool may touch, the macOS sandbox profile
 * commands run under, the environment they get, and how long outputs are cut.
 */

import path from "node:path";

/** Thrown for anything the agent may not do; its message goes back to the model as the tool's result. */
export class ToolError extends Error {}

/**
 * The absolute path of `rel` inside the project `root`, or a ToolError when it would leave it
 * (`..`, an absolute path elsewhere). Symlinks are checked separately against the real path (tools.ts).
 */
export function resolveInside(root: string, rel: string): string {
  if (typeof rel !== "string" || rel.includes("\0")) throw new ToolError("Invalid path.");
  const abs = path.resolve(root, rel || ".");
  if (!isInside(root, abs)) throw new ToolError(`${rel} is outside the project folder. Only files inside ${root} can be used.`);
  return abs;
}

export function isInside(root: string, abs: string): boolean {
  const r = path.resolve(root);
  const a = path.resolve(abs);
  return a === r || a.startsWith(r.endsWith(path.sep) ? r : r + path.sep);
}

/**
 * Files the app may open in their default app from Code ("Open" on a written file): pages, images, PDFs and
 * plain text only. Never scripts, apps or anything macOS would run (.command, .app, .sh, .terminal, ...).
 */
const PREVIEWABLE = new Set([".html", ".htm", ".svg", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".pdf", ".txt", ".md"]);
export function canPreview(rel: string): boolean {
  return PREVIEWABLE.has(path.extname(rel).toLowerCase());
}

/** Folders a project may never be: the whole disk, the home folder itself, system folders. */
export function projectFolderAllowed(dir: string, home: string): boolean {
  const d = path.resolve(dir);
  if (d === path.parse(d).root || d === path.resolve(home)) return false;
  return !["/System", "/usr", "/bin", "/sbin", "/etc", "/private", "/Library", "/Applications"].some((p) => d === p || d.startsWith(p + "/"));
}

/** Where projects started without a folder live (docs/product/desktop.md#starting-without-a-folder). */
export const SCRATCH_DIR = "NeuralGTR Code";

/** The next free name for a project started without a folder: "Untitled 1", "Untitled 2", ... */
export function nextScratchName(taken: string[]): string {
  const used = new Set(taken.map((t) => t.toLowerCase()));
  let n = 1;
  while (used.has(`untitled ${n}`)) n++;
  return `Untitled ${n}`;
}

/** Secrets under the home folder that commands may not read, even when they read other files there. */
export const PRIVATE_HOME_PATHS = [
  ".ssh",
  ".gnupg",
  ".aws",
  ".azure",
  ".kube",
  ".docker",
  ".netrc",
  ".npmrc",
  ".pypirc",
  ".git-credentials",
  ".config/gh",
  ".config/gcloud",
  "Library/Keychains",
  "Library/Cookies",
  "Library/Application Support/NeuralGTR",
  "Library/Application Support/Google/Chrome",
  "Library/Application Support/Firefox",
  "Library/Safari",
  "Library/Messages",
  "Library/Mail",
];

/** Seatbelt string literal (the profile language is Scheme-like). */
const lit = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

/**
 * The macOS sandbox profile a command runs under (`sandbox-exec -p`): writes only inside the project and
 * the temp folders, no reading of the secrets above, and no network unless `network` is on.
 */
export function seatbeltProfile(opts: { root: string; home: string; tmp: string[]; network: boolean }): string {
  const lines = [
    "(version 1)",
    "(allow default)",
    "(deny file-write*)",
    `(allow file-write* (subpath ${lit(opts.root)})${opts.tmp.map((t) => ` (subpath ${lit(t)})`).join("")} (literal "/dev/null") (literal "/dev/tty") (regex #"^/dev/fd/") (literal "/dev/dtracehelper"))`,
    `(deny file-read* ${PRIVATE_HOME_PATHS.map((p) => `(subpath ${lit(path.join(opts.home, p))})`).join(" ")})`,
  ];
  if (!opts.network) lines.push('(deny network* (remote ip "*:*") (remote unix-socket))', '(allow network* (remote ip "localhost:*"))');
  return lines.join("\n");
}

/** Cache folders under the home folder a local MCP server may write (npx, uvx and pip keep their downloads there). */
export const MCP_CACHE_PATHS = [".npm", ".cache", ".local/share", ".local/state", "Library/Caches", ".bun/install/cache"];

/**
 * The sandbox profile a local MCP server runs under (docs/product/desktop.md#mcp-servers): like a command's, but
 * with the network (most servers call an API) and its package caches writable; still no writing outside the
 * project, and no reading the secrets in PRIVATE_HOME_PATHS.
 */
export function mcpProfile(opts: { root: string; home: string; tmp: string[] }): string {
  const writable = [opts.root, ...opts.tmp, ...MCP_CACHE_PATHS.map((p) => path.join(opts.home, p))];
  return [
    "(version 1)",
    "(allow default)",
    "(deny file-write*)",
    `(allow file-write* ${writable.map((w) => `(subpath ${lit(w)})`).join(" ")} (literal "/dev/null") (literal "/dev/tty") (regex #"^/dev/fd/") (literal "/dev/dtracehelper"))`,
    `(deny file-read* ${PRIVATE_HOME_PATHS.map((p) => `(subpath ${lit(path.join(opts.home, p))})`).join(" ")})`,
  ].join("\n");
}

/**
 * The environment of an agent command: the user's PATH and locale, never the app's secrets (no
 * `NEURALGTR_*`, no provider keys). docs/product/desktop.md#safety-from-repo-content
 */
export function commandEnv(inherited: Record<string, string | undefined>, root: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const k of ["PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "LC_ALL", "TMPDIR", "TERM"]) {
    const v = inherited[k];
    if (v !== undefined) env[k] = v;
  }
  // GUI apps start with a short PATH; add the usual tool folders.
  const extra = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"];
  const parts = (env.PATH ?? "").split(":").filter(Boolean);
  env.PATH = [...parts, ...extra.filter((p) => !parts.includes(p))].join(":");
  env.PWD = root;
  env.TERM ??= "dumb";
  env.NO_COLOR = "1";
  env.GIT_TERMINAL_PROMPT = "0";
  env.CI = "1";
  return env;
}

/** Keeps the start and end of a long output (the end usually holds the error). */
export function clip(text: string, max = 30_000): string {
  if (text.length <= max) return text;
  const head = Math.floor(max * 0.4);
  const tail = max - head;
  return `${text.slice(0, head)}\n\n[... ${text.length - max} characters cut ...]\n\n${text.slice(-tail)}`;
}

/** Lines `offset..offset+limit` (1-based) with line numbers, the way the agent reads files. */
export function numberLines(text: string, offset = 1, limit = 2000): string {
  const lines = text.split("\n");
  const start = Math.max(1, Math.floor(offset));
  const slice = lines.slice(start - 1, start - 1 + Math.max(1, Math.floor(limit)));
  const width = String(start + slice.length).length;
  const body = slice.map((l, i) => `${String(start + i).padStart(width)}\t${l.length > 2000 ? l.slice(0, 2000) + " [line cut]" : l}`).join("\n");
  const more = start - 1 + slice.length < lines.length ? `\n[${lines.length - (start - 1 + slice.length)} more lines; read on with offset ${start + slice.length}]` : "";
  return body + more;
}

/**
 * One exact replacement: `old` must occur exactly once (or `all`), the way the edit tool works. Exact
 * strings are what smaller models get right most often.
 */
export function replaceExact(text: string, oldStr: string, newStr: string, all = false): string {
  if (!oldStr) throw new ToolError("old_string is empty. To create a file, use write_file.");
  const count = text.split(oldStr).length - 1;
  // old_string == new_string is usually an edit the model already made, read back: nothing to do, not a failure
  // (failing it sent smaller models round a read-and-edit-again loop).
  if (oldStr === newStr && count > 0) return text;
  if (count === 0) throw new ToolError("old_string was not found in the file. Read the file again and copy the text exactly, including indentation.");
  if (count > 1 && !all) throw new ToolError(`old_string occurs ${count} times. Add surrounding lines to make it unique, or set replace_all.`);
  return all ? text.split(oldStr).join(newStr) : text.replace(oldStr, () => newStr);
}

/*
 * Computer access (docs/product/desktop.md#computer-access): commands and files anywhere on the computer, for
 * Code sessions and chats that turned it on. The main process asks the user in a native dialog before each
 * action (host.ts), so these rules only decide which paths are reachable at all and how commands are confined.
 */

/** An absolute path from what the model wrote: `/abs`, `~` or `~/...` (relative paths are refused: no guessing the folder). */
export function computerPath(p: unknown, home: string): string {
  if (typeof p !== "string" || !p.trim() || p.includes("\0")) throw new ToolError("Give a full path, e.g. ~/Documents/notes.txt or /Users/you/project.");
  const s = p.trim();
  if (s === "~") return path.resolve(home);
  if (s.startsWith("~/")) return path.resolve(home, s.slice(2));
  if (!path.isAbsolute(s)) throw new ToolError(`${s} is not a full path. Start it with / or ~/.`);
  return path.resolve(s);
}

/** True for the secrets in PRIVATE_HOME_PATHS (and anything under them): never read, listed or written by computer access. */
export function isPrivatePath(abs: string, home: string): boolean {
  return PRIVATE_HOME_PATHS.some((p) => isInside(path.join(home, p), abs));
}

/**
 * The sandbox profile for a computer-access command (`run_terminal`): it may write and use the network like
 * the user, but still can't read or change the secrets above, unless the user ticked "use my credentials" for
 * this one command (then it runs with no profile at all).
 */
export function computerProfile(home: string): string {
  const secrets = PRIVATE_HOME_PATHS.map((p) => `(subpath ${lit(path.join(home, p))})`).join(" ");
  return ["(version 1)", "(allow default)", `(deny file-read* file-write* ${secrets})`].join("\n");
}

/** How a computer-access action is described in the approval dialog. */
export function approvalText(name: string, a: Record<string, unknown>, where: string): { message: string; detail: string } {
  const s = (k: string) => String(a[k] ?? "");
  switch (name) {
    case "run_terminal":
      return { message: "Run this command on your computer?", detail: `${s("command")}\n\nIn: ${where}\n\nIt runs as you, with network, outside the project sandbox.` };
    case "write_computer_file": {
      const lines = s("content").split("\n").length;
      return { message: "Write this file on your computer?", detail: `${where}\n\n${lines} ${lines === 1 ? "line" : "lines"}. An existing file is replaced.` };
    }
    case "list_computer_dir":
      return { message: "Let it see what's in this folder?", detail: where };
    case "open_url":
      return { message: "Open this page in your browser?", detail: s("url") };
    case "read_clipboard":
      return { message: "Let it read your clipboard?", detail: "What you copied last is sent to the model you chose." };
    case "write_clipboard": {
      const t = s("text");
      return { message: "Copy this to your clipboard?", detail: t.length > 400 ? `${t.slice(0, 400)}…` : t };
    }
    case "take_screenshot":
      return { message: "Let it take a screenshot of your screen?", detail: "The picture is sent to the model you chose." };
    default:
      return { message: "Let it read this file?", detail: `${where}\n\nThe file's text is sent to the model you chose.` };
  }
}

/** Computer-access tools that act on no path: the desktop extras (docs/product/desktop.md#computer-access). */
export const EXTRA_TOOLS = new Set(["open_url", "read_clipboard", "write_clipboard", "take_screenshot", "notify"]);

/** A URL `open_url` may open: http(s) only, no credentials in it. */
export function openableUrl(raw: unknown): string | null {
  try {
    const u = new URL(String(raw ?? ""));
    if ((u.protocol !== "https:" && u.protocol !== "http:") || u.username || u.password) return null;
    return u.toString();
  } catch {
    return null;
  }
}
