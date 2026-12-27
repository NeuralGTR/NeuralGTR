/**
 * References (docs/product/code.md#references): named folders and git repositories outside the project that the
 * agent may read, such as a product's docs or a library's source. Listed in `.neuralgtr/references.json` (the
 * project's, approved in a native dialog like its hooks and MCP servers) and `~/.neuralgtr/references.json` (yours):
 *
 *   { "docs": { "source": "../product-docs", "use": "How features should behave" }, "effect": "Effect-TS/effect" }
 *
 * A folder is read where it is; a repository (`owner/repo` on GitHub, or an https:// git URL) is cloned shallowly
 * into the app's data folder and refreshed at most once a day when it is used. The agent only reads them, through the
 * `reference` tool; the system prompt lists each one with its line on when to use it, and `@name` in a message
 * attaches one.
 *
 * Plain Node: the main process and `ngtr` share it. Only the main process can approve a project's file.
 */

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { httpsUrl } from "../net-guard.js";
import { NO_HOOKS } from "./host-command.js";
import { ToolError, commandEnv, isInside, isPrivatePath, projectFolderAllowed } from "./rules.js";
import type { ToolResult } from "./tools.js";

export const MAX_REFERENCES = 30;
export const REFRESH_MS = 24 * 60 * 60 * 1000;
const NAME = /^[a-z0-9][a-z0-9_-]{0,39}$/i;
const MAX_READ = 256_000;
const MAX_LINES = 2000;
const MAX_HITS = 200;
const MAX_WALK = 20_000;
const SKIP = new Set([".git", "node_modules", "dist", "build", ".next", "target", "vendor", "__pycache__"]);

export type ReferenceKind = "folder" | "repo";

export interface Reference {
  name: string;
  kind: ReferenceKind;
  /** As written in the file. */
  source: string;
  /** When to use it, for the agent (and the approval dialog). */
  use: string;
  /** The folder, or the repository's https URL. */
  target: string;
  from: "project" | "user";
}

/** The references in one file. `base` is the folder relative folder paths start from. Throws a plain message. */
export function parseReferences(text: string, base: string, from: Reference["from"]): Reference[] {
  const home = os.homedir();
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new ToolError("references.json isn't valid JSON.");
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new ToolError('references.json must be an object of names, like { "docs": "../product-docs" }.');
  const entries = Object.entries(v as Record<string, unknown>);
  if (entries.length > MAX_REFERENCES) throw new ToolError(`references.json can list ${MAX_REFERENCES} references at most.`);
  return entries.map(([name, raw]): Reference => {
    if (!NAME.test(name)) throw new ToolError(`"${name.slice(0, 40)}" can't be a reference name: letters, numbers, - and _.`);
    const o = typeof raw === "string" ? { source: raw } : raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
    const source = typeof o.source === "string" ? o.source.trim() : "";
    if (!source) throw new ToolError(`The reference ${name} needs a source: a folder or a git repository.`);
    const use = typeof o.use === "string" ? o.use.replace(/\s+/g, " ").trim().slice(0, 300) : "";
    return { name, source, use, from, ...target(name, source, base, home) };
  });
}

function target(name: string, source: string, base: string, home: string): { kind: ReferenceKind; target: string } {
  if (/^(\.{1,2}([/\\]|$)|[/\\]|~([/\\]|$)|[a-z]:[/\\])/i.test(source)) {
    const abs = path.resolve(base, source.replace(/^~(?=[/\\]|$)/, home));
    // Never a whole home or system folder, nor where secrets live (the same list computer access protects).
    if (!projectFolderAllowed(abs, home) || isPrivatePath(abs, home)) throw new ToolError(`The reference ${name} can't be ${abs}: pick a project's folder, not a home, system or private one.`);
    return { kind: "folder", target: abs };
  }
  if (/^[\w-][\w.-]*\/[\w.-]+$/.test(source) && !source.includes("..")) return { kind: "repo", target: `https://github.com/${source.replace(/\.git$/, "")}.git` };
  const u = httpsUrl(source, false);
  if (u) return { kind: "repo", target: u.toString() };
  throw new ToolError(`The reference ${name}'s source must be a folder (./, ../, / or ~), owner/repo on GitHub, or an https:// git URL.`);
}

