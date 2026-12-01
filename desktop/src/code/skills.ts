/**
 * Skills, custom slash commands and AGENTS.md files below the project root, for NeuralGTR Code
 * (docs/product/desktop.md#skills-and-slash-commands).
 *
 * - A skill is a folder with a `SKILL.md` (front matter `name` and `description`, then the instructions) and
 *   any files it needs. The agent sees each skill's name and description and loads one with the `skill` tool.
 * - A custom command is a Markdown file whose body is the prompt (`$ARGUMENTS` is what the user typed after it).
 * - Both are read from the project (`.agents/`, `.neuralgtr/`) and from the user's home (`~/.neuralgtr/`,
 *   `~/.agents/`); the project's win on a name clash. Only these folders are read, never anything they link out of.
 * - `nestedInstructions` finds the AGENTS.md files between the project root and a file the agent touched, so
 *   a subfolder's own instructions reach the model when it works there.
 */

import { mkdir, readFile, readdir, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { ToolError, clip, isInside, resolveInside } from "./rules.js";
import { locate, readText, runCommand, type Project, type ToolResult } from "./tools.js";
import { writeZip, type ZipEntry } from "./zip.js";

export type Source = "project" | "user";

export interface SkillInfo {
  name: string;
  description: string;
  source: Source;
}

export interface CommandInfo {
  name: string;
  description: string;
  source: Source;
}

interface Found<T> {
  info: T;
  /** The skill's folder, or the command's file. */
  where: string;
}

const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MAX_SKILLS = 100;
const MAX_TEXT = 60_000;

/** The `---` front matter of a Markdown file as flat `key: value` pairs, and the body after it. */
export function frontMatter(text: string): { meta: Record<string, string>; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text.replace(/^\uFEFF/, ""));
  if (!m) return { meta: {}, body: text.trim() };
  const meta: Record<string, string> = {};
  let key = "";
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (kv) {
      key = kv[1].toLowerCase();
      meta[key] = kv[2].trim().replace(/^(["'])(.*)\1$/, "$2");
    } else if (key && /^\s+\S/.test(line)) {
      // A folded value continues on indented lines.
      meta[key] = `${meta[key]} ${line.trim()}`.trim().replace(/^[>|]-?\s*/, "");
    }
  }
  return { meta, body: text.slice(m[0].length).trim() };
}

/** Normalizes a name to the slash-command form (lowercase, dashes). */
export const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);

/** Where skills and commands are read from, project folders first. */
export function searchDirs(root: string, home = os.homedir()) {
  return {
    skills: [
      { dir: path.join(root, ".agents", "skills"), source: "project" as const },
      { dir: path.join(root, ".neuralgtr", "skills"), source: "project" as const },
      { dir: path.join(home, ".neuralgtr", "skills"), source: "user" as const },
      { dir: path.join(home, ".agents", "skills"), source: "user" as const },
    ],
    commands: [
      { dir: path.join(root, ".agents", "commands"), source: "project" as const },
      { dir: path.join(root, ".neuralgtr", "commands"), source: "project" as const },
      { dir: path.join(home, ".neuralgtr", "commands"), source: "user" as const },
    ],
    agents: [
      { dir: path.join(root, ".neuralgtr", "agents"), source: "project" as const },
      { dir: path.join(home, ".neuralgtr", "agents"), source: "user" as const },
    ],
  };
}

/** `abs` really is inside `dir` (after following symlinks). */
async function really(dir: string, abs: string): Promise<boolean> {
  const [d, a] = await Promise.all([realpath(dir).catch(() => null), realpath(abs).catch(() => null)]);
  return !!d && !!a && isInside(d, a);
}

async function findSkills(root: string, home?: string): Promise<Found<SkillInfo>[]> {
  const out = new Map<string, Found<SkillInfo>>();
  for (const { dir, source } of searchDirs(root, home).skills) {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (out.size >= MAX_SKILLS) break;
      const folder = path.join(dir, e.name);
      const file = path.join(folder, "SKILL.md");
      if (!(await stat(folder).catch(() => null))?.isDirectory() || !(await really(dir, file))) continue;
      const { meta, body } = frontMatter(await readFile(file, "utf8").catch(() => ""));
      const name = slug(meta.name || e.name);
      if (!NAME.test(name) || out.has(name)) continue;
      const description = (meta.description || body.split(/\r?\n/).find((l) => l.trim() && !l.startsWith("#")) || "").slice(0, 400);
      out.set(name, { info: { name, description, source }, where: folder });
    }
  }
  return [...out.values()];
}

