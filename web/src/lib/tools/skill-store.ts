/**
 * Your own chat skills in a browser (docs/product/web.md#skills), kept in this browser's storage. In NeuralGTR
 * Desktop your skills are `SKILL.md` folders in ~/.neuralgtr/skills instead, shared with Code; this store is
 * only used where there is no desktop app. The file format is skill-file.ts.
 */

import { frontMatter, skillMarkdown as skillFile, skillSlug } from "./skill-file";
import { translator } from "@/lib/i18n/core";

export { skillSlug };

export interface StoredSkill {
  name: string;
  description: string;
  body: string;
}

const KEY = "neuralgtr.skills.mine";
const MAX = 100;
const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
const listeners = new Set<() => void>();

export function browserSkills(): StoredSkill[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]") as unknown;
    if (!Array.isArray(v)) return [];
    return v.filter((s): s is StoredSkill => !!s && typeof s.name === "string" && NAME.test(s.name) && typeof s.body === "string").map((s) => ({ name: s.name, description: String(s.description ?? ""), body: s.body }));
  } catch {
    return [];
  }
}

function write(list: StoredSkill[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    throw new Error(translator("settings")("skills.notSaved"));
  }
  listeners.forEach((fn) => fn());
}

/** Adds or replaces a skill (`previous`: its old name, when renamed). Returns the saved name. */
export function saveBrowserSkill(d: StoredSkill & { previous?: string }): string {
  const name = skillSlug(d.name);
  if (!NAME.test(name)) throw new Error(translator("settings")("skills.nameNeeded"));
  if (!d.body.trim()) throw new Error(translator("settings")("skills.textNeeded"));
  const list = browserSkills().filter((s) => s.name !== d.previous);
  if (d.previous !== name && list.some((s) => s.name === name)) throw new Error(translator("settings")("skills.nameTaken", { name }));
  const next = list.filter((s) => s.name !== name);
  if (next.length >= MAX) throw new Error(translator("settings")("skills.tooMany", { max: MAX }));
  write([...next, { name, description: d.description.replace(/\s+/g, " ").trim().slice(0, 400), body: d.body.trim() }].sort((a, b) => a.name.localeCompare(b.name)));
  return name;
}

export function deleteBrowserSkill(name: string): void {
  write(browserSkills().filter((s) => s.name !== name));
}

export function onBrowserSkills(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** A skill as a `SKILL.md` file, for export. */
export const skillMarkdown = (s: StoredSkill): string => skillFile(s.name, s.description, s.body);

/** A `SKILL.md` (or plain instructions) as a skill; the name falls back to `fallback` when the file has none. */
export function parseSkillMarkdown(text: string, fallback: string): StoredSkill {
  const { meta, body } = frontMatter(text);
  return { name: skillSlug(meta.name || fallback), description: meta.description ?? "", body };
}
