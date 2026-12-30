/**
 * The coding agent's tools, run in the main process for one project's folders (docs/product/code.md#tools).
 * Every path goes through `locate` plus a real-path check (no symlink out of the project's folders), and
 * commands run in the sandbox when the project has it on (Seatbelt on macOS, bubblewrap on Linux, a restricted token on
 * Windows; rules.ts): writes
 * only inside the project and temp, no secrets, no network unless the user allows it. The page decides when to ask the user first; these
 * limits hold whatever the page asks for.
 */

import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, statSync } from "node:fs";
import { copyFile, glob, lstat, mkdir, readFile, readdir, realpath, rename, rm, rmdir, stat, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Writable } from "node:stream";

import { CHECK_FILES, projectChecks as checksFrom } from "@/lib/agent/project-checks";

// eslint-disable-next-line no-restricted-syntax -- for ngtr, which has no window; the apps wait for sandboxKnown
import { execFile, gitArgs, NOT_FROM_HERE, programFile, spawn, spawnSync, withoutShim, type ChildProcess } from "../start.js";
import { doorFolder } from "../handover/door.js";
import { managedPolicy } from "../managed-policy.js";
import { hostPath, onHost } from "./host-command.js";
import { imageDataUrl, imageType, isPdf, MAX_IMAGE_BYTES, MAX_PDF_BYTES, readPdf } from "./media-files.js";
import { outlineOf } from "./outline.js";
import { applyHunks, parsePatch } from "./patch.js";
import {
  NETWORK_NOTE,
  ToolError,
  artifactLang,
  type ArtifactLang,
  WHOLE_OUTPUT,
  bwrapArgs,
  clip,
  commandEnv,
  isInside,
  networkBlocked,
  numberLines,
  projectPolicy,
  replaceExact,
  seatbeltProfile,
  shellArgv,
  verbatimArgs,
  windowsSandboxArgs,
  type SandboxPolicy,
} from "./rules.js";
import { redact, unfinished } from "./secrets.js";

export interface Project {
  /** The session's secrets for this call (secrets.ts), by variable name: only run_command and start_background get them. */
  secrets?: Record<string, string>;
  /** The main folder: commands, git, the terminal and the project's own files (.neuralgtr/, AGENTS.md) are here. */
  root: string;
  /**
   * More folders the project works in besides `root`, each a full path (docs/product/code.md#projects-with-several-folders).
   * The file tools reach them by full path, and the sandbox lets commands write them too.
   */
  folders?: string[];
  /** Commands may reach the network (package installs); on for new projects, the user can turn it off. */
  network: boolean;
  /**
   * A worktree session's project (docs/product/code.md#worktrees): the main repository's git folder, which its
   * git (index, objects, refs) writes to. Commands may write there too, as they may in the main project's own `.git`.
   */
  gitCommonDir?: string;
  /**
   * true: the user turned the sandbox on for this project (docs/product/code.md#turning-the-sandbox-on-or-off). Off by
   * default (owner, 2026-11-26): commands, git, hooks, formatter and terminal run as you, and the page asks before
   * every command.
   */
  sandbox?: boolean;
  /**
   * An automation works in it, with no one watching (set for one call, never kept). While the sandbox is off nothing of the
   * project runs by itself then: `outsideAlone`.
   */
  unattended?: boolean;
  /** For a worktree: the folder of the project whose approvals it shares (references.ts). */
  approvedRoot?: string;
}

/** Whether this project's commands run in the sandbox: only when the user turned it on, where the platform has one. */
export const sandboxed = (p: Project): boolean => {
  // A managed policy can require the sandbox (docs/product/code.md#managed-policy): then every project's commands use
  // it, and where there is none they don't run at all rather than run as the user.
  const required = managedPolicy()?.sandbox === "required";
  if (sandboxAvailable()) return required || p.sandbox === true;
  if (required) throw new ToolError("Your organization's policy requires the command sandbox, and this computer has none, so commands, hooks and the terminal can't run here.");
  return false;
};

/** No one is watching and there is no sandbox: only what the user allowed word for word may run code of the project. */
export const outsideAlone = (p: Project): boolean => p.unattended === true && !sandboxed(p);

/** Every folder of the project, the main one first. */
export const projectRoots = (p: Project): string[] => [p.root, ...(p.folders ?? [])];

/** Folders a project's commands may write besides its own (`write` in seatbeltProfile): its other folders, and a worktree's git folder. */
export const extraWrite = (p: Project): string[] => [...(p.folders ?? []), ...(p.gitCommonDir ? [p.gitCommonDir] : [])];

/**
 * Which of the project's folders `file` is in, and its path there: a path relative to the main folder, or a full path
 * into any of its folders. Lexical only (safePath also follows symlinks); throws when it is in none of them.
 */
export function locate(p: Project, file: string): { root: string; abs: string; rel: string } {
  if (typeof file !== "string" || file.includes("\0")) throw new ToolError("Invalid path.");
  const abs = path.resolve(p.root, file || ".");
  // The deepest folder that holds it wins (a folder may sit inside another one's parent, never inside it: addFolder).
  const root = projectRoots(p)
    .filter((r) => isInside(r, abs))
    .sort((x, y) => y.length - x.length)[0];
  if (!root) {
    const others = p.folders?.length ? ` or its other folders (${p.folders.join(", ")})` : "";
    throw new ToolError(`${file} is outside the project. Only files inside ${p.root}${others} can be used.`);
  }
  return { root, abs, rel: path.relative(root, abs) };
}

export interface EditResult {
  path: string;
  before: string;
  after: string;
}

/** `image`: a picture for the model (a screenshot), as a data URL. `edits`: every file a call changed when it changed
 * several (apply_patch); `edit` is then the first of them. */
/** A file the agent shared with `show_artifact`: what it is, and its content then (text, or a data URL for a picture). */
export type Artifact = { title: string; path: string; lang: ArtifactLang; content: string };
export type ToolResult = { output: string; edit?: EditResult; edits?: EditResult[]; exitCode?: number; image?: string; artifact?: Artifact };

const MAX_FILE = 2_000_000;
const SKIP_DIRS = new Set([".git", "node_modules", ".next", "dist", "build", "target", ".venv", "venv", "__pycache__", ".cache"]);

/** `rel` inside the project, also after following symlinks. */
async function safePath(p: Project, rel: string): Promise<string> {
  return (await placed(p, rel)).abs;
}

/** `safePath`'s path, and where it is once links are followed (a new file: by the deepest of its folders that exists). */
async function placed(p: Project, rel: string): Promise<{ root: string; abs: string; real: string }> {
  const { root, abs } = locate(p, rel);
  const realRoot = await realpath(root);
  let at = abs;
  let real = await realpath(at).catch(() => null);
  while (real === null) {
    // A link to something that isn't there: writing to it would make it, wherever it is.
    if (await lstat(at).then((s) => s.isSymbolicLink(), () => false)) throw new ToolError(`${rel} goes through a link to something that doesn't exist.`);
    if (path.dirname(at) === at) break;
    at = path.dirname(at);
    real = await realpath(at).catch(() => null);
  }
  const full = path.join(real ?? at, path.relative(at, abs));
  if (!isInside(realRoot, full)) throw new ToolError(`${rel} points outside the project folder.`);
  return { root, abs, real: path.relative(realRoot, full) };
}

/** A name that a file system takes for git's own folder: any case, and what macOS and Windows leave out or shorten. */
const GIT_NAME = /^(\.git|git~\d+)[. ]*(:.*)?$/i;
const isGits = (file: string) => file.split(/[\\/]/).some((x) => GIT_NAME.test(x.replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, "")));

/**
 * `safePath` for a file that is written, moved or deleted. git runs what its own files say (hooks, filters, converters), so
 * an agent no one watches may not change them while there is no sandbox.
 */
async function writePath(p: Project, rel: string): Promise<string> {
  const { root, abs, real } = await placed(p, rel);
  if ((isGits(path.relative(root, abs)) || isGits(real)) && outsideAlone(p))
    throw new ToolError(`${rel} is one of git's own files, which can make git run code. The sandbox is off for this project, so an automation can't change it.`);
  return abs;
}

/** How a path is shown to the agent: relative in the main folder, full in the project's other folders. */
const rel = (p: Project, abs: string) => (isInside(p.root, abs) ? path.relative(p.root, abs) || "." : abs);

/** A file's size, or why it can't be read. */
async function fileSize(abs: string): Promise<number> {
  const s = await stat(abs).catch(() => null);
  if (!s) throw new ToolError(`No such file: ${abs}`);
  if (s.isDirectory()) throw new ToolError(`${abs} is a folder. Use list_dir.`);
  return s.size;
}