async function findCommands(root: string, home?: string): Promise<Found<CommandInfo>[]> {
  const out = new Map<string, Found<CommandInfo>>();
  for (const { dir, source } of searchDirs(root, home).commands) {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (out.size >= MAX_SKILLS || !e.name.endsWith(".md")) continue;
      const file = path.join(dir, e.name);
      if (!(await really(dir, file))) continue;
      const name = slug(e.name.slice(0, -3));
      if (!NAME.test(name) || out.has(name)) continue;
      const { meta, body } = frontMatter(await readFile(file, "utf8").catch(() => ""));
      const description = (meta.description || body.split(/\r?\n/).find((l) => l.trim()) || "").slice(0, 200);
      out.set(name, { info: { name, description, source }, where: file });
    }
  }
  return [...out.values()];
}

/** The skills and custom commands this project can use. */
export async function listCustom(p: Project, home?: string): Promise<{ skills: SkillInfo[]; commands: CommandInfo[] }> {
  const [skills, commands] = await Promise.all([findSkills(p.root, home), findCommands(p.root, home)]);
  return { skills: skills.map((s) => s.info), commands: commands.map((c) => c.info) };
}

/**
 * Custom agents' files (docs/product/desktop.md#custom-agents): every `<name>.md` in the project's `.neuralgtr/agents/`
 * and in `~/.neuralgtr/agents/`, as text. The page reads them (web/src/lib/agent/agents.ts), so one broken file is
 * reported there instead of hiding the rest.
 */
export async function listAgents(p: Project, home?: string): Promise<{ name: string; source: Source; text: string }[]> {
  const out: { name: string; source: Source; text: string }[] = [];
  for (const { dir, source } of searchDirs(p.root, home).agents) {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (out.length >= MAX_SKILLS || !e.name.endsWith(".md")) continue;
      const file = path.join(dir, e.name);
      const name = e.name.slice(0, -3).toLowerCase();
      if (!NAME.test(name) || !(await really(dir, file))) continue;
      out.push({ name, source, text: clip(await readFile(file, "utf8").catch(() => ""), MAX_TEXT) });
    }
  }
  return out;
}

/** A custom command's prompt (its body, front matter removed). */
export async function commandText(p: Project, name: string, home?: string): Promise<string> {
  const c = (await findCommands(p.root, home)).find((x) => x.info.name === name);
  if (!c) throw new ToolError(`No command /${name}.`);
  return clip(frontMatter(await readFile(c.where, "utf8")).body, MAX_TEXT);
}

