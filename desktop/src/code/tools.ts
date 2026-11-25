/**
 * The coding agent's tools, run in the main process for one project folder (docs/product/desktop.md#tools).
 * Every path goes through `resolveInside` plus a real-path check (no symlink out of the project), and
 * commands run in the macOS sandbox (`sandbox-exec`, rules.ts): writes only inside the project and temp,
 * no secrets, no network unless the user allows it. The page decides when to ask the user first; these
 * limits hold whatever the page asks for.
 */

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { glob, lstat, mkdir, readFile, readdir, realpath, rename, rmdir, stat, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { NETWORK_NOTE, ToolError, WHOLE_OUTPUT, clip, commandEnv, isInside, networkBlocked, numberLines, replaceExact, resolveInside, seatbeltProfile } from "./rules.js";

export interface Project {
  root: string;
  /** Commands may reach the network (package installs); off by default. */
  network: boolean;
}

export interface EditResult {
  path: string;
  before: string;
  after: string;
}

/** `image`: a picture for the model (a screenshot), as a data URL. */
export type ToolResult = { output: string; edit?: EditResult; exitCode?: number; image?: string };

const MAX_FILE = 2_000_000;
const SKIP_DIRS = new Set([".git", "node_modules", ".next", "dist", "build", "target", ".venv", "venv", "__pycache__", ".cache"]);

/** `rel` inside the project, also after following symlinks. */
async function safePath(p: Project, rel: string): Promise<string> {
  const abs = resolveInside(p.root, rel);
  const real = await realpath(abs).catch(() => null);
  // A new file: check its folder instead.
  const check = real ?? (await realpath(path.dirname(abs)).catch(() => path.dirname(abs)));
  if (!isInside(await realpath(p.root), check)) throw new ToolError(`${rel} points outside the project folder.`);
  return abs;
}

const rel = (p: Project, abs: string) => path.relative(p.root, abs) || ".";

export async function readText(abs: string): Promise<string> {
  const s = await stat(abs).catch(() => null);
  if (!s) throw new ToolError(`No such file: ${abs}`);
  if (s.isDirectory()) throw new ToolError(`${abs} is a folder. Use list_dir.`);
  if (s.size > MAX_FILE) throw new ToolError(`The file is ${Math.round(s.size / 1024)} KB, too big to read whole. Use grep to find the part you need.`);
  const buf = await readFile(abs);
  if (buf.subarray(0, 8000).includes(0)) throw new ToolError("This is a binary file.");
  return buf.toString("utf8");
}

export async function readFileTool(p: Project, a: { path: string; offset?: number; limit?: number }): Promise<ToolResult> {
  const abs = await safePath(p, a.path);
  const text = await readText(abs);
  return { output: text ? numberLines(text, a.offset ?? 1, a.limit ?? 2000) : "(empty file)" };
}

export async function listDir(p: Project, a: { path?: string }): Promise<ToolResult> {
  const abs = await safePath(p, a.path ?? ".");
  const entries = await readdir(abs, { withFileTypes: true }).catch(() => {
    throw new ToolError(`No such folder: ${a.path ?? "."}`);
  });
  const lines = entries
    .filter((e) => e.name !== ".git" && e.name !== ".DS_Store")
    .sort((x, y) => Number(y.isDirectory()) - Number(x.isDirectory()) || x.name.localeCompare(y.name))
    .map((e) => (e.isDirectory() ? `${e.name}/` : e.name));
  return { output: clip(lines.join("\n") || "(empty folder)", 20_000) };
}

export async function globTool(p: Project, a: { pattern: string; path?: string }): Promise<ToolResult> {
  const base = await safePath(p, a.path ?? ".");
  if (path.isAbsolute(a.pattern) || a.pattern.split(/[\\/]/).includes("..")) throw new ToolError("Use a pattern relative to the project, without ..");
  const out: string[] = [];
  for await (const f of glob(a.pattern, { cwd: base, exclude: (name: string) => SKIP_DIRS.has(path.basename(name)) })) {
    out.push(path.relative(p.root, path.join(base, f)));
    if (out.length >= 500) break;
  }
  return { output: out.length ? out.sort().join("\n") + (out.length >= 500 ? "\n[first 500 matches]" : "") : "No files matched." };
}

/** ripgrep when it is installed (fast, respects .gitignore), else a plain walk of the project. */
export async function grepTool(p: Project, a: { pattern: string; path?: string; glob?: string; ignore_case?: boolean }): Promise<ToolResult> {
  const base = await safePath(p, a.path ?? ".");
  let re: RegExp;
  try {
    re = new RegExp(a.pattern, a.ignore_case ? "i" : "");
  } catch {
    throw new ToolError("The pattern is not a valid regular expression.");
  }
  const rg = ["/opt/homebrew/bin/rg", "/usr/local/bin/rg", "/usr/bin/rg"].find(existsSync);
  if (rg) {
    const args = ["--line-number", "--no-heading", "--color=never", "--max-count=50", "--max-columns=300", ...(a.ignore_case ? ["-i"] : []), ...(a.glob ? ["--glob", a.glob] : []), "-e", a.pattern, "--", base];
    const r = await run(rg, args, { cwd: p.root, env: commandEnv(process.env, p.root), timeoutMs: 30_000 });
    const text = r.stdout.split("\n").map((l) => (l.startsWith(p.root + path.sep) ? l.slice(p.root.length + 1) : l)).join("\n").trim();
    return { output: text ? clip(text, 20_000) : "No matches." };
  }
  const hits: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (hits.length >= 300) return;
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name) && !e.name.startsWith(".")) await walk(abs);
      } else if (e.isFile() && (!a.glob || path.matchesGlob(e.name, a.glob))) {
        const text = await readText(abs).catch(() => "");
        text.split("\n").forEach((line, i) => {
          if (hits.length < 300 && re.test(line)) hits.push(`${rel(p, abs)}:${i + 1}:${line.slice(0, 300)}`);
        });
      }
    }
  };
  await walk(base);
  return { output: hits.length ? hits.join("\n") : "No matches." };
}

