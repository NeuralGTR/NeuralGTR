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

import { readFile, readdir, realpath, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { ToolError, clip, isInside, resolveInside } from "./rules.js";
import { readText, type Project, type ToolResult } from "./tools.js";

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

/** A custom command's prompt (its body, front matter removed). */
export async function commandText(p: Project, name: string, home?: string): Promise<string> {
  const c = (await findCommands(p.root, home)).find((x) => x.info.name === name);
  if (!c) throw new ToolError(`No command /${name}.`);
  return clip(frontMatter(await readFile(c.where, "utf8")).body, MAX_TEXT);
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
  let abs: string;
  try {
    abs = resolveInside(p.root, rel);
  } catch {
    return [];
  }
  const isDir = (await stat(abs).catch(() => null))?.isDirectory();
  const out: { path: string; text: string }[] = [];
  for (let dir = isDir ? abs : path.dirname(abs); dir !== p.root && isInside(p.root, dir); dir = path.dirname(dir)) {
    const file = path.join(dir, "AGENTS.md");
    if (!(await really(p.root, file))) continue;
    const text = await readText(file).catch(() => "");
    if (text.trim()) out.unshift({ path: path.relative(p.root, file), text: clip(text, 20_000) });
  }
  return out;
}