/** Where references' clones live: the app's data folder (the same one ngtr uses). */
export function referencesDir(): string {
  const home = os.homedir();
  const app =
    process.platform === "darwin"
      ? path.join(home, "Library", "Application Support", "NeuralGTR")
      : process.platform === "win32"
        ? path.join(process.env.APPDATA ?? path.join(home, "AppData", "Roaming"), "NeuralGTR")
        : path.join(process.env.XDG_CONFIG_HOME ?? path.join(home, ".config"), "NeuralGTR");
  return path.join(app, "references");
}

/** Approves a project's references.json (its hash); the main process sets this, so elsewhere a project's file isn't used. */
export type ApproveReferences = (project: { id: string; unattended?: boolean }, hash: string, text: string, refs: Reference[]) => Promise<boolean>;
let approver: ApproveReferences | null = null;
export const setReferenceApproval = (fn: ApproveReferences) => {
  approver = fn;
};

/** The approval dialog's text for a project's file. */
export function approvalDetail(refs: Reference[]): string {
  return refs.map((r) => `• ${r.name}: ${r.kind === "folder" ? `the folder ${r.target}` : `the repository ${r.target}`}${r.use ? `\n  ${r.use}` : ""}`).join("\n");
}

/** `approvedRoot`: for a worktree, the folder of the project whose approval it shares, so `../docs` stays the folder that was approved. */
type ReferenceProject = { root: string; id?: string; unattended?: boolean; approvedRoot?: string };

const readText = (file: string) => readFile(file, "utf8").catch(() => null);

/**
 * The references for a project: yours, then the project's (a name in both is the project's). A project's file counts
 * only once you approved that exact file. Problems are returned as notes, never thrown, so a bad file can't stop a turn.
 */
export async function listReferences(p: ReferenceProject): Promise<{ references: Reference[]; notes: string[]; unapproved: string[] }> {
  const home = os.homedir();
  const notes: string[] = [];
  let unapproved: string[] = [];
  const out = new Map<string, Reference>();
  const mine = await readText(path.join(home, ".neuralgtr", "references.json"));
  if (mine !== null)
    try {
      for (const r of parseReferences(mine, home, "user")) out.set(r.name, r);
    } catch (e) {
      notes.push(`~/.neuralgtr/references.json: ${(e as Error).message}`);
    }
  const theirs = await readText(path.join(p.root, ".neuralgtr", "references.json"));
  if (theirs !== null)
    try {
      const refs = parseReferences(theirs, p.approvedRoot ?? p.root, "project");
      const hash = createHash("sha256").update(theirs).digest("hex");
      if (approver && p.id && (await approver({ id: p.id, unattended: p.unattended }, hash, theirs, refs))) for (const r of refs) out.set(r.name, r);
      else {
        unapproved = refs.map((r) => r.name);
        notes.push(".neuralgtr/references.json isn't approved, so the project's references aren't used.");
      }
    } catch (e) {
      notes.push(`.neuralgtr/references.json: ${(e as Error).message}`);
    }
  return { references: [...out.values()], notes, unapproved };
}

export const git = (args: string[], cwd: string, signal?: AbortSignal) =>
  new Promise<Buffer>((resolve, reject) => {
    execFile(
      "git",
      // Only https, no hooks, never a prompt: a clone of someone else's repository runs nothing.
      ["-c", "protocol.allow=never", "-c", "protocol.https.allow=always", "-c", `core.hooksPath=${NO_HOOKS}`, "-c", "submodule.recurse=false", ...args],
      { cwd, env: { ...commandEnv(process.env, cwd), GIT_TERMINAL_PROMPT: "0" }, timeout: 180_000, maxBuffer: 2_000_000, encoding: "buffer", signal },
      (err, out, errText) => (err ? reject(new ToolError((String(errText).trim() || err.message).split("\n").slice(-2).join(" ").slice(0, 300))) : resolve(out)),
    );
  });