export async function readText(abs: string): Promise<string> {
  const size = await fileSize(abs);
  if (size > MAX_FILE) throw new ToolError(`The file is ${Math.round(size / 1024)} KB, too big to read whole. Use grep to find the part you need.`);
  const buf = await readFile(abs);
  if (buf.subarray(0, 8000).includes(0)) throw new ToolError("This is a binary file.");
  return buf.toString("utf8");
}

const asToolError = (e: unknown): never => {
  throw new ToolError(e instanceof Error ? e.message : String(e));
};

/** A file's text to show the model: a text file's own, a PDF's page by page. */
async function shownText(abs: string): Promise<string> {
  if (!isPdf(abs)) return readText(abs);
  if ((await fileSize(abs)) > MAX_PDF_BYTES) throw new ToolError(`The PDF is over ${MAX_PDF_BYTES / 1024 / 1024} MB, too big to read.`);
  return readPdf(await readFile(abs), path.basename(abs)).catch(asToolError);
}

/** One file for the model (docs/product/code.md#pictures-and-pdfs): numbered lines, or the picture itself. */
export async function readAny(abs: string, a: { offset?: number; limit?: number }): Promise<ToolResult> {
  const mime = imageType(abs);
  if (mime) {
    if ((await fileSize(abs)) > MAX_IMAGE_BYTES) throw new ToolError(`The picture is over ${MAX_IMAGE_BYTES / 1024 / 1024} MB, too big to open.`);
    const image = await imageDataUrl(await readFile(abs), mime, path.basename(abs)).catch(asToolError);
    return { output: `${path.basename(abs)} is a picture. It follows in a message of its own.`, image };
  }
  const text = await shownText(abs);
  return { output: text ? numberLines(text, a.offset ?? 1, a.limit ?? 2000) : "(empty file)" };
}

export const readFileTool = async (p: Project, a: { path: string; offset?: number; limit?: number }): Promise<ToolResult> => readAny(await safePath(p, a.path), a);

/** How many files `read_files` reads in one call, and the lines it reads of each when no `limit` is given. */
export const READ_FILES_MAX = 20;
const READ_FILES_LINES = 500;

/**
 * `read_files`: several files (or parts) in one call, each under a `==> path <==` header, so a model reads what a task
 * needs in one step instead of one step per file. A file that can't be read gets its error under its header; the rest
 * are still read.
 */
export async function readFilesTool(p: Project, a: { files: { path: string; offset?: number; limit?: number }[] }): Promise<ToolResult> {
  if (!Array.isArray(a.files) || !a.files.length) throw new ToolError("files is required: a list of {path, offset?, limit?}.");
  if (a.files.length > READ_FILES_MAX) throw new ToolError(`At most ${READ_FILES_MAX} files in one call; split the rest into another call.`);
  const parts = await Promise.all(
    a.files.map(async (f) => {
      const name = typeof f?.path === "string" ? f.path : "(no path)";
      try {
        if (typeof f?.path !== "string" || !f.path) throw new ToolError("path is required.");
        const abs = await safePath(p, f.path);
        if (imageType(abs)) throw new ToolError("This is a picture. Open it with read_file, one at a time.");
        const text = await shownText(abs);
        return `==> ${name} <==\n${text ? numberLines(text, f.offset ?? 1, f.limit ?? READ_FILES_LINES) : "(empty file)"}`;
      } catch (e) {
        return `==> ${name} <==\nError: ${e instanceof Error ? e.message : String(e)}`;
      }
    }),
  );
  return { output: parts.join("\n\n") };
}

/** `outline`: a file's declarations (functions, classes, types, headings) with line numbers (outline.ts). */
export async function outlineTool(p: Project, a: { path: string }): Promise<ToolResult> {
  const abs = await safePath(p, a.path);
  const text = await readText(abs);
  const lines = outlineOf(text, abs);
  if (!lines) throw new ToolError(`No outline for ${path.extname(abs) || "this kind of"} file; use grep or read_file.`);
  const total = text.split("\n").length;
  return { output: lines.length ? `${rel(p, abs)} (${total} lines)\n${lines.join("\n")}` : `${rel(p, abs)} (${total} lines): no declarations found; use read_file.` };
}

/** Text artifacts up to 1 MB, pictures up to 4 MB: kept in the session, so a copy of it is what the user opens later. */
const ARTIFACT_TEXT = 1_000_000;
const ARTIFACT_IMAGE = 4_000_000;

/** `show_artifact`: a page, picture, document or diagram in the project, shown to the user as a card they open. */
export async function showArtifact(p: Project, a: { path: string; title?: string }): Promise<ToolResult> {
  const lang = artifactLang(a.path);
  if (!lang) throw new ToolError("Only .html, .svg, .md, .mmd (Mermaid) and pictures (.png, .jpg, .gif, .webp) can be shown as an artifact. Write the file as one of these first.");
  const abs = await safePath(p, a.path);
  const info = await stat(abs).catch(() => null);
  if (!info?.isFile()) throw new ToolError(`No such file: ${a.path}. Write it first, then show it.`);
  const cap = lang === "image" ? ARTIFACT_IMAGE : ARTIFACT_TEXT;
  if (info.size > cap) throw new ToolError(`${a.path} is ${Math.round(info.size / 1000)} KB; an artifact can be at most ${cap / 1_000_000} MB.`);
  const buf = await readFile(abs);
  const content = lang === "image" ? `data:${imageType(abs)};base64,${buf.toString("base64")}` : buf.toString("utf8");
  const shown = rel(p, abs);
  const title = (a.title ?? "").trim().slice(0, 120) || path.basename(shown);
  return { output: `Shown to the user as an artifact, "${title}" (${shown}): they open it from the session. Showing it again after a change shows the new version.`, artifact: { title, path: shown, lang, content } };
}

/** What generate_image / generate_video may save (the agent host names the file, lib/media/media.ts `mediaPath`). */
const MEDIA_EXT = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".mp4"]);
const MAX_MEDIA = 60_000_000;

/** `write_media`: a picture or video the agent host made, saved into the project. Never offered to the model itself. */
export async function writeMedia(p: Project, a: { path: string; data: string }): Promise<ToolResult> {
  if (!MEDIA_EXT.has(path.extname(a.path).toLowerCase())) throw new ToolError("Only pictures (.png, .jpg, .webp, .gif) and .mp4 videos are saved this way.");
  if (typeof a.data !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(a.data)) throw new ToolError("The file isn't base64.");
  const bytes = Buffer.from(a.data, "base64");
  if (!bytes.length || bytes.length > MAX_MEDIA) throw new ToolError("The file is empty or larger than 60 MB.");
  const abs = await writePath(p, a.path);
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, bytes);
  return { output: `Saved ${rel(p, abs)} (${Math.round(bytes.length / 1000)} KB).` };
}

/** Entries `list_dir` shows with `depth` before it stops, so a big tree can't flood the context. */
const LIST_MAX = 1000;

/** A folder's entries (folders end with /); with `depth` 2-5, the folders inside too, indented, in one call. */
export async function listDir(p: Project, a: { path?: string; depth?: number }): Promise<ToolResult> {
  const abs = await safePath(p, a.path ?? ".");
  const depth = Math.min(5, Math.max(1, Math.floor(Number(a.depth) || 1)));
  const lines: string[] = [];
  const walk = async (dir: string, level: number): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true });
    const sorted = entries
      .filter((e) => e.name !== ".git" && e.name !== ".DS_Store")
      .sort((x, y) => Number(y.isDirectory()) - Number(x.isDirectory()) || x.name.localeCompare(y.name));
    for (const e of sorted) {
      if (lines.length >= LIST_MAX) return;
      lines.push(`${"  ".repeat(level)}${e.isDirectory() ? `${e.name}/` : e.name}`);
      // Dependencies and builds are listed but not opened.
      if (e.isDirectory() && level + 1 < depth && !SKIP_DIRS.has(e.name)) await walk(path.join(dir, e.name), level + 1).catch(() => undefined);
    }
  };
  await walk(abs, 0).catch(() => {
    throw new ToolError(`No such folder: ${a.path ?? "."}`);
  });
  const more = lines.length >= LIST_MAX ? `\n[stopped at ${LIST_MAX} entries; list a subfolder or use a smaller depth]` : "";
  return { output: clip((lines.join("\n") || "(empty folder)") + more, 20_000) };
}