/** What the user typed after a command, as words: quotes ("…" or '…') group words and are taken off. */
export function splitArgs(args: string): string[] {
  return [...args.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
}

/**
 * A value as one shell word for a command's `` !`…` `` block: POSIX single quotes; on Windows (cmd.exe) double quotes,
 * refusing the characters cmd still reads inside them. Never unquoted, so an argument can't add a command. Trailing
 * backslashes are doubled on Windows: programs split their command line the MSVCRT way, where `\"` is a literal quote,
 * so `C:\dir\` would otherwise run into the next argument.
 */
export function shellQuote(v: string, platform: NodeJS.Platform = process.platform): string {
  if (platform !== "win32") return `'${v.replace(/'/g, "'\\''")}'`;
  if (/["%!\r\n]/.test(v)) throw new ToolError("On Windows an argument with \" % ! or a line break can't go into a command's !`…` block.");
  return `"${v.replace(/\\+$/, (m) => m + m)}"`;
}

const BLOCK = /!`([^`\n]+)`/g;
const PLACEHOLDER = /\$(ARGUMENTS|[1-9]\d*)/g;
export const MAX_COMMAND_BLOCKS = 10;

/**
 * A command's body with what the user typed (docs/product/desktop.md#custom-commands): `$ARGUMENTS` is all of it, `$1`,
 * `$2`… its words, and the highest one used takes the rest. With no placeholder the arguments go after the body. Inside
 * `` !`…` `` blocks each value is one quoted shell word. The blocks' commands come back in order, with a `\0N\0` mark
 * where each one's output goes.
 */
export function fillCommand(body: string, args: string, platform: NodeJS.Platform = process.platform): { text: string; blocks: string[] } {
  const words = splitArgs(args);
  const top = Math.max(0, ...[...body.matchAll(PLACEHOLDER)].map((m) => (m[1] === "ARGUMENTS" ? 0 : Number(m[1]))));
  const value = (k: string) => (k === "ARGUMENTS" ? args.trim() : Number(k) === top ? words.slice(top - 1).join(" ") : (words[Number(k) - 1] ?? ""));
  const sub = (s: string, quote: boolean) => s.replace(PLACEHOLDER, (_, k: string) => (quote ? shellQuote(value(k), platform) : value(k)));
  const blocks: string[] = [];
  let text = "";
  let last = 0;
  for (const m of body.matchAll(BLOCK)) {
    text += `${sub(body.slice(last, m.index), false)}\0${blocks.length}\0`;
    blocks.push(sub(m[1], true));
    last = m.index + m[0].length;
  }
  text += sub(body.slice(last), false);
  if (body.search(PLACEHOLDER) < 0 && args.trim()) text = `${text.trimEnd()}\n\n${args.trim()}`;
  return { text: text.trim(), blocks };
}

/** A command block's output: run like the agent's commands (runCommand: the sandbox when it is on), stopped after 60 s. */
export async function commandBlock(p: Project, command: string): Promise<string> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 60_000);
  try {
    const r = await runCommand(p, { command, timeout_ms: 120_000 }, ctl.signal);
    const out = r.output.replace(/\n\[exit code 0\]$/, "");
    return ctl.signal.aborted ? `${out}\n[stopped after 60 s]` : out;
  } finally {
    clearTimeout(timer);
  }
}

/** What a custom command sends: its prompt, and the front matter that says how (an agent, a model, a background helper). */
export interface CommandRun {
  prompt: string;
  agent?: string;
  model?: string;
  subagent?: boolean;
}

/**
 * A custom command run with the user's arguments: placeholders filled, then its `` !`…` `` blocks run (one at a time, at
 * most MAX_COMMAND_BLOCKS) and their output put in their place. A project's command with blocks runs only once
 * `approve` says yes to its text (a repository must not run commands on its own); yours run as they are.
 */
export async function runCommandFile(
  p: Project,
  name: string,
  args: string,
  o: { run: (command: string) => Promise<string>; approve: (text: string) => Promise<boolean>; home?: string; platform?: NodeJS.Platform },
): Promise<CommandRun> {
  const c = (await findCommands(p.root, o.home)).find((x) => x.info.name === name);
  if (!c) throw new ToolError(`No command /${name}.`);
  const text = await readFile(c.where, "utf8");
  const { meta, body } = frontMatter(text);
  const filled = fillCommand(clip(body, MAX_TEXT), args, o.platform);
  if (filled.blocks.length > MAX_COMMAND_BLOCKS) throw new ToolError(`/${name} has ${filled.blocks.length} !\`…\` blocks; at most ${MAX_COMMAND_BLOCKS} run.`);
  if (filled.blocks.length && c.info.source === "project" && !(await o.approve(text)))
    throw new ToolError(`Not run: /${name} is the project's command and runs commands (its !\`…\` blocks), which weren't allowed.`);
  const outputs: string[] = [];
  for (const command of filled.blocks) outputs.push(clip(await o.run(command), 20_000));
  const out: CommandRun = { prompt: filled.text.replace(/\0(\d+)\0/g, (_, i: string) => outputs[Number(i)] ?? "") };
  const agent = (meta.agent ?? "").toLowerCase();
  if (agent && NAME.test(agent)) out.agent = agent;
  if (meta.model) out.model = meta.model.slice(0, 200);
  if (/^(true|yes|on)$/i.test(meta.subagent ?? "")) out.subagent = true;
  return out;
}

/** The files in a skill's folder (for the model to know what it can open), at most 50. */
async function skillFiles(folder: string, sub = "", out: string[] = []): Promise<string[]> {
  const entries = await readdir(path.join(folder, sub), { withFileTypes: true }).catch(() => []);
  for (const e of entries) {
    if (out.length >= 50 || e.name.startsWith(".")) continue;
    const rel = path.join(sub, e.name);
    if (e.isDirectory()) await skillFiles(folder, rel, out);
    else if (rel !== "SKILL.md") out.push(rel);
  }
  return out;
}

/**
 * The `skill` tool: a skill's instructions, or with `file` one of its other files (a template, a reference,
 * a script to read). Files only from inside the skill's folder.
 */
