/**
 * `@` mentions in a NeuralGTR Code message (docs/product/code.md#mentions), shared by the desktop app's composer and
 * `ngtr`: `@path` for a file or folder in the project, with an optional line range (`@src/a.ts#20-45`,
 * `@src/a.ts#L37-42`, `@src/a.ts#L12`), and `@name` for a reference (docs/product/code.md#references). Pure: what
 * a mention attaches is read where the files are (the agent host, desktop/cli/attach.ts).
 */

/** One `@path` in a message: where it is, the path as typed, and the lines asked for (1-based, inclusive). */
export interface Mention {
  start: number;
  end: number;
  path: string;
  from?: number;
  to?: number;
}

// `@` at the start or after a space or "("; a path of non-space characters (`\ ` for a space); then `#20-45`, `#L20-L45` or `#L20`.
const MENTION = /(^|[\s(])@((?:\\ |[^\s#"'`()])+)(?:#L?(\d+)(?:-L?(\d+))?)?/g;

/** The `@path` mentions in a message, in order. An e-mail address (`a@b.c`) isn't one: it has no space before the @. */
export function findMentions(text: string): Mention[] {
  const out: Mention[] = [];
  for (const m of text.matchAll(MENTION)) {
    const start = m.index + m[1].length;
    const from = m[3] ? Number(m[3]) : undefined;
    const to = m[4] ? Number(m[4]) : from;
    // A sentence's punctuation after the path (`see @a.ts, then`) isn't part of it.
    const typed = from ? m[2] : m[2].replace(/[.,;:!?]+$/, "");
    const end = from ? m.index + m[0].length : start + 1 + typed.length;
    out.push({ start, end, path: typed.replace(/\\ /g, " "), ...(from ? { from, to: Math.max(from, to ?? from) } : {}) });
  }
  return out;
}

/** The name an attachment shows: the path, and its lines when only some were sent. */
export const mentionName = (rel: string, from?: number, to?: number) => (from ? `${rel}#${from === to ? `L${from}` : `${from}-${to}`}` : rel);

/** The `@word` the cursor is in, if any: where it starts and what is typed after the @. */
export function mentionAt(text: string, cursor: number): { start: number; query: string } | null {
  const before = text.slice(0, cursor);
  const m = /(^|[\s(])@((?:\\ |[^\s#])*)$/.exec(before);
  return m ? { start: m.index + m[1].length, query: m[2].replace(/\\ /g, " ") } : null;
}

const escapeRe = (c: string) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Files matching what is typed after @, best first: the file name starting with it, then the name containing it, then
 * the path containing it, then its letters in order (fuzzy). Shorter paths first within each group.
 */
export function matchFiles(files: readonly string[], query: string, max = 50): string[] {
  const q = query.toLowerCase();
  if (!q) return [...files].sort((a, b) => a.length - b.length).slice(0, max);
  const scored: [number, string][] = [];
  const fuzzy = new RegExp(q.split("").map(escapeRe).join(".*"));
  for (const f of files) {
    const lower = f.toLowerCase();
    // A folder (`src/lib/`) is named by its last part.
    const name = lower.endsWith("/") ? lower.slice(0, -1) : lower;
    const base = name.slice(name.lastIndexOf("/") + 1);
    const score = base.startsWith(q) ? 0 : base.includes(q) ? 1 : lower.includes(q) ? 2 : fuzzy.test(lower) ? 3 : -1;
    if (score >= 0) scored.push([score, f]);
  }
  return scored
    .sort((a, b) => a[0] - b[0] || a[1].length - b[1].length)
    .slice(0, max)
    .map(([, f]) => f);
}

/** The folders that hold `files` (`src/`, `src/lib/`), each once, for mentioning a whole folder. */
export function foldersOf(files: readonly string[]): string[] {
  const out = new Set<string>();
  for (const f of files) for (let i = f.indexOf("/"); i > 0; i = f.indexOf("/", i + 1)) out.add(f.slice(0, i + 1));
  return [...out];
}

/** One row of the composer's `@` menu: a reference by name, a folder or a file. */
export type MentionOption = { kind: "reference"; name: string; source: string } | { kind: "folder" | "file"; path: string };

/** What the `@` menu shows for `query`: references whose name starts with it first, then files and folders as `matchFiles` ranks them. */
export function mentionOptions(query: string, files: readonly string[], references: readonly { name: string; source: string }[], max = 50): MentionOption[] {
  const q = query.toLowerCase();
  const refs = references.filter((r) => r.name.toLowerCase().startsWith(q)).map((r): MentionOption => ({ kind: "reference", name: r.name, source: r.source }));
  const paths = matchFiles([...files, ...foldersOf(files)], query, max - refs.length);
  return [...refs, ...paths.map((p): MentionOption => (p.endsWith("/") ? { kind: "folder", path: p } : { kind: "file", path: p }))];
}

/**
 * The completed `@word`: the path (spaces escaped) or reference name and a space after it, the cursor after that. A
 * folder (`src/`) gets no space, so the menu goes on into it.
 */
export function completeMention(text: string, cursor: number, start: number, file: string): { text: string; cursor: number } {
  const put = `@${file.replace(/ /g, "\\ ")}${file.endsWith("/") ? "" : " "}`;
  const rest = text.slice(cursor).replace(/^(?:\\ |\S)*/, "");
  return { text: text.slice(0, start) + put + (put.endsWith(" ") ? rest.replace(/^ /, "") : rest), cursor: start + put.length };
}

/** Runs a read-only project tool (read_file, list_dir) for a mention; it throws with the tool's message when it fails. */
export type MentionRead = (tool: "read_file" | "list_dir", args: Record<string, unknown>) => Promise<{ output: string }>;

/**
 * What a message's `@path` mentions attach (the desktop app; ngtr reads files itself, desktop/cli/attach.ts): a file's
 * numbered lines (only the range asked for), or a folder's entries, read when the message is sent. An `@word` that
 * names a reference, or no file (`@here`), is left alone; a file that can't be read (binary, too big) is an error the
 * user sees, and the message still goes. Each path is attached once.
 */
export async function mentionedFiles(text: string, references: readonly string[], read: MentionRead): Promise<{ attachments: { name: string; text: string }[]; errors: string[] }> {
  const refs = new Set(references.map((r) => r.toLowerCase()));
  const attachments: { name: string; text: string }[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const m of findMentions(text)) {
    if (refs.has(m.path.toLowerCase())) continue;
    const name = mentionName(m.path, m.from, m.to);
    if (seen.has(name)) continue;
    seen.add(name);
    const range = m.from ? { offset: m.from, limit: (m.to ?? m.from) - m.from + 1 } : {};
    try {
      const r = await read("read_file", { path: m.path, ...range });
      attachments.push({ name, text: r.output });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (/no such file/i.test(msg)) continue;
      if (/is a folder/i.test(msg)) {
        try {
          attachments.push({ name: m.path.endsWith("/") ? m.path : `${m.path}/`, text: (await read("list_dir", { path: m.path })).output });
        } catch (e2) {
          errors.push(`@${m.path}: ${e2 instanceof Error ? e2.message : String(e2)}`);
        }
        continue;
      }
      errors.push(`@${name}: ${msg}`);
    }
  }
  return { attachments, errors };
}