/**
 * What git ignores in the project's main folder (`.gitignore`, `.git/info/exclude`, the global excludes file), as a
 * test of a full path; nothing is ignored outside a repository or in the project's other folders. One git call:
 * ignored folders are listed once, not file by file.
 */
async function gitIgnored(p: Project): Promise<(abs: string) => boolean> {
  const r = await git(p, ["ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z"], 15_000).catch(() => null);
  if (!r || r.code !== 0) return () => false;
  const files = new Set<string>();
  const dirs: string[] = [];
  for (const e of r.stdout.split("\0").filter(Boolean)) {
    if (e.endsWith("/")) dirs.push(e);
    else files.add(e);
  }
  return (abs) => {
    if (!isInside(p.root, abs)) return false;
    const r = path.relative(p.root, abs).split(path.sep).join("/");
    return files.has(r) || dirs.some((d) => `${r}/`.startsWith(d));
  };
}

/** Files and folders by pattern; what git ignores is left out (gitIgnored). */
export async function globTool(p: Project, a: { pattern: string; path?: string }): Promise<ToolResult> {
  const base = await safePath(p, a.path ?? ".");
  if (path.isAbsolute(a.pattern) || a.pattern.split(/[\\/]/).includes("..")) throw new ToolError("Use a pattern relative to the project, without ..");
  const ignored = await gitIgnored(p);
  const out: string[] = [];
  for await (const f of glob(a.pattern, { cwd: base, exclude: (name: string) => SKIP_DIRS.has(path.basename(name)) || ignored(path.resolve(base, name)) })) {
    if (ignored(path.join(base, f))) continue;
    out.push(rel(p, path.join(base, f)));
    if (out.length >= 500) break;
  }
  return { output: out.length ? out.sort().join("\n") + (out.length >= 500 ? "\n[first 500 matches]" : "") : "No files matched." };
}

/** Where ripgrep is looked for after the bundled one: fixed places, never PATH (a project could put its own first). */
const RIPGREP = ["/opt/homebrew/bin/rg", "/usr/local/bin/rg", "/usr/bin/rg"];
let bundledRipgrep: string | null = null;

/** Where the bundled ripgrep is (scripts/fetch-ripgrep.mjs), set once at start; without one, an installed one or `walkGrep`. */
export function useRipgrep(file: string | null): void {
  bundledRipgrep = file;
}

const GREP_MAX = 300;

/**
 * Searches file contents (docs/product/code.md#search): with ripgrep, or `walkGrep` where there is none and for a
 * pattern ripgrep's engine doesn't take (look-around, backreferences). A path that isn't there and a search that
 * failed are errors, never "No matches": the model would take that as the text not being in the project.
 */
export async function grepTool(p: Project, a: { pattern: string; path?: string; glob?: string; ignore_case?: boolean }): Promise<ToolResult> {
  if (typeof a.pattern !== "string" || !a.pattern) throw new ToolError("pattern is required: the text or regular expression to look for.");
  const base = await safePath(p, a.path ?? ".");
  const info = await stat(base).catch(() => null);
  if (!info) throw new ToolError(`No such file or folder: ${a.path}. Use glob or list_dir to find it.`);
  // (?i) at the start is how most engines (ripgrep's too) write "ignore case"; JavaScript's has no such form.
  const inline = a.pattern.startsWith("(?i)");
  const pattern = inline ? a.pattern.slice(4) : a.pattern;
  const ignoreCase = inline || !!a.ignore_case;
  let re: RegExp;
  try {
    re = new RegExp(pattern, ignoreCase ? "i" : "");
  } catch {
    throw new ToolError("The pattern is not a valid regular expression. Escape special characters to search for them as text, e.g. \\( or \\[.");
  }
  // Globs are matched from the folder searched, so src/**/*.ts means the same with and without ripgrep.
  const dir = info.isDirectory() ? base : path.dirname(base);
  const own = bundledRipgrep && existsSync(bundledRipgrep) ? bundledRipgrep : null;
  const rg = own ?? RIPGREP.find((f) => existsSync(hostPath(f)));
  if (rg) {
    // Outside a repository nothing says to leave dependencies out.
    const files = ["--no-config", ...(a.glob ? ["--glob", a.glob] : []), "--glob", "!node_modules"];
    const search = (args: string[]) => run(rg, [...files, ...args, "--", base], { cwd: dir, env: commandEnv(process.env, p.root), timeoutMs: 30_000, here: rg === own });
    const shape = ["--line-number", "--with-filename", "--no-heading", "--color=never", "--max-count=50", "--max-columns=300", "--max-columns-preview"];
    const r = await search([...shape, ...(ignoreCase ? ["-i"] : []), "-e", pattern]);
    if (r.timedOut) throw new ToolError("The search took longer than 30 seconds and was stopped. Search a smaller folder, or add a glob.");
    const text = r.stdout.split("\n").map((l) => (l.startsWith(p.root + path.sep) ? l.slice(p.root.length + 1) : l)).join("\n").trim();
    const problem = r.stderr.trim().split("\n")[0].slice(0, 300);
    // 0: matches, 1: none, 2: something went wrong (a file it couldn't read still gives the other files' matches).
    if (r.code === 0 || (r.code === 2 && text)) return { output: clip(text, 20_000) + (r.code === 2 ? `\n[some files couldn't be searched: ${problem}]` : "") };
    // With a glob, whether any file matched it at all: a wrong glob isn't "the text isn't there".
    if (r.code === 1) return { output: a.glob && (await search(["--files", "--quiet"])).code === 1 ? noFiles(a.glob, a.path) : "No matches." };
    // The pattern is a valid JavaScript one (checked above), so the search below can still run it.
    if (!/regex parse error|look-around|backreference|regex could not be compiled/i.test(r.stderr)) throw new ToolError(`The search failed: ${problem || `ripgrep ended with code ${r.code}`}`);
  }
  return walkGrep(p, base, dir, re, a);
}

const noFiles = (glob: string, where?: string) => `No files matched the glob ${glob}${where ? ` in ${where}` : ""}, so nothing was searched. Globs are relative to the folder searched.`;

