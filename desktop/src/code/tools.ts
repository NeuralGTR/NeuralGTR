/**
 * The coding agent's tools, run in the main process for one project folder (docs/product/desktop.md#tools).
 * Every path goes through `resolveInside` plus a real-path check (no symlink out of the project), and
 * commands run in the macOS sandbox (`sandbox-exec`, rules.ts): writes only inside the project and temp,
 * no secrets, no network unless the user allows it. The page decides when to ask the user first; these
 * limits hold whatever the page asks for.
 */

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { glob, mkdir, readFile, readdir, realpath, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { ToolError, clip, commandEnv, isInside, numberLines, replaceExact, resolveInside, seatbeltProfile } from "./rules.js";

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

export type ToolResult = { output: string; edit?: EditResult; exitCode?: number };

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

export async function editFile(p: Project, a: { path: string; old_string: string; new_string: string; replace_all?: boolean }): Promise<ToolResult> {
  const abs = await safePath(p, a.path);
  const before = await readText(abs);
  const after = replaceExact(before, a.old_string, a.new_string, a.replace_all);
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
  return { output: clip(`${parts.join("\n") || "(no output)"}\n${status}`), exitCode: r.code ?? -1 };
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
  return { output: clip(r.stdout.trim() || "No changes.") };
}

/** Commits everything with the user's message; only the user's own button calls this (never the model). */
export async function gitCommit(p: Project, message: string): Promise<ToolResult> {
  if (!message.trim()) throw new ToolError("Write a commit message.");
  const add = await git(p, ["add", "-A"]);
  if (add.code !== 0) return { output: clip(add.stderr) };
  const r = await git(p, ["commit", "-m", message]);
  return { output: clip((r.stdout + "\n" + r.stderr).trim()), exitCode: r.code ?? -1 };
}

/** AGENTS.md at the project root, for the agent's instructions. */
export async function projectInstructions(p: Project): Promise<string | null> {
  const text = await readText(path.join(p.root, "AGENTS.md")).catch(() => null);
  return text ? clip(text, 40_000) : null;
}