const NO_CHANGE = (file: string) =>
  `No change needed: ${file} already has this text (old_string and new_string are the same). Go on with the next step; to change it, put the new text in new_string.`;

export async function editFile(p: Project, a: { path: string; old_string: string; new_string: string; replace_all?: boolean }): Promise<ToolResult> {
  const abs = await safePath(p, a.path);
  const before = await readText(abs);
  const after = replaceExact(before, a.old_string, a.new_string, a.replace_all);
  if (after === before) return { output: NO_CHANGE(rel(p, abs)) };
  await writeFile(abs, after);
  return { output: `Edited ${rel(p, abs)}.`, edit: { path: rel(p, abs), before, after } };
}

export async function writeFileTool(p: Project, a: { path: string; content: string }): Promise<ToolResult> {
  if (typeof a.content !== "string") throw new ToolError("content must be text.");
  const abs = await safePath(p, a.path);
  const before = existsSync(abs) ? await readText(abs) : "";
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, a.content);
  return { output: `${before ? "Wrote" : "Created"} ${rel(p, abs)} (${a.content.split("\n").length} lines).`, edit: { path: rel(p, abs), before, after: a.content } };
}

export interface RunResult {
  stdout: string;
  stderr: string;
  code: number | null;
  timedOut: boolean;
}

/** Runs a program (no shell) and collects its output, ending it after `timeoutMs` or on `signal`. */
export function run(cmd: string, args: string[], opts: { cwd: string; env: Record<string, string>; timeoutMs: number; signal?: AbortSignal; input?: string }): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: opts.cwd, env: opts.env, detached: true, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const cap = (s: string, d: Buffer) => (s.length > 4_000_000 ? s : s + d.toString("utf8"));
    child.stdout.on("data", (d: Buffer) => (stdout = cap(stdout, d)));
    child.stderr.on("data", (d: Buffer) => (stderr = cap(stderr, d)));
    // The whole process group, so a test runner's children stop too.
    const kill = () => {
      try {
        if (child.pid) process.kill(-child.pid, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, opts.timeoutMs);
    opts.signal?.addEventListener("abort", kill, { once: true });
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ stdout, stderr, code, timedOut });
    });
    child.stdin.end(opts.input ?? "");
  });
}

/** Whether commands can run sandboxed here (macOS); elsewhere they run only with the user's approval each time. */
export const sandboxAvailable = () => process.platform === "darwin" && existsSync("/usr/bin/sandbox-exec");

export async function tempDirs(): Promise<string[]> {
  const dirs = new Set<string>(["/private/tmp", "/private/var/folders"]);
  dirs.add(await realpath(os.tmpdir()).catch(() => os.tmpdir()));
  return [...dirs];
}

