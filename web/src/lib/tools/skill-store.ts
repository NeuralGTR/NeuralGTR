/**
 * Your own chat skills in a browser (docs/product/web.md#skills), kept in this browser's storage. In NeuralGTR
 * Desktop your skills are `SKILL.md` folders in ~/.neuralgtr/skills instead, shared with Code; this store is
 * only used where there is no desktop app.
 */

export interface StoredSkill {
  name: string;
  description: string;
  body: string;
}

const KEY = "neuralgtr.skills.mine";
const MAX = 100;
const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
const listeners = new Set<() => void>();

export const skillSlug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);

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
    throw new Error("Couldn't save: this browser's storage is full or turned off.");
  }
  listeners.forEach((fn) => fn());
}

/** Adds or replaces a skill (`previous`: its old name, when renamed). Returns the saved name. */
export function saveBrowserSkill(d: StoredSkill & { previous?: string }): string {
  const name = skillSlug(d.name);
  if (!NAME.test(name)) throw new Error("Give the skill a name (letters, numbers and dashes).");
  if (!d.body.trim()) throw new Error("Write the skill's instructions.");
  const list = browserSkills().filter((s) => s.name !== d.previous);
  if (d.previous !== name && list.some((s) => s.name === name)) throw new Error(`There is already a skill named ${name}.`);
  const next = list.filter((s) => s.name !== name);
  if (next.length >= MAX) throw new Error(`At most ${MAX} skills.`);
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

/** A skill as a `SKILL.md` file (front matter with name and description, then the instructions), for export. */
export function skillMarkdown(s: StoredSkill): string {
  return `---\nname: ${s.name}\ndescription: ${JSON.stringify(s.description.replace(/\s+/g, " ").trim())}\n---\n\n${s.body.trim()}\n`;
}

const unquote = (v: string) => {
  if (/^".*"$/.test(v))
    try {
      return String(JSON.parse(v));
    } catch {
      return v.slice(1, -1);
    }
  return v.replace(/^'(.*)'$/, "$1");
};

/** A skill from a `SKILL.md` file (flat or folded `name` and `description` values); the name falls back to `fallback`. */
export function parseSkillMarkdown(text: string, fallback: string): StoredSkill {
  const m = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  const meta: Record<string, string> = {};
  if (m) {
    let key = "";
    for (const line of m[1].split(/\r?\n/)) {
      const kv = /^([\w-]+):\s*(.*)$/.exec(line);
      if (kv) {
        key = kv[1];
        meta[key] = /^[>|][-+]?$/.test(kv[2]) ? "" : unquote(kv[2]);
      } else if (key && /^\s+\S/.test(line)) meta[key] = `${meta[key]} ${line.trim()}`.trim();
    }
  }
  const body = (m ? m[2] : text).trim();
  return { name: skillSlug(meta.name || fallback), description: meta.description ?? "", body };
}