/** The search without ripgrep: a plain walk that leaves out what git ignores, dot folders, dependencies and builds. */
async function walkGrep(p: Project, base: string, dir: string, re: RegExp, a: { path?: string; glob?: string }): Promise<ToolResult> {
  const hits: string[] = [];
  let searched = 0;
  const exclude = a.glob?.startsWith("!") ?? false;
  const pattern = a.glob ? a.glob.slice(exclude ? 1 : 0).replace(/^\//, "") : null;
  // As ripgrep's: without a slash it is matched on the name, with one on the path from the folder searched.
  const wanted = (abs: string) =>
    !pattern || path.matchesGlob(pattern.includes("/") ? path.relative(dir, abs).split(path.sep).join("/") : path.basename(abs), pattern) !== exclude;
  const search = async (abs: string) => {
    if (!wanted(abs)) return;
    searched++;
    const text = await readText(abs).catch(() => "");
    text.split("\n").forEach((line, i) => {
      if (hits.length < GREP_MAX && re.test(line)) hits.push(`${rel(p, abs)}:${i + 1}:${line.slice(0, 300)}`);
    });
  };
  if (base !== dir) await search(base);
  else {
    const ignored = await gitIgnored(p);
    const walk = async (folder: string): Promise<void> => {
      const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
      for (const e of entries.sort((x, y) => x.name.localeCompare(y.name))) {
        if (hits.length >= GREP_MAX) return;
        const abs = path.join(folder, e.name);
        if (e.name.startsWith(".") || ignored(abs)) continue;
        if (e.isDirectory()) {
          if (!SKIP_DIRS.has(e.name)) await walk(abs);
        } else if (e.isFile()) await search(abs);
      }
    };
    await walk(base);
  }
  if (!hits.length) return { output: a.glob && !searched ? noFiles(a.glob, a.path) : "No matches." };
  return { output: hits.join("\n") + (hits.length >= GREP_MAX ? `\n[first ${GREP_MAX} matches; narrow the pattern, the folder or the glob]` : "") };
}

const NO_CHANGE = (file: string) =>
  `No change needed: ${file} already has this text (old_string and new_string are the same). Go on with the next step; to change it, put the new text in new_string.`;

export async function editFile(p: Project, a: { path: string; old_string: string; new_string: string; replace_all?: boolean }): Promise<ToolResult> {
  const abs = await writePath(p, a.path);
  const before = await readText(abs);
  const after = replaceExact(before, a.old_string, a.new_string, a.replace_all);
  if (after === before) return { output: NO_CHANGE(rel(p, abs)) };
  await writeFile(abs, after);
  return { output: `Edited ${rel(p, abs)}.`, edit: { path: rel(p, abs), before, after } };
}

export async function writeFileTool(p: Project, a: { path: string; content: string }): Promise<ToolResult> {
  if (typeof a.content !== "string") throw new ToolError("content must be text.");
  // Models that know the patch format sometimes send a patch here, which would replace the file with the patch
  // (Mistral, probe 2026-11-26). A file meant to hold a patch keeps its .patch/.diff name.
  if (/^\s*\*\*\* Begin Patch\s*\n\*\*\* (Add|Update|Delete) File: /.test(a.content) && !/\.(patch|diff)$/i.test(a.path))
    throw new ToolError(`That content is a patch, not the text of ${a.path}: nothing was written. Send the patch to apply_patch, or give write_file the whole new file.`);
  const abs = await writePath(p, a.path);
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

/**
 * Runs a program (no shell) and collects its output, ending it after `timeoutMs` or on `signal`. `verbatim`: Windows
 * arguments passed as they are (cmd.exe, `shellCommand`). `here`: a program the app itself carries, which the computer
 * can't see from outside the Flatpak, so it runs beside the app (host-command.ts).
 */
export function run(
  cmd: string,
  args: string[],
  opts: { cwd: string; env: Record<string, string>; timeoutMs: number; signal?: AbortSignal; input?: string; verbatim?: boolean; here?: boolean; max?: number },
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const [c, a, env] = opts.here ? [cmd, args, opts.env] : onHost(cmd, args, opts.cwd, opts.env);
    const child = spawn(c, a, { cwd: opts.cwd, env, detached: true, stdio: ["pipe", "pipe", "pipe"], windowsHide: true, windowsVerbatimArguments: opts.verbatim });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const cap = (s: string, d: string) => (s.length > (opts.max ?? 4_000_000) ? s : s + d);
    // Decoded by the stream, so a letter cut between two pieces stays whole.
    child.stdout.setEncoding("utf8").on("data", (d: string) => (stdout = cap(stdout, d)));
    child.stderr.setEncoding("utf8").on("data", (d: string) => (stderr = cap(stderr, d)));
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
    // A program can exit before reading its input (git with nothing to read): the write then fails with EPIPE, an
    // error event on stdin that would otherwise crash the process. Its exit code and output already say what happened.
    child.stdin.on("error", () => undefined);
    child.stdin.end(opts.input ?? "");
  });
}

const SEATBELT = "/usr/bin/sandbox-exec";
/** Where bubblewrap is looked for: fixed places, never PATH (a project could put its own `bwrap` first). */
const BWRAP = ["/usr/bin/bwrap", "/usr/local/bin/bwrap", "/bin/bwrap"];
type Sandboxer = { kind: "seatbelt" | "bwrap" | "restricted"; path: string };
let sandboxer: Sandboxer | null | undefined;
let windowsHelper: string | null = null;

/**
 * Where the Windows sandbox (`ngtr-sandbox.exe`, desktop/native/sandbox-win) is: set once at start by the app (next to
 * its resources) or `ngtr` (next to its script), never looked up on PATH.
 */
export function useSandboxHelper(file: string): void {
  windowsHelper = file;
  sandboxer = undefined;
  offReady = undefined;
  looking = null;
}

const comspec = () => process.env.ComSpec ?? path.win32.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "cmd.exe");
const windowsArgs = (policy: SandboxPolicy, tools = process.env.PATH ?? "") => windowsSandboxArgs(policy, tools, process.env.SystemRoot ?? "C:\\Windows");

/** What tells whether a sandbox works: its program, started once. */
type Start = [file: string, args: string[], options: { stdio: "ignore"; timeout: number; windowsHide: true; env?: NodeJS.ProcessEnv; cwd?: string }];

/** The sandbox this computer should have, and the start that shows whether it works (null: it needs none). */
function expected(): { sandbox: Sandboxer; probe: Start | null } | null {
  const home = os.homedir();
  if (process.platform === "darwin" && existsSync(SEATBELT)) return { sandbox: { kind: "seatbelt", path: SEATBELT }, probe: null };
  if (process.platform === "linux") {
    const bwrap = BWRAP.find((p) => existsSync(hostPath(p)));
    if (!bwrap) return null;
    const [c, a, env] = onHost(bwrap, [...bwrapArgs({ write: [], network: false, home }, () => null), "--", "/bin/true"], home, {});
    return { sandbox: { kind: "bwrap", path: bwrap }, probe: [c, a, { stdio: "ignore", timeout: 5000, windowsHide: true, env }] };
  }
  if (process.platform !== "win32" || !windowsHelper || !existsSync(windowsHelper)) return null;
  // With the network on: off needs the one-time setup (networkOffReady), and the sandbox works without it. And without the
  // tools on PATH, which cmd.exe doesn't need: the first command that gets them has Windows change the permissions of
  // everything in their folders, which can take longer than this may, while Code waits.
  const args = [...windowsArgs({ write: [], network: true, home }, ""), "--", comspec(), "/d", "/c", "exit 0"];
  return { sandbox: { kind: "restricted", path: windowsHelper }, probe: [windowsHelper, args, { stdio: "ignore", timeout: 15_000, windowsHide: true, cwd: os.tmpdir() }] };
}

const networkOffStart = (helper: string): Start => [helper, ["--status"], { stdio: "ignore", timeout: 15_000, windowsHide: true }];

/** Whether a start ends well, without standing still meanwhile. Never fails: a start that the system refuses didn't end well. */
const endsWell = ([file, args, options]: Start): Promise<boolean> =>
  new Promise((resolve) => {
    try {
      const child = spawn(file, args, options);
      child.once("error", () => resolve(false));
      child.once("exit", (code) => resolve(code === 0));
    } catch {
      // Node throws most of the system's refusals (a file of a wrong format, one that a rule blocks), and hands only a few to `error`.
      resolve(false);
    }
  });

let looking: Promise<void> | null = null;

/**
 * Finds out what `sandboxAvailable` and `networkOffReady` say, without standing still. An app with a window waits for this
 * before it asks them (`guarded` in host.ts): they start programs themselves otherwise, and wait, which on Windows can last
 * for ever while a screen reader is on (docs/operations/security.md#starting-programs).
 */
export function sandboxKnown(): Promise<void> {
  return (looking ??= (async () => {
    if (sandboxer === undefined) {
      const e = expected();
      sandboxer = e && (!e.probe || (await endsWell(e.probe))) ? e.sandbox : null;
    }
    if (sandboxer?.kind === "restricted" && offReady === undefined) offReady = await endsWell(networkOffStart(sandboxer.path));
  })());
}

/**
 * The sandbox this computer has: Seatbelt on macOS; on Linux, bubblewrap when it is installed and works (a kernel or
 * AppArmor policy that forbids unprivileged user namespaces stops it; then there is none), the computer's own inside
 * the Flatpak; on Windows, the sandbox helper (ngtr-sandbox.exe) when it is there and can start a command. Checked once per launch.
 */
function findSandbox(): Sandboxer | null {
  if (sandboxer !== undefined) return sandboxer;
  const e = expected();
  return (sandboxer = e && (!e.probe || spawnSync(...e.probe).status === 0) ? e.sandbox : null);
}

/** Whether commands can run sandboxed here (macOS, Linux with bubblewrap, Windows with the helper); elsewhere they run only with the user's approval each time. */
export const sandboxAvailable = () => findSandbox() !== null;

/**
 * Whether sandboxed commands can run with the network off. On Windows that needs the sandbox account and its firewall
 * rule, which an administrator sets up once (`setUpNetworkOff`; docs/product/code.md#the-sandbox-on-windows); the
 * other sandboxes always can.
 */
export function networkOffReady(): boolean {
  const sb = findSandbox();
  if (sb?.kind !== "restricted") return true;
  offReady ??= spawnSync(...networkOffStart(sb.path)).status === 0;
  return offReady;
}
let offReady: boolean | undefined;

/** Sets up network off on Windows (`ngtr-sandbox --setup`; Windows asks for an administrator). Resolves with the error, or null. */
export function setUpNetworkOff(): Promise<string | null> {
  const sb = findSandbox();
  if (sb?.kind !== "restricted") return Promise.resolve(null);
  return new Promise((resolve) =>
    execFile(sb.path, ["--setup"], { windowsHide: true, timeout: 10 * 60_000 }, (err, _out, stderr) => {
      const error = err ? String(stderr).replace(/^ngtr-sandbox: /, "").trim() || err.message : null;
      // Until the new answer is there the old one counts, so nobody who asks meanwhile stands still for it.
      void endsWell(networkOffStart(sb.path)).then((ready) => {
        offReady = ready;
        resolve(error);
      });
    }),
  );
}

