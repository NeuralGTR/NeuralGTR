/**
 * Pure rules for the coding agent's tools (docs/product/code.md), kept free of the system's parts and
 * file-system calls so they can be unit tested: which paths a tool may touch, the macOS sandbox profile
 * commands run under, the environment they get, and how long outputs are cut.
 */

import path from "node:path";

import { remoteCallAllowed } from "@/lib/pairing/pairing";
import { translator } from "../i18n.js";

const say = translator("desktop.computer");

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

/**
 * What a file shows as when the agent shares it as an artifact (`show_artifact`, docs/product/code.md#artifacts):
 * a page, a picture, a document or a diagram, by its extension. Null: not something the preview can show.
 */
export type ArtifactLang = "html" | "svg" | "markdown" | "mermaid" | "image";
const ARTIFACT_LANGS: Record<string, ArtifactLang> = {
  ".html": "html",
  ".htm": "html",
  ".svg": "svg",
  ".md": "markdown",
  ".markdown": "markdown",
  ".mmd": "mermaid",
  ".mermaid": "mermaid",
  ".png": "image",
  ".jpg": "image",
  ".jpeg": "image",
  ".gif": "image",
  ".webp": "image",
};
export const artifactLang = (rel: string): ArtifactLang | null => ARTIFACT_LANGS[path.extname(rel).toLowerCase()] ?? null;

/** Folders a project may never be: the whole disk, the home folder itself, system folders. */
export function projectFolderAllowed(dir: string, home: string): boolean {
  const d = path.resolve(dir);
  if (d === path.parse(d).root || d === path.resolve(home)) return false;
  return !["/System", "/usr", "/bin", "/sbin", "/etc", "/private", "/Library", "/Applications"].some((p) => d === p || d.startsWith(p + "/"));
}

/**
 * A project's other folders after the user picks more (docs/product/code.md#projects-with-several-folders): each
 * must be a folder a project may use, and none may hold or sit inside another of the project's folders (the file
 * tools would then not know which folder a path belongs to, and the folder would be counted twice). Picking a folder
 * the project already has is no change.
 */
export function addFolders(root: string, folders: readonly string[], picked: readonly string[], home: string): string[] {
  const out = [...folders];
  for (const raw of picked) {
    const d = path.resolve(raw);
    if (!projectFolderAllowed(d, home)) throw new ToolError(`${d} can't be part of a project: pick a project folder, not your whole home folder or a system folder.`);
    const all = [path.resolve(root), ...out.map((f) => path.resolve(f))];
    if (all.includes(d)) continue;
    const clash = all.find((r) => isInside(r, d) || isInside(d, r));
    if (clash) throw new ToolError(`${d} ${isInside(clash, d) ? "is inside" : "holds"} ${clash}, which is already part of this project.`);
    out.push(d);
  }
  return out;
}

/** The desktop app's list of Code projects, in its data folder; `ngtr` reads it to find the project for its folder. */
export const CODE_PROJECTS_FILE = "code-projects.json";

/** What the user approved of files that come with a project, in the same folder (trust.ts). */
export const CODE_TRUST_FILE = "code-hooks-trust.json";

/** What the user no longer wants to be asked, there too (remembered.ts). */
export const REMEMBERED_FILE = "remembered-approvals.json";

/** Where projects started without a folder live (docs/product/code.md#starting-without-a-folder). */
export const SCRATCH_DIR = "NeuralGTR Code";

/** The next free name for a project started without a folder: "Untitled 1", "Untitled 2", ... */
export function nextScratchName(taken: string[]): string {
  const used = new Set(taken.map((t) => t.toLowerCase()));
  let n = 1;
  while (used.has(`untitled ${n}`)) n++;
  return `Untitled ${n}`;
}