export async function skillTool(p: Project, a: { name?: string; file?: string }, home?: string): Promise<ToolResult> {
  const name = slug(String(a.name ?? ""));
  const skills = await findSkills(p.root, home);
  const s = skills.find((x) => x.info.name === name);
  if (!s) throw new ToolError(`No skill "${a.name}". Skills: ${skills.map((x) => x.info.name).join(", ") || "none"}.`);
  if (a.file) {
    const abs = resolveInside(s.where, String(a.file));
    if (!(await really(s.where, abs))) throw new ToolError(`${a.file} isn't a file of the skill ${name}.`);
    return { output: clip(await readText(abs), MAX_TEXT) };
  }
  const { body } = frontMatter(await readFile(path.join(s.where, "SKILL.md"), "utf8"));
  const files = await skillFiles(s.where);
  const list = files.length ? `\n\nFiles in this skill (open one with skill {"name":"${name}","file":"<path>"}):\n${files.map((f) => `- ${f}`).join("\n")}` : "";
  return { output: clip(`Skill "${name}". Follow these instructions:\n\n${body}${list}`, MAX_TEXT) };
}

/**
 * The AGENTS.md files in the folders from the project root (not included: it is in the system prompt) down
 * to `rel`'s folder, outermost first.
 */
export async function nestedInstructions(p: Project, rel: string): Promise<{ path: string; text: string }[]> {
  let at: { root: string; abs: string };
  try {
    at = locate(p, rel);
  } catch {
    return [];
  }
  const { root, abs } = at;
  const isDir = (await stat(abs).catch(() => null))?.isDirectory();
  const out: { path: string; text: string }[] = [];
  // Up to the folder of the project it is in (each folder's own root AGENTS.md is in the prompt already).
  for (let dir = isDir ? abs : path.dirname(abs); dir !== root && isInside(root, dir); dir = path.dirname(dir)) {
    const file = path.join(dir, "AGENTS.md");
    if (!(await really(root, file))) continue;
    const text = await readText(file).catch(() => "");
    if (text.trim()) out.unshift({ path: root === p.root ? path.relative(root, file) : file, text: clip(text, 20_000) });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Managing skills from the app: read one to edit, save, delete, import and export.

export type Scope = "project" | "user";

const MAX_SKILL_BYTES = 5_000_000;

/** Where new skills of each scope are saved. */
export const saveDir = (root: string, scope: Scope, home = os.homedir()) =>
  scope === "project" ? path.join(root, ".neuralgtr", "skills") : path.join(home, ".neuralgtr", "skills");

/** A skill's SKILL.md split up, for the editor. */
export async function getSkill(p: Project, name: string, home?: string): Promise<SkillInfo & { body: string; files: string[] }> {
  const s = (await findSkills(p.root, home)).find((x) => x.info.name === slug(name));
  if (!s) throw new ToolError(`No skill "${name}".`);
  const { body } = frontMatter(await readFile(path.join(s.where, "SKILL.md"), "utf8"));
  return { ...s.info, body, files: await skillFiles(s.where) };
}

/** The text of a SKILL.md. */
export function skillMarkdown(name: string, description: string, body: string): string {
  const desc = description.replace(/\s+/g, " ").trim();
  return `---\nname: ${name}\ndescription: ${JSON.stringify(desc)}\n---\n\n${body.trim()}\n`;
}

/**
 * Saves a skill: an existing one of that name and scope is changed in place (wherever it lives), a new one
 * goes in `.neuralgtr/skills/<name>/` (project) or `~/.neuralgtr/skills/<name>/` (yours). `previous`
 * renames: the old folder is kept only when it's elsewhere.
 */
export async function saveSkill(
  p: Project,
  a: { scope: Scope; name: string; description: string; body: string; previous?: string },
  home?: string,
): Promise<SkillInfo> {
  const name = slug(String(a.name ?? ""));
  if (!NAME.test(name)) throw new ToolError("Give the skill a name: letters, numbers and dashes.");
  if (!String(a.body ?? "").trim()) throw new ToolError("Write the skill's instructions.");
  if (String(a.body).length > 200_000) throw new ToolError("The instructions are too long (200,000 characters at most).");
  const scope: Scope = a.scope === "user" ? "user" : "project";
  const all = await findSkills(p.root, home);
  const mine = (n: string) => all.find((x) => x.info.name === n && x.info.source === scope);
  const existing = mine(name) ?? (a.previous ? mine(slug(a.previous)) : undefined);
  if (!existing && all.some((x) => x.info.name === name && x.info.source === scope)) throw new ToolError(`A skill named ${name} already exists.`);
  let folder = existing?.where ?? path.join(saveDir(p.root, scope, home), name);
  // A rename moves a folder named after the old name.
  if (existing && existing.info.name !== name && path.basename(existing.where) === existing.info.name) {
    const next = path.join(path.dirname(existing.where), name);
    if (await stat(next).catch(() => null)) throw new ToolError(`A folder named ${name} already exists.`);
    await rename(existing.where, next);
    folder = next;
  }
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, "SKILL.md"), skillMarkdown(name, String(a.description ?? ""), String(a.body)));
  return { name, description: String(a.description ?? "").trim(), source: scope };
}