/** Whether this computer's sandbox can hold `policy`: Windows has none for a command that may write anywhere (windowsSandboxArgs). */
export const sandboxCovers = (policy: SandboxPolicy) => sandboxAvailable() && !(findSandbox()?.kind === "restricted" && policy.write === "anywhere");

const pathKind = (p: string): "dir" | "file" | null => {
  try {
    const s = statSync(p);
    return s.isDirectory() ? "dir" : "file";
  } catch {
    return null;
  }
};

/** The program and arguments that run `argv` under `policy` in this computer's sandbox (call only where sandboxCovers(policy)). */
export function sandboxArgv(policy: SandboxPolicy, argv: readonly string[]): [string, string[]] {
  const sb = findSandbox();
  if (!sb) throw new ToolError("This computer has no command sandbox.");
  if (sb.kind === "seatbelt") return [sb.path, ["-p", seatbeltProfile(policy), ...argv]];
  if (sb.kind === "bwrap") {
    // bubblewrap covers only what is there, and a command may still run when the user says yes to the handover, which would make it.
    try {
      mkdirSync(doorFolder(policy.home), { recursive: true, mode: 0o700 });
    } catch {
      // Where it can't be made there is no handover either.
    }
    return [sb.path, [...bwrapArgs(policy, pathKind), "--", ...argv]];
  }
  return [sb.path, [...windowsArgs(policy), "--", ...withoutShim(argv[0], argv.slice(1))]];
}

/** A shell running `command`: cmd.exe on Windows, bash elsewhere (shellArgv). */
export const shellCommand = (command: string): string[] => shellArgv(command, process.platform, comspec());

/** `argv` as spawn's program, arguments and Windows verbatim flag, outside the sandbox: cmd.exe reads its own command line. */
export function direct(argv: readonly string[]): [string, string[], boolean] {
  const verbatim = process.platform === "win32" && argv[0] === comspec();
  return [argv[0], verbatim ? verbatimArgs(argv) : argv.slice(1), verbatim];
}

/** Programs started by name (git): on Windows the helper finds them on PATH; elsewhere through env, also inside the sandbox. */
export const byName = (name: string, args: readonly string[]): string[] => (process.platform === "win32" ? [programFile(name, process.env), ...args] : ["/usr/bin/env", name, ...args]);

/** A project's command policy (projectPolicy) with this computer's home and temp folders. */
export const commandPolicy = async (p: Project, root: string, network = p.network, write: readonly string[] = []): Promise<SandboxPolicy> =>
  projectPolicy({ root, home: os.homedir(), tmp: await tempDirs(), network, write: [...extraWrite(p), ...write] });

export async function tempDirs(): Promise<string[]> {
  // A Windows sandboxed command gets a temp folder of its own (the helper sets TEMP).
  if (process.platform === "win32") return [];
  const dirs = new Set<string>(["/private/tmp", "/private/var/folders"]);
  dirs.add(await realpath(os.tmpdir()).catch(() => os.tmpdir()));
  return [...dirs];
}

/** The command's process, in the sandbox where there is one (bash -c in the project folder; its own process group). */
async function spawnCommand(p: Project, command: string, stdin: "pipe" | "ignore") {
  const realRoot = await realpath(p.root);
  const env = commandEnv(process.env, p.root);
  const [cmd, args, verbatim] = sandboxed(p) ? [...sandboxArgv(await commandPolicy(p, realRoot), shellCommand(command)), false] : direct(shellCommand(command));
  const [c, a, e, input] = onHost(cmd, args, realRoot, env, p.secrets);
  const child = spawn(c, a, { cwd: realRoot, env: e, detached: true, stdio: [stdin, "pipe", "pipe", ...(input ? (["pipe"] as const) : [])], windowsHide: true, windowsVerbatimArguments: verbatim });
  if (input) {
    const pipe = child.stdio[3] as Writable;
    pipe.on("error", () => {});
    pipe.end(input);
  }
  return child;
}

/** Ends a process group (a test runner's children too). */
function killGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  try {
    if (child.pid) process.kill(-child.pid, signal);
  } catch {
    child.kill(signal);
  }
}

/**
 * Runs a command and returns its output. One still running at its timeout isn't killed: it moves to the
 * background (as if started with start_background) and the agent is told when it ends (`backgroundEnded`).
 * Only when every background slot is taken is it ended at the timeout, as before. A stop ends it either way
 * until it has moved.
 */
export async function runCommand(
  p: Project,
  a: { command: string; timeout_ms?: number },
  signal?: AbortSignal,
): Promise<ToolResult> {
  if (typeof a.command !== "string" || !a.command.trim()) throw new ToolError("command is empty.");
  const timeoutMs = Math.min(Math.max(a.timeout_ms ?? 120_000, 1000), 600_000);
  const child = await spawnCommand(p, a.command, "pipe");
  child.stdin?.on("error", () => {});
  child.stdin?.end("");
  let stdout = "";
  let stderr = "";
  const cap = (s: string, d: Buffer) => (s.length > 4_000_000 ? s : s + d.toString("utf8"));
  const onOut = (d: Buffer) => (stdout = cap(stdout, d));
  const onErr = (d: Buffer) => (stderr = cap(stderr, d));
  child.stdout?.on("data", onOut);
  child.stderr?.on("data", onErr);
  const stop = () => killGroup(child, "SIGKILL");
  signal?.addEventListener("abort", stop, { once: true });
  const ended = await new Promise<{ code: number | null } | "timeout">((resolve, reject) => {
    const timer = setTimeout(() => resolve("timeout"), timeoutMs);
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code });
    });
  }).finally(() => signal?.removeEventListener("abort", stop));
  // Before anything is cut short, so no half of a secret is left at the cut.
  const shown = (s: string) => redact(ended === "timeout" ? s.slice(0, s.length - unfinished(s, p.secrets)) : s, p.secrets).trimEnd();
  const parts = [shown(stdout), shown(stderr) ? `[stderr]\n${shown(stderr)}` : ""].filter(Boolean);
  const secs = Math.round(timeoutMs / 1000);
  if (ended === "timeout") {
    child.stdout?.off("data", onOut);
    child.stderr?.off("data", onErr);
    if (liveBackground() < MAX_BACKGROUND && !signal?.aborted) {
      const b = adopt(p, a.command, child, "");
      const so = clip(parts.join("\n") || "(no output yet)", WHOLE_OUTPUT);
      return { output: `${so}\n[still running after ${secs} s: moved to the background as ${b.id}. You'll be told when it ends; read_background shows its new output, stop_background ends it.]` };
    }
    stop();
    const text = clip(`${parts.join("\n") || "(no output)"}\n[timed out after ${secs} s]`, WHOLE_OUTPUT);
    return { output: text, exitCode: -1 };
  }
  const text = clip(`${parts.join("\n") || "(no output)"}\n[exit code ${ended.code}]`, WHOLE_OUTPUT);
  const offline = sandboxed(p) && !p.network && networkBlocked(a.command, text, ended.code !== 0);
  return { output: offline ? `${text}\n${NETWORK_NOTE}` : text, exitCode: ended.code ?? -1 };
}

/**
 * git in the project, with a fixed argument list (no shell) and in the same sandbox as the agent's
 * commands: the agent can write to .git (hooks, config), so hooks and git config from the repo must never
 * run outside it when the project's sandbox is on. Without it, an automation's git runs no hooks, and doesn't run at all
 * while its settings could make it run the project's files (`outsideAlone`). The repo's fsmonitor setting is ignored. `write`: folders it may write besides the project's
 * (a worktree's folder while it is made or removed, worktrees.ts). `more`: variables for git itself. `max`: how much of its output is read.
 */
export async function git(p: Project, args: string[], timeoutMs = 60_000, write: readonly string[] = [], more: Record<string, string> = {}, max?: number): Promise<RunResult> {
  const alone = outsideAlone(p);
  const env = { ...commandEnv(process.env, p.root), ...NOT_FROM_HERE, ...more, ...(alone ? ALONE.env : {}) };
  if (alone) await ownSettingsOnly(p, env);
  // A repository's own folder is only what is called .git: the project's files can't pass for one.
  const full = gitArgs(alone ? [...ALONE.args, ...args] : args, { hooks: !alone });
  if (!sandboxed(p)) return run("git", full, { cwd: p.root, env, timeoutMs, max });
  const realRoot = await realpath(p.root);
  // The app's own git calls need no network; on Windows, until network off is set up, they keep it (as commands did).
  const [cmd, sargs] = sandboxArgv(await commandPolicy(p, realRoot, !networkOffReady(), write), byName("git", full));
  return run(cmd, sargs, { cwd: realRoot, env, timeoutMs, max });
}