/**
 * Secrets under the home folder that commands may not read, even when they read other files there. Both desktop apps are
 * in it, with what the native one's system web view keeps in a folder of its own: sign-ins, which macOS and Linux leave
 * unencrypted (docs/operations/security.md#websites-in-the-native-app).
 */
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
  // Where the two desktop apps of 0.7.0 met, with the word that opened the way in.
  ".neuralgtr/handover",
  "Library/Keychains",
  "Library/Cookies",
  "Library/Application Support/NeuralGTR",
  "Library/Application Support/NeuralGTR Desktop",
  // As 0.7.0 called it, here and below: its copies are still out there.
  "Library/Application Support/NeuralGTR Native",
  "Library/WebKit/com.neuralgtr.native",
  "Library/HTTPStorages/com.neuralgtr.native",
  "Library/Caches/com.neuralgtr.native",
  "Library/Application Support/Google/Chrome",
  "Library/Application Support/Firefox",
  "Library/Safari",
  "Library/Messages",
  "Library/Mail",
  // Linux's places for the same things.
  ".config/NeuralGTR",
  ".config/NeuralGTR Desktop",
  ".config/NeuralGTR Native",
  ".local/share/neuralgtr-desktop",
  ".local/share/neuralgtr-native",
  ".var/app/com.neuralgtr.desktop",
  ".var/app/com.neuralgtr.NeuralGTR",
  ".var/app/com.neuralgtr.native",
  ".config/google-chrome",
  ".config/chromium",
  ".mozilla",
  ".local/share/keyrings",
  ".local/state/neuralgtr",
  ".password-store",
  ".cargo/credentials",
  ".cargo/credentials.toml",
  // Windows's places for the same things.
  "AppData/Roaming/NeuralGTR",
  "AppData/Roaming/NeuralGTR Desktop",
  "AppData/Roaming/NeuralGTR Native",
  "AppData/Local/neuralgtr-desktop",
  "AppData/Local/neuralgtr-native",
  // Of its builds before the first release.
  "AppData/Local/NeuralGTR Native",
  "AppData/Roaming/GitHub CLI",
  "AppData/Roaming/Mozilla",
  "AppData/Local/Google/Chrome/User Data",
  "AppData/Local/Microsoft/Edge/User Data",
  "AppData/Local/Microsoft/Credentials",
  "AppData/Roaming/Microsoft/Credentials",
  "AppData/Roaming/Microsoft/Protect",
];

/** Seatbelt string literal (the profile language is Scheme-like). */
const lit = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

/**
 * What a sandboxed process may do, for every sandbox (docs/product/code.md#the-sandbox-on-linux): Seatbelt on
 * macOS (`seatbeltProfile`), bubblewrap on Linux (`bwrapArgs`), a restricted token on Windows (`windowsSandboxArgs`). It may write only the `write` folders (or
 * anywhere, for computer access), never read or change PRIVATE_HOME_PATHS under `home`, and reach other machines only
 * when `network` is on (on Windows that needs a one-time setup by an administrator, `networkOffReady`).
 */
export interface SandboxPolicy {
  write: readonly string[] | "anywhere";
  network: boolean;
  home: string;
}

/**
 * A project's commands: writes only inside the project and the temp folders, no network unless `network` is on.
 * `write` adds folders a worktree session's git needs (docs/product/code.md#worktrees): the main repository's git
 * folder, which holds the worktree's index, objects and refs, and, while one is made or removed, its folder.
 */
export const projectPolicy = (o: { root: string; home: string; tmp: string[]; network: boolean; write?: readonly string[] }): SandboxPolicy => ({
  write: [o.root, ...o.tmp, ...(o.write ?? [])],
  network: o.network,
  home: o.home,
});

/** Cache folders under the home folder a local MCP server may write (npx, uvx and pip keep their downloads there). */
export const MCP_CACHE_PATHS = [
  ".npm",
  ".cache",
  ".local/share",
  ".local/state",
  "Library/Caches",
  ".bun/install/cache",
  "AppData/Local/npm-cache",
  "AppData/Local/pip",
  "AppData/Local/uv",
];

/**
 * A local MCP server (docs/product/code.md#mcp-servers): like a command, but with the network (most servers call
 * an API) and its package caches writable.
 */
export const mcpPolicy = (o: { root: string; home: string; tmp: string[] }): SandboxPolicy => ({
  write: [o.root, ...o.tmp, ...MCP_CACHE_PATHS.map((p) => path.join(o.home, p))],
  network: true,
  home: o.home,
});

/**
 * A computer-access command (`run_terminal`): it may write and use the network like the user, but still can't read
 * or change the secrets, unless the user ticked "use my credentials" for this one command (then it runs unconfined).
 */
export const computerPolicy = (home: string): SandboxPolicy => ({ write: "anywhere", network: true, home });