export async function runCommand(
  p: Project,
  a: { command: string; timeout_ms?: number },
  signal?: AbortSignal,
): Promise<ToolResult> {
  if (typeof a.command !== "string" || !a.command.trim()) throw new ToolError("command is empty.");
  const timeoutMs = Math.min(Math.max(a.timeout_ms ?? 120_000, 1000), 600_000);
  const env = commandEnv(process.env, p.root);
  const shell = "/bin/bash";
  const realRoot = await realpath(p.root);
  let r: RunResult;
  if (sandboxAvailable()) {
    const profile = seatbeltProfile({ root: realRoot, home: os.homedir(), tmp: await tempDirs(), network: p.network });
    r = await run("/usr/bin/sandbox-exec", ["-p", profile, shell, "-c", a.command], { cwd: realRoot, env, timeoutMs, signal });
  } else {
    r = await run(process.platform === "win32" ? "cmd.exe" : shell, process.platform === "win32" ? ["/d", "/s", "/c", a.command] : ["-c", a.command], { cwd: realRoot, env, timeoutMs, signal });
  }
  const parts = [r.stdout.trimEnd(), r.stderr.trimEnd() ? `[stderr]\n${r.stderr.trimEnd()}` : ""].filter(Boolean);
  const status = r.timedOut ? `[timed out after ${Math.round(timeoutMs / 1000)} s]` : `[exit code ${r.code}]`;
  const text = clip(`${parts.join("\n") || "(no output)"}\n${status}`, WHOLE_OUTPUT);
  const offline = sandboxAvailable() && !p.network && networkBlocked(a.command, text, r.timedOut || r.code !== 0);
  return { output: offline ? `${text}\n${NETWORK_NOTE}` : text, exitCode: r.code ?? -1 };
}

/**
 * git in the project, with a fixed argument list (no shell) and in the same sandbox as the agent's
 * commands: the agent can write to .git (hooks, config), so hooks and git config from the repo must never
 * run outside it. The repo's fsmonitor setting is ignored.
 */
export async function git(p: Project, args: string[], timeoutMs = 60_000): Promise<RunResult> {
  const env = commandEnv(process.env, p.root);
  const full = ["-c", "core.fsmonitor=false", ...args];
  if (!sandboxAvailable()) return run("git", full, { cwd: p.root, env, timeoutMs });
  const realRoot = await realpath(p.root);
  const profile = seatbeltProfile({ root: realRoot, home: os.homedir(), tmp: await tempDirs(), network: false });
  return run("/usr/bin/sandbox-exec", ["-p", profile, "/usr/bin/env", "git", ...full], { cwd: realRoot, env, timeoutMs });
}

export async function gitStatus(p: Project): Promise<ToolResult> {
  const r = await git(p, ["status", "--short", "--branch"]);
  if (r.code !== 0) return { output: r.stderr.includes("not a git repository") ? "This folder is not a git repository." : clip(r.stderr) };
  return { output: r.stdout.trim() || "Clean." };
}

export async function gitDiff(p: Project, a: { staged?: boolean; path?: string }): Promise<ToolResult> {
  const args = ["diff", "--no-color", ...(a.staged ? ["--staged"] : [])];
  if (a.path) args.push("--", rel(p, await safePath(p, a.path)));
  const r = await git(p, args);
  if (r.code !== 0) return { output: clip(r.stderr) };
  return { output: clip(r.stdout.trim() || "No changes.", WHOLE_OUTPUT) };
}

/** Commits everything with the user's message, from the app's own Commit button (the model's commits go through `gitCommitTool`, always asked). */
export async function gitCommit(p: Project, message: string): Promise<ToolResult> {
  if (!message.trim()) throw new ToolError("Write a commit message.");
  const add = await git(p, ["add", "-A"]);
  if (add.code !== 0) return { output: clip(add.stderr) };
  const r = await git(p, ["commit", "-m", message]);
  return { output: clip((r.stdout + "\n" + r.stderr).trim()), exitCode: r.code ?? -1 };
}

/** Your own instructions for one project, kept out of the repo (docs/product/desktop.md#the-neuralgtr-folder). */
export const LOCAL_INSTRUCTIONS = ".neuralgtr/AGENTS.local.md";

/**
 * The agent's instructions for the project: AGENTS.md at the root, then yours for this project from
 * `.neuralgtr/AGENTS.local.md` under a heading that says whose they are (they win where the two differ).
 */
export async function projectInstructions(p: Project): Promise<string | null> {
  // Through safePath, so a file that links out of the project (to ~/.ssh, say) is never read into the prompt.
  const read = (rel: string) =>
    safePath(p, rel)
      .then(readText)
      .then((t) => t.trim())
      .catch(() => "");
  const [shared, local] = await Promise.all([read("AGENTS.md"), read(LOCAL_INSTRUCTIONS)]);
  if (!local) return shared ? clip(shared, 40_000) : null;
  const mine = `## The user's own instructions for this project (${LOCAL_INSTRUCTIONS}, not in the repo; they win where they differ)\n\n${clip(local, 10_000)}`;
  return `${shared ? clip(shared, 40_000) : "(No AGENTS.md at the project root.)"}\n\n${mine}`;
}