/** git's settings that name a command which the calls here can start. */
const GIT_STARTS = /^(filter\..+\.(clean|smudge|process)|diff\.external|diff\..+\.(command|textconv)|merge\..+\.driver|gpg\.ssh\.defaultkeycommand|hook\..+\.command|lfs\.extension\..+\.(clean|smudge)|lfs\.customtransfer\..+\.(path|args))$/;
const GIT_LFS = /^git-lfs (clean( --skip)? -- %f|smudge( --skip)? -- %f|filter-process( --skip)?)$/;
/** Programs that run the file they are given. */
const RUNS_FILES = /^((ba|da|z|k|c|tc|fi)?sh|env|cmd|pwsh|powershell|node|nodejs|deno|bun|python[\d.]*|py|perl[\d.]*|ruby[\d.]*|php[\d.]*|lua[\d.]*|osascript|[wc]script)(\.exe)?$/i;
/** git by itself, in an automation without the sandbox: it reaches no other repository and tidies up nothing. */
const ALONE = { args: ["-c", "safe.bareRepository=explicit", "-c", "gc.auto=0", "-c", "maintenance.auto=false"], env: { GIT_ALLOW_PROTOCOL: "none" } };
/** More than any list of files that is read whole. */
const WHOLE_LIST = 256_000_000;

/**
 * Whether a command in git's settings is one program of the computer, given at most git's placeholders. Anything more
 * (`sh tools/clean.sh`, `npx x`, `python -m x`) may be the project's code, which the agent can write.
 */
async function computersOwn(command: string, inProject: (file: string) => Promise<boolean>): Promise<boolean> {
  if (!command.trim() || GIT_LFS.test(command)) return true;
  const [program, ...rest] = command.trim().split(/\s+/);
  if (!/^[\w@%+:.,/\\-]+$/.test(program) || rest.some((x) => !/^(--|%[a-zA-Z])$/.test(x)) || RUNS_FILES.test(program.split(/[/\\]/).pop()!)) return false;
  return /[/\\]/.test(program) ? path.isAbsolute(program) && !(await inProject(program)) : true;
}

/**
 * Refuses git while its settings could make it run what the agent wrote: they come from a file of the project
 * (`include.path`), or start more than a program of the computer. A repository inside the project counts too, as git
 * looks into it with its own settings.
 */
async function ownSettingsOnly(p: Project, env: Record<string, string>): Promise<void> {
  const ask = async (cwd: string, args: string[]) => {
    const r = await run("git", gitArgs([...ALONE.args, ...args], { hooks: false }), { cwd, env, timeoutMs: 30_000, max: WHOLE_LIST });
    if (r.code !== 0 || r.stdout.length >= WHOLE_LIST) throw new ToolError(`git's settings couldn't be read: ${clip(r.stderr.trim() || "no answer", 300)}`);
    return r.stdout;
  };
  const real = (file: string) => realpath(file).catch(() => file);
  const roots = await Promise.all(projectRoots(p).map(real));
  // A worktree takes its settings from the project it was made from, whose files an earlier run may have changed.
  if (p.gitCommonDir && path.basename(p.gitCommonDir) === ".git") roots.push(await real(path.dirname(p.gitCommonDir)));
  const inProject = async (file: string) => {
    const at = await real(file);
    return roots.some((x) => isInside(x, at) || isInside(x, path.resolve(file)));
  };
  const refuse = (why: string) => new ToolError(`${why} The sandbox is off for this project, so an automation doesn't use git here.`);
  const seen = new Set<string>();
  const check = async (dir: string): Promise<void> => {
    if (seen.has(dir)) return;
    seen.add(dir);
    // Origin and setting take turns; a setting is its name, a line break and its value.
    const list = (await ask(dir, ["config", "--list", "--includes", "--show-origin", "-z"])).split("\0");
    const origins = new Map<string, string | null>();
    for (let i = 0; i + 1 < list.length; i += 2) {
      const origin = list[i];
      if (origin.startsWith("file:") && !origins.has(origin)) {
        const file = await real(path.resolve(dir, origin.slice("file:".length)));
        const root = roots.find((x) => isInside(x, file));
        origins.set(origin, root && !isGits(path.relative(root, file)) ? path.relative(root, file) : null);
      }
      const own = origins.get(origin);
      if (own) throw refuse(`git takes settings from ${own}, a file of the project, and they can make it run code.`);
      const at = list[i + 1].indexOf("\n");
      const name = at < 0 ? list[i + 1] : list[i + 1].slice(0, at);
      const value = at < 0 ? "" : list[i + 1].slice(at + 1);
      // git would fetch files as it needs them, and takes one that it can't fetch for deleted.
      if (/^(remote\..+\.(promisor|partialclonefilter)|extensions\.partialclone)$/i.test(name) && value !== "false") throw refuse(`This is a partial clone (${name}), whose missing files git fetches by itself.`);
      // gpg's program is started as it is, without a shell: a name or a path, which may have spaces.
      const ok = /^gpg\.(.+\.)?program$/i.test(name) ? !/[/\\]/.test(value) || (path.isAbsolute(value) && !(await inProject(value))) : !GIT_STARTS.test(name.toLowerCase()) || (await computersOwn(value, inProject));
      if (!ok) throw refuse(`git's setting ${name} starts "${clip(value, 200)}", which may run files of the project.`);
    }
    const files = await ask(dir, ["ls-files", "-s", "-z"]).catch((e: Error) => {
      if (e.message.includes("not a git repository")) return "";
      throw e;
    });
    for (const e of files.split("\0")) {
      const inner = e.startsWith("160000 ") ? path.join(dir, e.slice(e.indexOf("\t") + 1)) : null;
      if (inner && existsSync(path.join(inner, ".git"))) await check(await real(inner));
    }
  };
  await check(roots[0]);
}

/** Porcelain codes of a file with a merge conflict (both sides changed it, or one deleted what the other changed). */
const CONFLICT = new Set(["DD", "AU", "UD", "UA", "DU", "AA", "UU"]);

/** A git operation that stopped halfway, by the file git leaves in its folder while it waits. */
const IN_PROGRESS: [file: string, what: string, finish: string, abort: string | null][] = [
  ["rebase-merge", "A rebase", "git rebase --continue", "git rebase --abort"],
  ["rebase-apply", "A rebase or git am", "git rebase --continue", "git rebase --abort"],
  ["MERGE_HEAD", "A merge", "git commit", "git merge --abort"],
  ["CHERRY_PICK_HEAD", "A cherry-pick", "git cherry-pick --continue", "git cherry-pick --abort"],
  ["REVERT_HEAD", "A revert", "git revert --continue", "git revert --abort"],
  ["BISECT_LOG", "A bisect", "git bisect reset", null],
];

/**
 * What git_status adds after git's short status (docs/product/code.md#merge-conflicts): the operation that stopped
 * halfway, the files with conflicts, and how to go on, so a model that only knows "status" isn't left guessing.
 * `inProgress`: the names in IN_PROGRESS that exist in the git folder.
 */
export function statusNote(short: string, inProgress: readonly string[]): string {
  const conflicted = short
    .split("\n")
    .filter((l) => CONFLICT.has(l.slice(0, 2)))
    .map((l) => l.slice(3).trim());
  const op = IN_PROGRESS.find(([file]) => inProgress.includes(file));
  if (!op && !conflicted.length) return "";
  const lines: string[] = [];
  if (op) lines.push(`${op[1]} is in progress and stopped${conflicted.length ? " on conflicts" : ""}.`);
  if (conflicted.length) {
    lines.push(`Files with conflicts: ${conflicted.join(", ")}.`);
    lines.push("Resolve each one: read it, keep the right parts of both sides between the <<<<<<<, ======= and >>>>>>> markers and remove the markers, then git add it with run_command.");
  }
  if (op) lines.push(op[3] ? `When every file is resolved, finish with \`${op[2]}\`, or ask the user before giving up with \`${op[3]}\`.` : `End it with \`${op[2]}\` when you are done.`);
  return lines.join("\n");
}