/** The macOS sandbox profile for a policy (`sandbox-exec -p`). */
export function seatbeltProfile(policy: SandboxPolicy): string {
  const secrets = PRIVATE_HOME_PATHS.map((p) => `(subpath ${lit(path.join(policy.home, p))})`).join(" ");
  const lines = ["(version 1)", "(allow default)"];
  if (policy.write === "anywhere") lines.push(`(deny file-read* file-write* ${secrets})`);
  else
    lines.push(
      "(deny file-write*)",
      `(allow file-write* ${policy.write.map((w) => `(subpath ${lit(w)})`).join(" ")} (literal "/dev/null") (literal "/dev/tty") (regex #"^/dev/fd/") (literal "/dev/dtracehelper"))`,
      `(deny file-read* ${secrets})`,
    );
  // Seatbelt can tell this computer from others, so local servers (a dev server, a database) stay reachable.
  if (!policy.network) lines.push('(deny network* (remote ip "*:*") (remote unix-socket))', '(allow network* (remote ip "localhost:*"))');
  return lines.join("\n");
}

/**
 * bubblewrap's arguments for a policy, up to the `--` before the command: the whole file system read-only (or
 * writable, for "anywhere"), the `write` folders writable on top, each secret covered by an empty folder (or
 * /dev/null for a file) so it can be neither read nor changed, a fresh /dev and /proc, and without `network` a
 * network namespace of its own: only its own loopback, so unlike Seatbelt it can't reach this computer's servers
 * either. `kind` says what a path is (bind mounts need it to exist); missing ones are left out. Mounts apply in order,
 * so the secrets, last, win over a writable folder that holds them. What is made while a command runs isn't covered in it.
 */
export function bwrapArgs(policy: SandboxPolicy, kind: (p: string) => "dir" | "file" | null): string[] {
  const args = ["--unshare-pid", "--unshare-ipc", "--unshare-uts"];
  if (!policy.network) args.push("--unshare-net");
  args.push(policy.write === "anywhere" ? "--bind" : "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc");
  if (policy.write !== "anywhere") for (const w of policy.write) if (kind(w) === "dir") args.push("--bind", w, w);
  for (const s of PRIVATE_HOME_PATHS) {
    const p = path.join(policy.home, s);
    const k = kind(p);
    if (k === "dir") args.push("--tmpfs", p);
    else if (k === "file") args.push("--ro-bind", "/dev/null", p);
  }
  return args;
}

/** PATH folders named like these hold a tool's programs; the tool's own files are in the folder above (Git\cmd, Python\Scripts). */
const TOOL_BIN = new Set(["bin", "cmd", "scripts", "sbin"]);

/**
 * The Windows sandbox's arguments for a policy, up to the `--` before the command (`ngtr-sandbox`,
 * desktop/native/sandbox-win; docs/product/code.md#the-sandbox-on-windows). The command reads only what every user
 * may read (the system, Program Files) and what is granted to it, so instead of hiding the secrets it is
 * given the tools on PATH (`pathEnv`, the folder above a `bin`/`cmd`/`Scripts` one) and `~/.gitconfig`, never a
 * folder that is or holds the home folder, a drive, the system folder or a secret. Windows can't confine a command
 * that may write anywhere without changing the whole disk's permissions, so `write: "anywhere"` has no Windows
 * sandbox (`sandboxCovers`). With `network` off the command runs as the sandbox account (`--no-network`), whose network a
 * firewall rule blocks; an administrator sets that up once (`code:set-network`).
 */
export function windowsSandboxArgs(policy: SandboxPolicy, pathEnv: string, systemRoot: string): string[] {
  if (policy.write === "anywhere") throw new ToolError("Windows has no sandbox for a command that may write anywhere.");
  const w = path.win32;
  const home = w.resolve(policy.home);
  const secrets = PRIVATE_HOME_PATHS.map((p) => w.join(home, p));
  const inside = (root: string, p: string) => {
    const r = w.resolve(root).toLowerCase();
    const a = w.resolve(p).toLowerCase();
    return a === r || a.startsWith(r.endsWith("\\") ? r : r + "\\");
  };
  const readable = (d: string) =>
    w.parse(d).root.toLowerCase() !== d.toLowerCase() &&
    !inside(d, home) &&
    !inside(systemRoot, d) &&
    !secrets.some((s) => inside(s, d) || inside(d, s));
  const read = new Set<string>();
  for (const raw of pathEnv.split(";")) {
    const dir = raw.trim().replace(/^"|"$/g, "");
    if (!w.isAbsolute(dir) || !/^([a-z]:|\\\\)/i.test(dir)) continue;
    const d = w.resolve(dir);
    const parent = w.dirname(d);
    const pick = [TOOL_BIN.has(w.basename(d).toLowerCase()) ? parent : null, d].find((c) => c && readable(c));
    if (pick) read.add(pick);
  }
  const args: string[] = policy.network ? [] : ["--no-network"];
  for (const d of policy.write) args.push("--write", w.resolve(d));
  for (const d of read) args.push("--read", d);
  args.push("--read-file", w.join(home, ".gitconfig"));
  return args;
}