/** The folder to read for a reference: a repository is cloned on first use and refreshed when a day old. */
export async function referenceFolder(r: Reference, signal?: AbortSignal): Promise<{ folder: string; note?: string }> {
  if (r.kind === "folder") {
    const s = await stat(r.target).catch(() => null);
    if (!s?.isDirectory()) throw new ToolError(`The reference ${r.name} is the folder ${r.target}, which isn't there.`);
    return { folder: r.target };
  }
  const id = `${r.target.replace(/^https:\/\//, "").replace(/\.git$/, "").replace(/[^\w.-]+/g, "-").slice(0, 60)}-${createHash("sha256").update(r.target).digest("hex").slice(0, 8)}`;
  const dir = referencesDir();
  const folder = path.join(dir, id);
  const stamp = path.join(dir, `${id}.fetched`);
  const fetched = Number((await readText(stamp)) ?? 0);
  const cloned = !!(await stat(path.join(folder, ".git")).catch(() => null));
  if (cloned && Date.now() - fetched < REFRESH_MS) return { folder };
  try {
    await mkdir(dir, { recursive: true });
    if (!cloned) {
      const tmp = `${folder}.${process.pid}.tmp`;
      await rm(tmp, { recursive: true, force: true });
      await git(["clone", "--depth", "1", "--single-branch", "--no-tags", "--", r.target, tmp], dir, signal);
      await rm(folder, { recursive: true, force: true });
      await rename(tmp, folder);
    } else {
      await git(["fetch", "--depth", "1", "--no-tags", "origin", "HEAD"], folder, signal);
      await git(["reset", "--hard", "--quiet", "FETCH_HEAD"], folder, signal);
    }
    await writeFile(stamp, String(Date.now()));
    return { folder };
  } catch (e) {
    if (!cloned) throw new ToolError(`Couldn't clone ${r.target} for the reference ${r.name}: ${(e as Error).message}`);
    return { folder, note: `(Couldn't refresh ${r.name} from ${r.target}, so this is the copy from ${fetched ? new Date(fetched).toISOString().slice(0, 10) : "earlier"}.)` };
  }
}

/** Files under `folder` (relative, `/`-separated), skipping .git, dependencies and builds. */
async function walk(folder: string, sub: string, out: string[]): Promise<void> {
  if (out.length >= MAX_WALK) return;
  for (const e of await readdir(path.join(folder, sub), { withFileTypes: true }).catch(() => [])) {
    if (SKIP.has(e.name) || e.isSymbolicLink()) continue;
    const rel = sub ? `${sub}/${e.name}` : e.name;
    if (e.isDirectory()) await walk(folder, rel, out);
    else if (e.isFile()) out.push(rel);
    if (out.length >= MAX_WALK) return;
  }
}

/**
 * The `reference` tool: with only a name, the top of the reference; with `path`, a folder's entries or a file's
 * numbered lines (`offset`, `limit`); with `pattern`, matching lines (a regular expression) under `path`. Reads only.
 */