export async function gitStatus(p: Project): Promise<ToolResult> {
  const r = await git(p, ["status", "--short", "--branch"]);
  if (r.code !== 0) return { output: r.stderr.includes("not a git repository") ? "This folder is not a git repository." : clip(r.stderr) };
  const short = r.stdout.trimEnd();
  const dir = await git(p, ["rev-parse", "--absolute-git-dir"]);
  const gitDir = dir.code === 0 ? dir.stdout.trim() : "";
  const inProgress = gitDir ? IN_PROGRESS.map(([f]) => f).filter((f) => existsSync(path.join(gitDir, f))) : [];
  const note = statusNote(short, inProgress);
  return { output: [short.trim() || "Clean.", note].filter(Boolean).join("\n\n") };
}

/** A commit, a branch or a range of them, as git_diff's `ref` takes it: names only, so it can never be an option. */
export const GIT_REF = /^(?!-)[\w./@^~{}-]+(\.{2,3}[\w./@^~{}-]+)?$/;

/** git's name for a commit without files, to compare a repository that has no commits yet with. */
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

/**
 * Everything `gitCommit` would commit: changed, staged, deleted and new files. git leaves new files out of a diff until it
 * knows of them, so they are named in a copy of the index and the user's own staging stays as it is.
 */
async function uncommitted(p: Project): Promise<ToolResult> {
  const at = await git(p, ["rev-parse", "--absolute-git-dir"]);
  if (at.code !== 0) return { output: clip(at.stderr) };
  const dir = at.stdout.trim();
  const index = path.join(dir, `neuralgtr-index-${randomUUID()}`);
  const own = { GIT_INDEX_FILE: index };
  try {
    // A new repository has no index yet.
    if (existsSync(path.join(dir, "index"))) await copyFile(path.join(dir, "index"), index);
    const add = await git(p, ["add", "-A", "-N"], 60_000, [], own);
    if (add.code !== 0) return { output: clip(add.stderr) };
    const head = await git(p, ["rev-parse", "-q", "--verify", "HEAD"]);
    const r = await git(p, ["diff", "--no-color", head.code === 0 ? "HEAD" : EMPTY_TREE], 60_000, [], own);
    if (r.code !== 0) return { output: clip(r.stderr) };
    return { output: clip(r.stdout.trim() || "No changes.", WHOLE_OUTPUT) };
  } finally {
    await rm(index, { force: true });
  }
}

/** `everything` is for the Changes view, not in the model's schema: what **Commit all** takes (`uncommitted`). */
export async function gitDiff(p: Project, a: { staged?: boolean; path?: string; ref?: string; stat?: boolean; everything?: boolean }): Promise<ToolResult> {
  if (a.everything === true) return uncommitted(p);
  const ref = typeof a.ref === "string" ? a.ref.trim() : "";
  if (ref && (!GIT_REF.test(ref) || ref.includes("...."))) throw new ToolError(`"${clip(ref, 80)}" isn't a commit, branch or range.`);
  // A commit id shows that commit (message and changes); a range, what changed between its ends; a branch, how the folder differs from it.
  const single = /^[0-9a-f]{7,40}$/i.test(ref);
  const args = single
    ? ["show", "--no-color", "--format=commit %H%nAuthor: %an%nDate: %ad%n%n%B", ...(a.stat ? ["--stat"] : []), ref]
    : ["diff", "--no-color", ...(a.stat ? ["--stat"] : []), ...(a.staged && !ref ? ["--staged"] : []), ...(ref ? [ref] : [])];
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

/** Your own instructions for one project, kept out of the repo (docs/product/code.md#the-neuralgtr-folder). */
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
  const [shared, local, ...others] = await Promise.all([read("AGENTS.md"), read(LOCAL_INSTRUCTIONS), ...(p.folders ?? []).map((f) => read(path.join(f, "AGENTS.md")))]);
  // Each other folder's own AGENTS.md, for the files there (docs/product/code.md#projects-with-several-folders).
  const theirs = (p.folders ?? []).flatMap((f, i) => (others[i] ? [`## ${path.join(f, "AGENTS.md")} (for files in ${f})\n\n${clip(others[i], 20_000)}`] : []));
  if (!local && !theirs.length) return shared ? clip(shared, 40_000) : null;
  const mine = local ? [`## The user's own instructions for this project (${LOCAL_INSTRUCTIONS}, not in the repo; they win where they differ)\n\n${clip(local, 10_000)}`] : [];
  return [shared ? clip(shared, 40_000) : "(No AGENTS.md at the project root.)", ...theirs, ...mine].join("\n\n");
}

/**
 * The project's own test, lint, format and build commands for the prompt (docs/product/code.md#project-checks),
 * from its config files at the main folder's root (lib/agent/project-checks.ts). Links aren't followed and big files
 * are skipped, like everything read into the prompt.
 */
export async function projectChecks(p: Project): Promise<string | null> {
  const files: Partial<Record<(typeof CHECK_FILES)[number], string>> = {};
  await Promise.all(
    CHECK_FILES.map(async (name) => {
      const abs = path.join(p.root, name);
      const s = await lstat(abs).catch(() => null);
      if (!s?.isFile()) return;
      // Lock files only count by being there.
      files[name] = /lock/.test(name) || s.size > 256_000 ? "" : await readFile(abs, "utf8").catch(() => "");
    }),
  );
  return checksFrom(files);
}

// ---------------------------------------------------------------------------------------------
// More file and git tools (docs/product/code.md#tools)