/** The program and arguments that run `command` in a shell: cmd.exe on Windows (`comspec`), bash elsewhere. */
export const shellArgv = (command: string, platform: NodeJS.Platform, comspec: string): string[] =>
  platform === "win32" ? [comspec, "/d", "/s", "/c", command] : ["/bin/bash", "-c", command];

/**
 * shellArgv's Windows arguments for spawning cmd.exe directly: cmd reads the text after `/c` itself, so it is passed
 * with `windowsVerbatimArguments`, quoted once (`/d /s /c "command"`), the way Node's own `shell` option does.
 */
export const verbatimArgs = (argv: readonly string[]): string[] => [...argv.slice(1, -1), `"${argv[argv.length - 1]}"`];

/**
 * Inside the Flatpak (docs/product/desktop.md#flatpak), the agent's programs are the computer's, not the Flatpak
 * runtime's: each runs through `flatpak-spawn --host` in `cwd` with exactly `env`, and ends when the app's side of it
 * ends (`--watch-bus`), as a process group would. `envFd`: more variables are read from file descriptor 3.
 */
export function flatpakSpawnArgs(cmd: string, args: readonly string[], cwd: string, env: Record<string, string>, envFd = false): string[] {
  return ["--host", "--watch-bus", "--clear-env", ...(envFd ? ["--env-fd=3"] : []), `--directory=${cwd}`, ...Object.entries(env).map(([k, v]) => `--env=${k}=${v}`), cmd, ...args];
}

/**
 * The environment of an agent command: the user's PATH and locale, never the app's secrets (no
 * `NEURALGTR_*`, no provider keys). docs/product/code.md#safety-from-repo-content
 */