export async function referenceTool(
  refs: readonly Reference[],
  a: { name?: unknown; path?: unknown; pattern?: unknown; offset?: unknown; limit?: unknown },
  signal?: AbortSignal,
): Promise<ToolResult> {
  const r = refs.find((x) => x.name === a.name);
  if (!r) throw new ToolError(refs.length ? `No reference "${String(a.name)}". References: ${refs.map((x) => x.name).join(", ")}.` : "This project has no references.");
  const { folder, note } = await referenceFolder(r, signal);
  const rel = typeof a.path === "string" ? a.path.replace(/^[/\\]+/, "") : "";
  const abs = path.resolve(folder, rel || ".");
  if (!isInside(folder, abs) || rel.includes("\0")) throw new ToolError(`${rel} is outside the reference ${r.name}.`);
  const s = await stat(abs).catch(() => null);
  if (!s) throw new ToolError(`${rel} isn't in the reference ${r.name}.`);
  const head = (text: string) => ({ output: note ? `${note}\n${text}` : text });
  if (typeof a.pattern === "string" && a.pattern) {
    let re: RegExp;
    try {
      re = new RegExp(a.pattern, "i");
    } catch {
      throw new ToolError("pattern isn't a valid regular expression.");
    }
    const files: string[] = [];
    if (s.isDirectory()) await walk(abs, "", files);
    else files.push("");
    const hits: string[] = [];
    for (const f of files) {
      const file = path.join(abs, f);
      const st = await stat(file).catch(() => null);
      if (!st || st.size > 1_000_000) continue;
      const text = await readFile(file, "utf8").catch(() => "");
      if (text.includes("\0")) continue;
      text.split("\n").forEach((line, i) => {
        if (hits.length < MAX_HITS && re.test(line)) hits.push(`${path.posix.join(rel.replaceAll("\\", "/"), f.replaceAll("\\", "/")) || rel}:${i + 1}: ${line.slice(0, 300)}`);
      });
      if (hits.length >= MAX_HITS) break;
    }
    return head(hits.length ? `${hits.join("\n")}${hits.length >= MAX_HITS ? `\n(first ${MAX_HITS} matches)` : ""}` : "No matches.");
  }
  if (s.isDirectory()) {
    const entries = (await readdir(abs, { withFileTypes: true })).filter((e) => e.name !== ".git").sort((x, y) => x.name.localeCompare(y.name));
    const list = entries.slice(0, 500).map((e) => (e.isDirectory() ? `${e.name}/` : e.name));
    return head(`${r.name}${rel ? `/${rel}` : ""} (${r.target}):\n${list.join("\n")}${entries.length > 500 ? `\n(${entries.length - 500} more)` : ""}`);
  }
  if (s.size > 20_000_000) throw new ToolError(`${rel} is too big to read.`);
  const text = (await readFile(abs, "utf8")).slice(0, 20_000_000);
  if (text.includes("\0")) throw new ToolError(`${rel} isn't a text file.`);
  const lines = text.split("\n");
  const from = Math.max(1, Number(a.offset) || 1);
  const count = Math.min(MAX_LINES, Math.max(1, Number(a.limit) || MAX_LINES));
  let out = "";
  let i = from - 1;
  for (; i < Math.min(lines.length, from - 1 + count); i++) {
    const line = `${String(i + 1).padStart(6)}\t${lines[i]}\n`;
    if (out.length + line.length > MAX_READ) break;
    out += line;
  }
  return head(`${out}${i < lines.length ? `(lines ${from}-${i} of ${lines.length}; read on with offset ${i + 1})` : ""}`);
}

/** What the agent's prompt lists (`code:references`): no folders' or clones' paths, which stay in the main process. */
export async function referencesForPrompt(p: ReferenceProject): Promise<{ references: Pick<Reference, "name" | "kind" | "source" | "use">[]; notes: string[] }> {
  const { references, notes } = await listReferences(p);
  return { references: references.map(({ name, kind, source, use }) => ({ name, kind, source, use })), notes };
}

/** The note a message gets for each reference it names with `@name` (an e-mail address isn't a mention). */
export function mentionedReferences(text: string, refs: readonly Reference[]): Reference[] {
  const names = new Set([...text.matchAll(/(?:^|\s)@([\w-]+)/g)].map((m) => m[1].toLowerCase()));
  return refs.filter((r) => names.has(r.name.toLowerCase()));
}
