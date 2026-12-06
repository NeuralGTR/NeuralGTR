/**
 * The `SKILL.md` format (docs/product/web.md#skills, docs/product/desktop.md#skills-and-slash-commands): front matter
 * with a name and a description, then the instructions. One reader and writer for every place skills live: this
 * browser's store (skill-store.ts), the AI skill writer, and the `.neuralgtr/skills` folders the desktop app and ngtr
 * read (desktop/src/code/skills.ts, which also reads custom commands' front matter with it). Pure, no storage.
 */

/** A name in the slash-command form: lowercase letters, numbers and dashes, at most 64. */
export const skillSlug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);

/** A front-matter value: quoted ones as written (`JSON.stringify` escapes undone), others as they are. */
const unquote = (v: string) => {
  if (/^".*"$/.test(v))
    try {
      return String(JSON.parse(v));
    } catch {
      return v.slice(1, -1);
    }
  return v.replace(/^'(.*)'$/, "$1");
};

/**
 * A Markdown file's front matter (`---` lines; keys lowercased) and the text after it. Folded values (`>` or `|`, then
 * indented lines) are joined into one line. Without front matter, the whole text is the body.
 */
export function frontMatter(text: string): { meta: Record<string, string>; body: string } {
  const t = text.replace(/^﻿/, "");
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(t);
  if (!m) return { meta: {}, body: t.trim() };
  const meta: Record<string, string> = {};
  let key = "";
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (kv) {
      key = kv[1].toLowerCase();
      const v = kv[2].trim();
      meta[key] = /^[>|][-+]?$/.test(v) ? "" : unquote(v);
    } else if (key && /^\s+\S/.test(line)) meta[key] = `${meta[key]} ${line.trim()}`.trim();
  }
  return { meta, body: t.slice(m[0].length).trim() };
}

/** The text of a `SKILL.md`. */
export function skillMarkdown(name: string, description: string, body: string): string {
  return `---\nname: ${name}\ndescription: ${JSON.stringify(description.replace(/\s+/g, " ").trim())}\n---\n\n${body.trim()}\n`;
}