export function commandEnv(inherited: Record<string, string | undefined>, root: string): Record<string, string> {
  const win = process.platform === "win32";
  const env: Record<string, string> = {};
  // Windows programs also need where the system, the user's folders and temp are (without SystemRoot even networking
  // fails); its names are case-insensitive, so they are looked up that way.
  const keys = win
    ? ["PATH", "PATHEXT", "SystemRoot", "SystemDrive", "windir", "ComSpec", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA", "ProgramData", "ProgramFiles", "ProgramFiles(x86)", "CommonProgramFiles", "PROCESSOR_ARCHITECTURE", "NUMBER_OF_PROCESSORS", "OS", "USERNAME", "TEMP", "TMP", "LANG"]
    : ["PATH", "HOME", "USER", "LOGNAME", "SHELL", "LANG", "LC_ALL", "TMPDIR", "TERM"];
  const lower = new Map(Object.entries(inherited).map(([k, v]) => [k.toLowerCase(), v]));
  for (const k of keys) {
    const v = win ? lower.get(k.toLowerCase()) : inherited[k];
    if (v !== undefined) env[k] = v;
  }
  if (!win) {
    // GUI apps start with a short PATH; add the usual tool folders.
    const extra = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"];
    const parts = (env.PATH ?? "").split(":").filter(Boolean);
    env.PATH = [...parts, ...extra.filter((p) => !parts.includes(p))].join(":");
    env.TERM ??= "dumb";
  }
  env.PWD = root;
  env.NO_COLOR = "1";
  env.GIT_TERMINAL_PROMPT = "0";
  env.CI = "1";
  return env;
}

/** Keeps the start and end of a long output (the end usually holds the error). */
/** Errors that mean the host couldn't be reached (DNS, connect), as curl, git, npm, pip, cargo and others word them. */
const NETWORK_ERROR =
  /could not resolve host|couldn't resolve host|name ?resolution|failed to resolve|getaddrinfo|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ENETUNREACH|network is unreachable|temporary failure in name resolution|nodename nor servname|unable to access 'https?:|failed to connect to|curl: \((6|7)\)/i;
/** Commands that only work with the network (downloads, installs, fetches). */
const NETWORK_COMMAND =
  /\b(curl|wget|ping|ssh|scp|rsync)\b|\b(npm|pnpm|yarn|bun)\s+(i|install|add|view|info|create|update|outdated|publish)\b|\bpip3?\s+(install|download)\b|\buv\s+(add|sync|pip|lock)\b|\bgit\s+(clone|fetch|pull|push|ls-remote)\b|\bcargo\s+(add|install|update|fetch)\b|\bgo\s+(get|install|mod)\b|\bbrew\s/;

/**
 * Whether a failed command most likely failed because the sandbox blocks the network: its output names a
 * network error, or it is a download/install that failed or hung. The tool result then says so, since a
 * model can't tell from "exit=6" or a timeout and tends to retry the same command (docs/product/code.md#tools).
 */
export function networkBlocked(command: string, output: string, failed: boolean): boolean {
  if (!failed) return false;
  return NETWORK_ERROR.test(output) || NETWORK_COMMAND.test(command);
}

export const NETWORK_NOTE =
  "[The network is off for this project's commands (sandbox), so this can't work and retrying won't help. Don't run it again: do the task without it, or ask the user to turn on Network in the Inspector and say why.]";

/**
 * The cap for results the page keeps whole (commands, git diff, background output, MCP tools): the page cuts
 * what the model reads and saves the rest for read_output (web/src/lib/tools/tool-output.ts). Only a runaway
 * output reaches it.
 */
export const WHOLE_OUTPUT = 8_000_000;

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
  if (count > 1 && !all) throw new ToolError(`old_string occurs ${count} times. Add surrounding lines to make it unique, or set replace_all.`);
  if (count > 0) return all ? text.split(oldStr).join(newStr) : text.replace(oldStr, () => newStr);
  // Not found exactly: the slips models make most (line numbers copied from read_file, CRLF, trailing spaces,
  // different indentation, escaped \n). Used only when it matches one place, so it never guesses between two.
  const loose = looseMatch(text, oldStr, newStr);
  if (loose) return text.slice(0, loose.start) + loose.replacement + text.slice(loose.end);
  throw new ToolError(`old_string was not found in the file.${closestLines(text, oldStr)} Copy the text exactly from the file (without line numbers), or use read_file first.`);
}

/** A span of `text` matching `oldStr` once when compared loosely, and the new text to put there. */
function looseMatch(text: string, oldStr: string, newStr: string): { start: number; end: number; replacement: string } | null {
  for (const [o, n] of candidates(oldStr, newStr)) {
    if (o !== oldStr) {
      const count = text.split(o).length - 1;
      if (count === 1) {
        const start = text.indexOf(o);
        return { start, end: start + o.length, replacement: n };
      }
      if (count > 1) continue;
    }
    const lines = linesMatch(text, o, n);
    if (lines) return lines;
  }
  return null;
}