// ---------------------------------------------------------------------------------------------
// More file and git tools (docs/product/desktop.md#tools)

/** Several exact replacements in one file, all or none (one bad edit leaves the file unchanged). */
export async function multiEdit(p: Project, a: { path: string; edits: { old_string: string; new_string: string; replace_all?: boolean }[] }): Promise<ToolResult> {
  if (!Array.isArray(a.edits) || !a.edits.length) throw new ToolError("edits must be a list of {old_string, new_string}.");
  const abs = await safePath(p, a.path);
  const before = await readText(abs);
  let after = before;
  a.edits.forEach((e, i) => {
    if (!e || typeof e.old_string !== "string" || typeof e.new_string !== "string") throw new ToolError(`Edit ${i + 1} needs old_string and new_string.`);
    try {
      after = replaceExact(after, e.old_string, e.new_string, e.replace_all);
    } catch (err) {
      throw new ToolError(`Edit ${i + 1} of ${a.edits.length}: ${err instanceof Error ? err.message : String(err)} No edits were made.`);
    }
  });
  if (after === before) return { output: NO_CHANGE(rel(p, abs)) };
  await writeFile(abs, after);
  return { output: `Edited ${rel(p, abs)} (${a.edits.length} ${a.edits.length === 1 ? "change" : "changes"}).`, edit: { path: rel(p, abs), before, after } };
}

/** Moves or renames a file or folder inside the project; never over an existing path. */
export async function moveFile(p: Project, a: { from: string; to: string }): Promise<ToolResult> {
  const from = await safePath(p, a.from);
  const to = await safePath(p, a.to);
  if (!existsSync(from)) throw new ToolError(`No such file or folder: ${a.from}`);
  if (existsSync(to)) throw new ToolError(`${a.to} already exists. Pick another name, or delete it first.`);
  if (rel(p, from) === ".") throw new ToolError("The project folder itself can't be moved.");
  await mkdir(path.dirname(to), { recursive: true });
  await rename(from, to);
  return { output: `Moved ${rel(p, from)} to ${rel(p, to)}.` };
}

/** Deletes a file, or an empty folder. A folder with files in it is refused (delete its files first, or ask the user). */
export async function deleteFile(p: Project, a: { path: string }): Promise<ToolResult> {
  const abs = await safePath(p, a.path);
  if (rel(p, abs) === ".") throw new ToolError("The project folder itself can't be deleted.");
  const s = await lstat(abs).catch(() => null);
  if (!s) throw new ToolError(`No such file or folder: ${a.path}`);
  if (s.isDirectory()) {
    if ((await readdir(abs)).length) throw new ToolError(`${a.path} is a folder with files in it. Delete the files first, or ask the user.`);
    await rmdir(abs);
    return { output: `Deleted the empty folder ${rel(p, abs)}.` };
  }
  const before = s.isFile() ? await readText(abs).catch(() => "") : "";
  await unlink(abs);
  return { output: `Deleted ${rel(p, abs)}.`, edit: { path: rel(p, abs), before, after: "" } };
}

export async function gitLog(p: Project, a: { count?: number; path?: string }): Promise<ToolResult> {
  const n = Math.min(Math.max(Number(a.count) || 15, 1), 100);
  const args = ["log", "--no-color", `-n${n}`, "--date=short", "--pretty=format:%h %ad %an  %s"];
  if (a.path) args.push("--", rel(p, await safePath(p, a.path)));
  const r = await git(p, args);
  if (r.code !== 0) return { output: r.stderr.includes("does not have any commits") ? "No commits yet." : clip(r.stderr) };
  return { output: r.stdout.trim() || "No commits." };
}

/** The model's commit, when the user asked for one (always asked about in the app): the given files, or everything. */
export async function gitCommitTool(p: Project, a: { message: string; paths?: string[] }): Promise<ToolResult> {
  if (typeof a.message !== "string" || !a.message.trim()) throw new ToolError("Write a commit message.");
  const paths = Array.isArray(a.paths) && a.paths.length ? await Promise.all(a.paths.map(async (x) => rel(p, await safePath(p, String(x))))) : null;
  const add = await git(p, ["add", ...(paths ? ["--", ...paths] : ["-A"])]);
  if (add.code !== 0) return { output: clip(add.stderr), exitCode: add.code ?? -1 };
  const r = await git(p, ["commit", "-m", a.message]);
  return { output: clip((r.stdout + "\n" + r.stderr).trim()), exitCode: r.code ?? -1 };
}

