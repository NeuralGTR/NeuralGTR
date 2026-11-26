/**
 * The patch format of the `apply_patch` tool (docs/product/desktop.md#apply-patch): several files added, changed,
 * moved or deleted in one call, for models trained on that format. Pure text in, plan out: reading and writing the
 * files (and every path rule) is tools.ts `applyPatch`. Forgiving where the meaning is still clear: a code fence or a
 * heredoc around the patch, a missing Begin/End line, blank context lines without their leading space, whitespace
 * that differs at line ends or in indentation (the new lines then take the file's), line numbers copied from
 * read_file, and unified diffs (`--- a/x` / `+++ b/x`) as git and many models
 * write them. Each hunk is found by its context lines, never by line numbers, and only where it matches.
 */

import { ToolError } from "./rules.js";

export interface Hunk {
  /** The `@@ ...` text after the markers (a function or class line to look for first), or "". */
  anchor: string;
  /** The lines the file has now (context and removed) and the lines it gets (context and added). */
  old: string[];
  new: string[];
  /** `*** End of File`: the hunk is at the end of the file. */
  eof: boolean;
}

export type PatchOp =
  | { type: "add"; path: string; content: string }
  | { type: "delete"; path: string }
  | { type: "update"; path: string; moveTo?: string; hunks: Hunk[] };

const HEADER = /^\*\*\* (Add|Delete|Update) File: (.+)$/;