/** old/new pairs to try: as given, then with copied line numbers removed, CRLF/LF matched, and \n escapes unescaped. */
function candidates(oldStr: string, newStr: string): [string, string][] {
  const out: [string, string][] = [[oldStr, newStr]];
  const numbered = /^\s*\d+\t/;
  const strip = (s: string) => s.split("\n").map((l) => l.replace(numbered, "")).join("\n");
  if (oldStr.split("\n").every((l) => numbered.test(l) || !l)) out.push([strip(oldStr), newStr.split("\n").every((l) => numbered.test(l) || !l) ? strip(newStr) : newStr]);
  if (!oldStr.includes("\n") && oldStr.includes("\\n")) {
    const un = (s: string) => s.replace(/\\n/g, "\n").replace(/\\t/g, "\t").replace(/\\"/g, '"');
    out.push([un(oldStr), un(newStr)]);
  }
  return out.flatMap(([o, n]) => (o.includes("\r\n") ? [[o, n] as [string, string], [o.replace(/\r\n/g, "\n"), n.replace(/\r\n/g, "\n")] as [string, string]] : [[o, n] as [string, string], [o.replace(/\n/g, "\r\n"), n.replace(/\n/g, "\r\n")] as [string, string]]));
}

/**
 * Whole lines compared with surrounding whitespace ignored. The match must be unique; the new text is
 * re-indented by the difference between the file's indentation and old_string's first line.
 */
function linesMatch(text: string, oldStr: string, newStr: string): { start: number; end: number; replacement: string } | null {
  const want = oldStr.replace(/\n+$/, "").split("\n");
  while (want.length && !want[0].trim()) want.shift();
  if (!want.length || !want.some((l) => l.trim())) return null;
  const lines = text.split("\n");
  const norm = (l: string) => l.trim().replace(/\s+/g, " ");
  const hits: number[] = [];
  for (let i = 0; i + want.length <= lines.length; i++) {
    let ok = true;
    for (let j = 0; j < want.length && ok; j++) ok = norm(lines[i + j]) === norm(want[j]);
    if (ok) hits.push(i);
    if (hits.length > 1) return null;
  }
  if (hits.length !== 1) return null;
  const i = hits[0];
  const offset = (k: number) => lines.slice(0, k).reduce((n, l) => n + l.length + 1, 0);
  const indentOf = (l: string) => /^[ \t]*/.exec(l)?.[0] ?? "";
  const fileIndent = indentOf(lines[i]);
  const givenIndent = indentOf(want[0]);
  const replacement = newStr
    .replace(/\n+$/, "")
    .split("\n")
    .map((l) => l.replace(/\r$/, ""))
    .map((l) => (l.startsWith(givenIndent) ? fileIndent + l.slice(givenIndent.length) : l))
    // A CRLF file keeps its line endings.
    .join(lines[i].endsWith("\r") ? "\r\n" : "\n");
  const end = offset(i + want.length) - 1;
  // Keep a CRLF file's last line ending.
  const cr = lines[i + want.length - 1].endsWith("\r") && !replacement.endsWith("\r") ? "\r" : "";
  return { start: offset(i), end: Math.max(offset(i), end), replacement: replacement + cr };
}

/** The lines of the file most like old_string's first line, with numbers, so the next try can copy them. */
function closestLines(text: string, oldStr: string): string {
  const first = oldStr.split("\n").find((l) => l.trim())?.trim().replace(/^\d+\t/, "");
  if (!first) return "";
  const lines = text.split("\n");
  const words = new Set(first.split(/\W+/).filter((w) => w.length > 2));
  let best = -1;
  let score = 0;
  lines.forEach((l, i) => {
    const s = l.split(/\W+/).filter((w) => words.has(w)).length;
    if (s > score) [best, score] = [i, s];
  });
  if (best < 0 || score < Math.min(2, words.size)) return "";
  const n = oldStr.split("\n").length;
  const from = Math.max(0, best - 2);
  const shown = lines.slice(from, best + n + 2).map((l, k) => `${from + k + 1}\t${l.replace(/\r$/, "")}`);
  return ` The closest lines in the file are:\n${shown.join("\n")}\n`;
}

/*
 * Computer access (docs/product/code.md#computer-access): commands and files anywhere on the computer, for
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

/** How a computer-access action is described in the approval dialog. */
export function approvalText(name: string, a: Record<string, unknown>, where: string): { message: string; detail: string } {
  const s = (k: string) => String(a[k] ?? "");
  switch (name) {
    case "run_terminal":
      return { message: say("runMessage"), detail: say("runDetail", { command: s("command"), where }) };
    case "write_computer_file": {
      const lines = s("content").split("\n").length;
      return { message: say("writeMessage"), detail: say("writeDetail", { where, lines }) };
    }
    case "list_computer_dir":
      return { message: say("listMessage"), detail: where };
    case "open_url":
      return { message: say("openMessage"), detail: s("url") };
    case "read_clipboard":
      return { message: say("readClipboardMessage"), detail: say("readClipboardDetail") };
    case "write_clipboard": {
      const t = s("text");
      return { message: say("writeClipboardMessage"), detail: t.length > 400 ? `${t.slice(0, 400)}…` : t };
    }
    case "take_screenshot":
      return { message: say("screenshotMessage"), detail: say("screenshotDetail") };
    default:
      return { message: say("readMessage"), detail: say("readDetail", { where }) };
  }
}

/** Computer-access tools that act on no path: the desktop extras (docs/product/code.md#computer-access). */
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

/**
 * Calls a paired device with full access may make (docs/product/remote.md): the agent host's list (web/src/lib/pairing/
 * pairing.ts `remoteCallAllowed`), checked here again in the main process before any handler runs.
 */
export { remoteCallAllowed };