/** Lists branches, or switches to one (`create` makes it first). */
export async function gitBranch(p: Project, a: { name?: string; create?: boolean }): Promise<ToolResult> {
  if (!a.name) {
    const r = await git(p, ["branch", "--no-color", "--list"]);
    return { output: r.code === 0 ? r.stdout.trim() || "No branches yet." : clip(r.stderr) };
  }
  if (!/^[\w./-]{1,100}$/.test(a.name) || a.name.startsWith("-") || a.name.includes("..")) throw new ToolError("That isn't a valid branch name.");
  const r = await git(p, ["switch", ...(a.create ? ["-c"] : []), a.name]);
  return { output: clip((r.stdout + "\n" + r.stderr).trim() || `On ${a.name}.`), exitCode: r.code ?? -1 };
}

// ---------------------------------------------------------------------------------------------
// Background commands: dev servers and watchers, in the same sandbox as run_command

interface Background {
  id: string;
  root: string;
  command: string;
  output: string;
  /** How much of `output` the model has read. */
  read: number;
  code: number | null;
  stop: () => void;
}

const MAX_BACKGROUND = 5;
const background = new Map<string, Background>();
let backgroundSeq = 0;

export async function startBackground(p: Project, a: { command: string }): Promise<ToolResult> {
  if (typeof a.command !== "string" || !a.command.trim()) throw new ToolError("command is empty.");
  const live = [...background.values()].filter((b) => b.code === null);
  if (live.length >= MAX_BACKGROUND) throw new ToolError(`${MAX_BACKGROUND} background commands are already running. Stop one with stop_background first.`);
  const realRoot = await realpath(p.root);
  const env = commandEnv(process.env, p.root);
  const [cmd, args] = sandboxAvailable()
    ? ["/usr/bin/sandbox-exec", ["-p", seatbeltProfile({ root: realRoot, home: os.homedir(), tmp: await tempDirs(), network: p.network }), "/bin/bash", "-c", a.command]]
    : process.platform === "win32"
      ? ["cmd.exe", ["/d", "/s", "/c", a.command]]
      : ["/bin/bash", ["-c", a.command]];
  const child = spawn(cmd, args, { cwd: realRoot, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  const id = `bg${++backgroundSeq}`;
  const b: Background = {
    id,
    root: p.root,
    command: a.command,
    output: "",
    read: 0,
    code: null,
    stop: () => {
      try {
        if (child.pid) process.kill(-child.pid, "SIGTERM");
      } catch {
        child.kill("SIGTERM");
      }
    },
  };
  // Keep the last 200 KB: a server's log grows forever.
  const add = (d: Buffer) => {
    b.output += d.toString("utf8");
    if (b.output.length > 200_000) {
      const cut = b.output.length - 200_000;
      b.output = b.output.slice(cut);
      b.read = Math.max(0, b.read - cut);
    }
  };
  child.stdout.on("data", add);
  child.stderr.on("data", add);
  child.on("close", (code) => (b.code = code ?? -1));
  child.on("error", (e) => {
    b.output += `\n${e.message}`;
    b.code = -1;
  });
  background.set(id, b);
  // The first two seconds of output usually say whether it started (a port, or an error).
  await new Promise((r) => setTimeout(r, 2000));
  return { output: `Started ${id}: ${a.command}\n${backgroundReport(b)}` };
}

function backgroundReport(b: Background): string {
  const fresh = b.output.slice(b.read);
  b.read = b.output.length;
  const status = b.code === null ? "[still running]" : `[exited with code ${b.code}]`;
  return `${clip(fresh.trimEnd() || "(no new output)", WHOLE_OUTPUT)}\n${status}`;
}

function ownBackground(p: Project, id: unknown): Background {
  const b = background.get(String(id ?? ""));
  if (!b || b.root !== p.root) throw new ToolError(`No background command ${String(id)} in this project. Start one with start_background.`);
  return b;
}

export async function readBackground(p: Project, a: { id: string }): Promise<ToolResult> {
  return { output: backgroundReport(ownBackground(p, a.id)) };
}

export async function stopBackground(p: Project, a: { id: string }): Promise<ToolResult> {
  const b = ownBackground(p, a.id);
  if (b.code === null) b.stop();
  background.delete(b.id);
  return { output: `Stopped ${b.id} (${b.command}).` };
}

/** Ends every background command (the app is quitting). */
export function stopAllBackground(): void {
  for (const b of background.values()) if (b.code === null) b.stop();
  background.clear();
}