/** The patch text without what models wrap around it: a code fence, `apply_patch <<'EOF'` … `EOF`. */
function unwrap(text: string): string[] {
  let t = text.replace(/\r\n/g, "\n").trim();
  const fence = /^```[^\n]*\n([\s\S]*?)\n```$/.exec(t);
  if (fence) t = fence[1].trim();
  const heredoc = /^(?:apply_patch|applypatch)\s*<<\s*['"]?(\w+)['"]?\n([\s\S]*?)\n\1$/.exec(t);
  if (heredoc) t = heredoc[2].trim();
  return t.split("\n");
}

/** Parses a patch into file operations. Throws a ToolError that says what to fix. */
export function parsePatch(text: string): PatchOp[] {
  const lines = unwrap(text);
  if (lines.some((l) => HEADER.test(l))) return parseBlocks(lines);
  if (lines.some((l) => l.startsWith("+++ ")) && lines.some((l) => l.startsWith("--- "))) return parseUnified(lines);
  throw new ToolError("No file in the patch. Start it with *** Begin Patch, then *** Update File: <path> (or Add File / Delete File), and end it with *** End Patch.");
}

function parseBlocks(lines: string[]): PatchOp[] {
  const ops: PatchOp[] = [];
  let i = 0;
  const at = () => `line ${i + 1}`;
  while (i < lines.length) {
    const line = lines[i];
    if (line === "*** Begin Patch" || line === "*** End Patch" || !line.trim()) {
      i++;
      continue;
    }
    const h = HEADER.exec(line);
    if (!h) throw new ToolError(`Patch ${at()}: expected *** Add File, *** Update File or *** Delete File, got "${line.slice(0, 80)}".`);
    const path = h[2].trim();
    i++;
    if (h[1] === "Delete") {
      ops.push({ type: "delete", path });
      continue;
    }
    if (h[1] === "Add") {
      const body: string[] = [];
      while (i < lines.length && !lines[i].startsWith("*** ")) {
        if (!lines[i].startsWith("+") && lines[i] !== "") throw new ToolError(`Patch ${at()}: every line of an added file starts with +.`);
        body.push(lines[i].slice(1));
        i++;
      }
      while (body.length && body.at(-1) === "" && lines[i - 1] === "") body.pop();
      ops.push({ type: "add", path, content: body.length ? `${body.join("\n")}\n` : "" });
      continue;
    }
    let moveTo: string | undefined;
    if (lines[i]?.startsWith("*** Move to: ")) {
      moveTo = lines[i].slice("*** Move to: ".length).trim();
      i++;
    }
    const hunks: Hunk[] = [];
    let cur: Hunk | null = null;
    while (i < lines.length && !HEADER.test(lines[i]) && lines[i] !== "*** End Patch") {
      const l = lines[i];
      if (l.startsWith("@@")) {
        cur = { anchor: l.replace(/^@@+/, "").replace(/@@+$/, "").trim(), old: [], new: [], eof: false };
        hunks.push(cur);
      } else if (l === "*** End of File") {
        if (cur) cur.eof = true;
      } else {
        if (!cur) {
          cur = { anchor: "", old: [], new: [], eof: false };
          hunks.push(cur);
        }
        const mark = l[0];
        if (mark === "+") cur.new.push(l.slice(1));
        else if (mark === "-") cur.old.push(l.slice(1));
        else if (mark === " " || l === "") {
          cur.old.push(l.slice(1));
          cur.new.push(l.slice(1));
        } else throw new ToolError(`Patch ${at()}: a changed file's lines start with a space (unchanged), - (removed) or + (added); "${l.slice(0, 80)}" has none.`);
      }
      i++;
    }
    // A blank line at the very end of a hunk is the patch's own spacing, not a line of the file.
    for (const hk of hunks)
    while (hk.old.at(-1) === "" && hk.new.at(-1) === "" && hk.old.length > 1) {
      hk.old.pop();
      hk.new.pop();
    }
    const real = hunks.filter((hk) => hk.old.length || hk.new.length);
    if (!real.length && !moveTo) throw new ToolError(`Patch: *** Update File: ${path} has no changes.`);
    ops.push({ type: "update", path, moveTo, hunks: real });
  }
  if (!ops.length) throw new ToolError("The patch changes no files.");
  return ops;
}

/** A unified diff (git diff, diff -u): paths from the ---/+++ lines, hunks from the @@ lines. */
function parseUnified(lines: string[]): PatchOp[] {
  const ops: PatchOp[] = [];
  const name = (l: string) => {
    const p = l.slice(4).split("\t")[0].trim();
    return p === "/dev/null" ? null : p.replace(/^[ab]\//, "");
  };
  let i = 0;
  while (i < lines.length) {
    if (!lines[i].startsWith("--- ") || !lines[i + 1]?.startsWith("+++ ")) {
      i++;
      continue;
    }
    const from = name(lines[i]);
    const to = name(lines[i + 1]);
    i += 2;
    const hunks: Hunk[] = [];
    let cur: Hunk | null = null;
    while (i < lines.length && !(lines[i].startsWith("--- ") && lines[i + 1]?.startsWith("+++ ")) && !lines[i].startsWith("diff --git")) {
      const l = lines[i];
      if (l.startsWith("@@")) {
        cur = { anchor: l.replace(/^@@[^@]*@@\s?/, "").trim(), old: [], new: [], eof: false };
        hunks.push(cur);
      } else if (cur && !l.startsWith("\\")) {
        if (l[0] === "+") cur.new.push(l.slice(1));
        else if (l[0] === "-") cur.old.push(l.slice(1));
        else if (l[0] === " " || l === "") {
          cur.old.push(l.slice(1));
          cur.new.push(l.slice(1));
        }
      }
      i++;
    }
    if (!to && from) ops.push({ type: "delete", path: from });
    else if (!from && to) ops.push({ type: "add", path: to, content: hunks.flatMap((h) => h.new).join("\n") + "\n" });
    else if (from && to) ops.push({ type: "update", path: from, ...(to !== from ? { moveTo: to } : {}), hunks: hunks.filter((h) => h.old.length || h.new.length) });
  }
  if (!ops.length) throw new ToolError("The patch changes no files.");
  return ops;
}

/** Where `want` matches `lines` from `from` on, comparing lines with `eq`; -1 when nowhere. */
function seek(lines: string[], want: string[], from: number, eq: (a: string, b: string) => boolean, eof: boolean): number {
  if (!want.length) return eof ? lines.length : from;
  const last = lines.length - want.length;
  const hit = (s: number) => want.every((w, k) => eq(lines[s + k], w));
  if (eof) return last >= from && hit(last) ? last : -1;
  for (let s = from; s <= last; s++) if (hit(s)) return s;
  return -1;
}

// Exact first, then ignoring line-end spaces, then ignoring all leading and trailing spaces (indentation slips).
const MATCHERS: ((a: string, b: string) => boolean)[] = [(a, b) => a === b, (a, b) => a.trimEnd() === b.trimEnd(), (a, b) => a.trim() === b.trim()];

const NUMBERED = /^\s*\d+\t/;

/** A hunk without the line numbers a model copied from read_file ("    3\t..."), when every line it removes or keeps has one. */
function withoutLineNumbers(h: Hunk): Hunk {
  if (!h.old.some((l) => l.trim()) || !h.old.every((l) => !l || NUMBERED.test(l))) return h;
  return { ...h, old: h.old.map((l) => l.replace(NUMBERED, "")), new: h.new.map((l) => l.replace(NUMBERED, "")) };
}

/**
 * The hunk's new lines moved to the file's indentation, when its lines matched only with indentation ignored and the
 * new lines are shifted the same way (a model that indented the whole block). New lines already at the file's
 * indentation stay as they are.
 */
function reindent(h: Hunk, fileLine: string): string[] {
  const indentOf = (l: string) => /^[ \t]*/.exec(l)?.[0] ?? "";
  const given = indentOf(h.old.find((l) => l.trim()) ?? "");
  const file = indentOf(fileLine);
  const firstNew = indentOf(h.new.find((l) => l.trim()) ?? "");
  if (given === file || firstNew === file || !firstNew.startsWith(given)) return h.new;
  return h.new.map((l) => (l.startsWith(given) ? file + l.slice(given.length) : l));
}

/** The file's text with the hunks applied in order, each found after the one before it. Throws a ToolError naming the hunk that doesn't fit. */
export function applyHunks(text: string, hunks: Hunk[], file: string): string {
  const endsWithNewline = text.endsWith("\n");
  const lines = text === "" ? [] : (endsWithNewline ? text.slice(0, -1) : text).split("\n");
  let cursor = 0;
  hunks.forEach((given, n) => {
    const h = withoutLineNumbers(given);
    let from = cursor;
    if (h.anchor) {
      const a = lines.findIndex((l, k) => k >= cursor && l.trim() === h.anchor.trim());
      // Not every @@ line names a line of the file (some models write a summary there): only used when found.
      if (a >= 0) from = a + (h.old[0]?.trim() === h.anchor.trim() ? 0 : 1);
    }
    let at = -1;
    let loose = false;
    for (const [k, eq] of MATCHERS.entries()) {
      at = seek(lines, h.old, from, eq, h.eof);
      if (at < 0 && from !== cursor) at = seek(lines, h.old, cursor, eq, h.eof);
      loose = k === MATCHERS.length - 1;
      if (at >= 0) break;
    }
    if (at < 0) {
      const first = h.old.find((l) => l.trim());
      const near = first ? lines.findIndex((l) => l.trim() === first.trim()) : -1;
      const hint = near >= 0 ? ` Its first line is at line ${near + 1}, but the lines after it differ: read the file again and copy them exactly.` : " Read the file again and copy the lines exactly.";
      throw new ToolError(`Hunk ${n + 1} of ${file} doesn't match the file.${hint} No files were changed.`);
    }
    lines.splice(at, h.old.length, ...(loose ? reindent(h, lines[at + h.old.findIndex((l) => l.trim())] ?? "") : h.new));
    cursor = at + h.new.length;
  });
  const out = lines.join("\n");
  return lines.length && (endsWithNewline || text === "") ? `${out}\n` : out;
}