/** Several exact replacements in one file, all or none (one bad edit leaves the file unchanged). */
export async function multiEdit(p: Project, a: { path: string; edits: { old_string: string; new_string: string; replace_all?: boolean }[] }): Promise<ToolResult> {
  if (!Array.isArray(a.edits) || !a.edits.length) throw new ToolError("edits must be a list of {old_string, new_string}.");
  const abs = await writePath(p, a.path);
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

/**
 * apply_patch (docs/product/code.md#apply-patch): several files added, changed, moved or deleted in one call, all or
 * none. Every file is read and every hunk placed before anything is written, so a hunk that doesn't fit, a path outside
 * the project or a file in the way leaves the project as it was. `edits` lists each file's before and after (for the
 * diff, checkpoints' changed-file list and the formatter); `edit` is the first of them.
 */
export async function applyPatch(p: Project, a: { patch: string }): Promise<ToolResult> {
  if (typeof a.patch !== "string" || !a.patch.trim()) throw new ToolError("patch is empty.");
  const ops = parsePatch(a.patch);
  if (ops.length > 100) throw new ToolError("A patch can change at most 100 files. Split it into several calls.");
  type Planned = { abs: string; to?: string; before: string; after: string | null; edit: EditResult; line: string };
  const plan: Planned[] = [];
  const touched = new Set<string>();
  const claim = (abs: string, shown: string) => {
    if (touched.has(abs)) throw new ToolError(`${shown} appears twice in the patch. Put all its changes under one *** Update File. No files were changed.`);
    touched.add(abs);
  };
  for (const op of ops) {
    const abs = await writePath(p, op.path);
    const shown = rel(p, abs);
    if (shown === ".") throw new ToolError("The patch names the project folder itself, not a file.");
    claim(abs, shown);
    if (op.type === "add") {
      if (existsSync(abs)) throw new ToolError(`${shown} already exists. Change it with *** Update File instead. No files were changed.`);
      plan.push({ abs, before: "", after: op.content, edit: { path: shown, before: "", after: op.content }, line: `Created ${shown}` });
    } else if (op.type === "delete") {
      const before = await readText(abs).catch(() => {
        throw new ToolError(`${shown} doesn't exist, so it can't be deleted. No files were changed.`);
      });
      plan.push({ abs, before, after: null, edit: { path: shown, before, after: "" }, line: `Deleted ${shown}` });
    } else {
      const before = await readText(abs).catch((e: unknown) => {
        throw new ToolError(`${shown}: ${e instanceof Error ? e.message : String(e)} No files were changed.`);
      });
      const after = op.hunks.length ? applyHunks(before, op.hunks, shown) : before;
      let to: string | undefined;
      if (op.moveTo) {
        to = await writePath(p, op.moveTo);
        if (existsSync(to)) throw new ToolError(`${op.moveTo} already exists, so ${shown} can't move there. No files were changed.`);
        claim(to, rel(p, to));
      }
      const where = to ? rel(p, to) : shown;
      plan.push({ abs, to, before, after, edit: { path: where, before, after }, line: to ? `Moved ${shown} to ${where}${after !== before ? " and edited it" : ""}` : `Edited ${shown}` });
    }
  }
  for (const f of plan) {
    if (f.after === null) await unlink(f.abs);
    else if (f.to) {
      await mkdir(path.dirname(f.to), { recursive: true });
      await writeFile(f.to, f.after);
      await unlink(f.abs);
    } else {
      await mkdir(path.dirname(f.abs), { recursive: true });
      await writeFile(f.abs, f.after);
    }
  }
  const edits = plan.filter((f) => f.before !== f.after || f.to || f.after === null).map((f) => f.edit);
  return { output: `Applied the patch: ${plan.map((f) => f.line).join("; ")}.`, ...(edits.length ? { edit: edits[0], edits } : {}) };
}

/** Moves or renames a file or folder inside the project; never over an existing path. */
export async function moveFile(p: Project, a: { from: string; to: string }): Promise<ToolResult> {
  const from = await writePath(p, a.from);
  const to = await writePath(p, a.to);
  if (!existsSync(from)) throw new ToolError(`No such file or folder: ${a.from}`);
  if (existsSync(to)) throw new ToolError(`${a.to} already exists. Pick another name, or delete it first.`);
  if (projectRoots(p).some((r) => path.resolve(r) === from)) throw new ToolError("The project folder itself can't be moved.");
  await mkdir(path.dirname(to), { recursive: true });
  await rename(from, to);
  return { output: `Moved ${rel(p, from)} to ${rel(p, to)}.` };
}

/** Deletes a file, or an empty folder. A folder with files in it is refused (delete its files first, or ask the user). */
export async function deleteFile(p: Project, a: { path: string }): Promise<ToolResult> {
  const abs = await writePath(p, a.path);
  if (projectRoots(p).some((r) => path.resolve(r) === abs)) throw new ToolError("The project folder itself can't be deleted.");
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

/** Added to a commit that didn't happen: usually a pre-commit hook that failed or changed files. */
const COMMIT_FAILED =
  "[The commit didn't happen. If a pre-commit hook failed, fix what it reports; if it changed files (a formatter), check them with git_diff. Then call git_commit again. Never skip the hooks with --no-verify unless the user asks.]";

/**
 * The model's commit, when the user asked for one (always asked about in the app): exactly the given files (with
 * `git commit -- paths`, so other changes already staged stay out of it), or everything. The project's commit hooks
 * run as for any commit.
 */
export async function gitCommitTool(p: Project, a: { message: string; paths?: string[] }): Promise<ToolResult> {
  if (typeof a.message !== "string" || !a.message.trim()) throw new ToolError("Write a commit message.");
  const paths = Array.isArray(a.paths) && a.paths.length ? await Promise.all(a.paths.map(async (x) => rel(p, await safePath(p, String(x))))) : null;
  // New files must be known to git before `commit -- paths` can take them.
  const add = await git(p, ["add", ...(paths ? ["--", ...paths] : ["-A"])]);
  if (add.code !== 0) return { output: clip(add.stderr), exitCode: add.code ?? -1 };
  const r = await git(p, ["commit", "-m", a.message, ...(paths ? ["--", ...paths] : [])], 300_000);
  const out = clip((r.stdout + "\n" + r.stderr).trim());
  return { output: r.code === 0 ? out : `${out}\n${COMMIT_FAILED}`, exitCode: r.code ?? -1 };
}

/** `git_blame`: who last changed each line of a file (or of a range of it), and in which commit. */
export async function gitBlame(p: Project, a: { path: string; start?: number; end?: number }): Promise<ToolResult> {
  const file = rel(p, await safePath(p, a.path));
  const start = Math.max(1, Math.floor(Number(a.start) || 1));
  const end = a.end === undefined ? start + 199 : Math.max(start, Math.floor(Number(a.end) || start));
  const r = await git(p, ["blame", "--date=short", "-L", `${start},${Math.min(end, start + 999)}`, "--", file]);
  if (r.code !== 0) return { output: clip(r.stderr.trim()) };
  return { output: clip(r.stdout.trimEnd() || "No lines.", WHOLE_OUTPUT) };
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

/** A background command's lifecycle: running, then exited (and whether the agent has been told yet). */
export type BackgroundState = { status: "running" } | { status: "exited"; code: number; told: boolean };
export type BackgroundEvent = { type: "exit"; code: number } | { type: "told" };

/** The one transition: an exit is kept once (a later error doesn't change the code); "told" only after an exit. */
export function backgroundTransition(s: BackgroundState, e: BackgroundEvent): BackgroundState {
  if (e.type === "exit") return s.status === "running" ? { status: "exited", code: e.code, told: false } : s;
  return s.status === "exited" && !s.told ? { ...s, told: true } : s;
}

interface Background {
  id: string;
  root: string;
  command: string;
  output: string;
  secrets?: Record<string, string>;
  /** How much of `output` the model has read. */
  read: number;
  state: BackgroundState;
  stop: () => void;
}

const MAX_BACKGROUND = 5;
const background = new Map<string, Background>();
let backgroundSeq = 0;

const liveBackground = () => [...background.values()].filter((b) => b.state.status === "running").length;

/** Keeps a running process as a background command (start_background, or a command past its timeout). */
function adopt(p: Project, command: string, child: ChildProcess, output: string): Background {
  const b: Background = { id: `bg${++backgroundSeq}`, root: p.root, command, output, secrets: p.secrets, read: 0, state: { status: "running" }, stop: () => killGroup(child, "SIGTERM") };
  // Keep the last 200 KB: a server's log grows forever.
  const add = (d: Buffer) => {
    b.output += d.toString("utf8");
    if (b.output.length > 200_000) {
      const cut = b.output.length - 200_000;
      b.output = b.output.slice(cut);
      b.read = Math.max(0, b.read - cut);
    }
  };
  child.stdout?.on("data", add);
  child.stderr?.on("data", add);
  const exit = (code: number) => (b.state = backgroundTransition(b.state, { type: "exit", code }));
  child.on("close", (code) => exit(code ?? -1));
  child.on("error", (e) => {
    b.output += `\n${e.message}`;
    exit(-1);
  });
  background.set(b.id, b);
  return b;
}

export async function startBackground(p: Project, a: { command: string }): Promise<ToolResult> {
  if (typeof a.command !== "string" || !a.command.trim()) throw new ToolError("command is empty.");
  if (liveBackground() >= MAX_BACKGROUND) throw new ToolError(`${MAX_BACKGROUND} background commands are already running. Stop one with stop_background first.`);
  const b = adopt(p, a.command, await spawnCommand(p, a.command, "ignore"), "");
  // The first two seconds of output usually say whether it started (a port, or an error).
  await new Promise((r) => setTimeout(r, 2000));
  return { output: `Started ${b.id}: ${a.command}\n${backgroundReport(b)}` };
}

function backgroundReport(b: Background): string {
  // A secret half printed waits for its other half: read now, its first part would show.
  const upTo = b.output.length - (b.state.status === "running" ? unfinished(b.output.slice(b.read), b.secrets) : 0);
  const fresh = redact(b.output.slice(b.read, upTo), b.secrets);
  b.read = upTo;
  // The agent sees the exit here, so it isn't told again.
  b.state = backgroundTransition(b.state, { type: "told" });
  const status = b.state.status === "running" ? "[still running]" : `[exited with code ${b.state.code}]`;
  return `${clip(fresh.trimEnd() || "(no new output)", WHOLE_OUTPUT)}\n${status}`;
}

/** Background commands of this project still running, for the Inspector's **Running now** (secrets hidden). */
export function backgroundRunning(p: Project): { id: string; command: string }[] {
  return [...background.values()].filter((b) => b.root === p.root && b.state.status === "running").map((b) => ({ id: b.id, command: clip(redact(b.command, b.secrets), 200) }));
}

/** Background commands of this project that ended since the agent last heard, as lines; each is reported once. */
export function backgroundEnded(p: Project): string[] {
  const out: string[] = [];
  for (const b of background.values()) {
    const s = b.state;
    if (b.root !== p.root || s.status !== "exited" || s.told) continue;
    b.state = backgroundTransition(s, { type: "told" });
    out.push(`Background command ${b.id} (${clip(b.command, 200)}) exited with code ${s.code}.`);
  }
  return out;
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
  if (b.state.status === "running") b.stop();
  background.delete(b.id);
  return { output: `Stopped ${b.id} (${b.command}).` };
}

/** Ends every background command (the app is quitting). */
export function stopAllBackground(): void {
  for (const b of background.values()) if (b.state.status === "running") b.stop();
  background.clear();
}