/** Deletes a skill's folder (only a folder directly inside one of the skill folders). */
export async function deleteSkill(p: Project, name: string, scope: Scope, home?: string): Promise<void> {
  const s = (await findSkills(p.root, home)).find((x) => x.info.name === slug(name) && x.info.source === scope);
  if (!s) throw new ToolError(`No skill "${name}".`);
  const dirs = searchDirs(p.root, home).skills.map((d) => d.dir);
  if (!dirs.includes(path.dirname(s.where))) throw new ToolError("This skill can't be deleted from here.");
  await rm(s.where, { recursive: true, force: true });
}

/** A skill folder's files for export (dot files and links skipped). */
async function collect(folder: string, sub = "", out: ZipEntry[] = [], size = { n: 0 }): Promise<ZipEntry[]> {
  for (const e of await readdir(path.join(folder, sub), { withFileTypes: true })) {
    if (e.name.startsWith(".") || e.isSymbolicLink()) continue;
    const rel = path.posix.join(sub, e.name);
    if (e.isDirectory()) await collect(folder, rel, out, size);
    else if (e.isFile()) {
      const data = await readFile(path.join(folder, rel));
      size.n += data.length;
      if (size.n > MAX_SKILL_BYTES || out.length >= 200) throw new ToolError("The skill is too big to export (5 MB, 200 files at most).");
      out.push({ name: rel, data });
    }
  }
  return out;
}

/** A skill as a zip: its folder's files under a folder named after it. */
export async function exportSkill(p: Project, name: string, home?: string): Promise<Buffer> {
  const s = (await findSkills(p.root, home)).find((x) => x.info.name === slug(name));
  if (!s) throw new ToolError(`No skill "${name}".`);
  return writeZip((await collect(s.where)).map((e) => ({ name: `${s.info.name}/${e.name}`, data: e.data })));
}

/** Checks files from a zip or folder and finds the skill in them: the folder holding SKILL.md. */
export function skillFromFiles(files: ZipEntry[]): { name: string; files: ZipEntry[] } {
  const named = files.map((f) => ({ ...f, name: f.name.replaceAll("\\", "/") }));
  for (const f of named)
    if (path.posix.isAbsolute(f.name) || f.name.split("/").includes("..") || f.name.includes("\0")) throw new ToolError(`Unsafe path in the skill: ${f.name}`);
  const clean = named.filter((f) => !f.name.split("/").some((part) => part.startsWith(".") || part === "__MACOSX"));
  const skillMd = clean.filter((f) => f.name === "SKILL.md" || f.name.endsWith("/SKILL.md")).sort((x, y) => x.name.length - y.name.length)[0];
  if (!skillMd) throw new ToolError("No SKILL.md found: a skill is a folder with a SKILL.md in it.");
  const base = skillMd.name.slice(0, -"SKILL.md".length);
  const { meta } = frontMatter(skillMd.data.toString("utf8"));
  const name = slug(meta.name || base.split("/").filter(Boolean).at(-1) || "");
  if (!NAME.test(name)) throw new ToolError("The skill has no usable name (front matter name:, letters, numbers and dashes).");
  const inside = clean.filter((f) => f.name.startsWith(base)).map((f) => ({ name: f.name.slice(base.length), data: f.data }));
  if (inside.reduce((n, f) => n + f.data.length, 0) > MAX_SKILL_BYTES || inside.length > 200) throw new ToolError("The skill is too big (5 MB, 200 files at most).");
  return { name, files: inside };
}

/** Reads a skill folder chosen in the folder dialog. */
export async function folderFiles(folder: string): Promise<ZipEntry[]> {
  return collect(folder);
}

/** Installs an imported skill into the scope's skill folder; refuses to overwrite one that exists. */
export async function installSkill(p: Project, scope: Scope, files: ZipEntry[], home?: string): Promise<SkillInfo> {
  const { name, files: inside } = skillFromFiles(files);
  const dir = saveDir(p.root, scope === "user" ? "user" : "project", home);
  const folder = path.join(dir, name);
  if (await stat(folder).catch(() => null)) throw new ToolError(`A skill named ${name} is already installed. Delete it first or rename the one you're importing.`);
  for (const f of inside) {
    const abs = resolveInside(folder, f.name);
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, f.data);
  }
  const { meta } = frontMatter(await readFile(path.join(folder, "SKILL.md"), "utf8"));
  return { name, description: meta.description ?? "", source: scope === "user" ? "user" : "project" };
}
