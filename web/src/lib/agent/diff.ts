/**
 * A line diff for the agent's edits (NeuralGTR Code shows every change as a diff). Myers-style LCS on
 * lines, grouped into hunks with a few lines of context. Big files fall back to a whole-file change.
 */

import { mixedReturns } from "./visible";

export type DiffLine = {
  type: "same" | "add" | "del";
  text: string;
  oldNo?: number;
  newNo?: number;
};
export interface Hunk {
  oldStart: number;
  newStart: number;
  lines: DiffLine[];
}

const MAX_CELLS = 4_000_000;

export function diffLines(before: string, after: string): DiffLine[] {
  const a = before ? before.split("\n") : [];
  const b = after ? after.split("\n") : [];
  // Common start and end first: most edits touch a small middle part.
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  const out: DiffLine[] = a.slice(0, start).map((text, i) => ({
    type: "same" as const,
    text,
    oldNo: i + 1,
    newNo: i + 1,
  }));
  let oi = start;
  let ni = start;
  if (midA.length * midB.length > MAX_CELLS) {
    for (const text of midA) out.push({ type: "del", text, oldNo: ++oi });
    for (const text of midB) out.push({ type: "add", text, newNo: ++ni });
  } else {
    // LCS table, from the end.
    const n = midA.length;
    const m = midB.length;
    const t = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i][j] = midA[i] === midB[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && midA[i] === midB[j]) {
        out.push({ type: "same", text: midA[i], oldNo: ++oi, newNo: ++ni });
        i++;
        j++;
      } else if (j < m && (i >= n || t[i][j + 1] > t[i + 1][j])) {
        out.push({ type: "add", text: midB[j++], newNo: ++ni });
      } else {
        out.push({ type: "del", text: midA[i++], oldNo: ++oi });
      }
    }
  }
  for (let k = endA; k < a.length; k++) out.push({ type: "same", text: a[k], oldNo: ++oi, newNo: ++ni });
  return out;
}

/** The changed parts with `context` unchanged lines around each. */
export function hunks(lines: DiffLine[], context = 3): Hunk[] {
  const changed = lines.map((l, i) => (l.type === "same" ? -1 : i)).filter((i) => i >= 0);
  if (!changed.length) return [];
  const out: Hunk[] = [];
  let from = Math.max(0, changed[0] - context);
  let to = Math.min(lines.length - 1, changed[0] + context);
  const flush = () => {
    const slice = lines.slice(from, to + 1);
    const first = slice[0];
    out.push({
      oldStart: first.oldNo ?? slice.find((l) => l.oldNo)?.oldNo ?? 1,
      newStart: first.newNo ?? slice.find((l) => l.newNo)?.newNo ?? 1,
      lines: slice,
    });
  };
  for (const c of changed.slice(1)) {
    if (c - context <= to + 1) to = Math.min(lines.length - 1, c + context);
    else {
      flush();
      from = Math.max(0, c - context);
      to = Math.min(lines.length - 1, c + context);
    }
  }
  flush();
  return out;
}

export function diffStats(lines: DiffLine[]): {
  added: number;
  removed: number;
} {
  let added = 0;
  let removed = 0;
  for (const l of lines) {
    if (l.type === "add") added++;
    else if (l.type === "del") removed++;
  }
  return { added, removed };
}

/**
 * What each line of a unified diff is; null for headers and unchanged lines. Only lines inside a hunk are added or
 * removed: there `--- x` is the removed line `-- x`, not a header.
 */
export function unifiedKinds(lines: readonly string[]): ("add" | "del" | "hunk" | null)[] {
  let inHunk = false;
  return lines.map((l) => {
    if (l.startsWith("diff --git ")) inHunk = false;
    else if (l.startsWith("@@ ")) {
      inHunk = true;
      return "hunk";
    }
    return !inHunk ? null : l.startsWith("+") ? "add" : l.startsWith("-") ? "del" : null;
  });
}

/** Whether the files' lines in a git diff end in different ways, so that each has to say how. */
export function unifiedReturns(lines: readonly string[]): boolean {
  let inHunk = false;
  const inside = lines.filter((l) => {
    if (l.startsWith("diff --git ")) inHunk = false;
    else if (l.startsWith("@@ ")) inHunk = true;
    else return inHunk && l !== "" && !l.startsWith("\\");
    return false;
  });
  return mixedReturns(inside.map((l) => `${l}\n`).join(""));
}

const ESCAPES: Record<string, string> = { a: "\x07", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v" };

/** Git writes a path with unusual characters in quotes, its bytes as `\303\251`. */
function unquotePath(name: string): string {
  if (!/^".*"$/.test(name)) return name;
  return name.slice(1, -1).replace(/\\(?:([0-7]{3}(?:\\[0-7]{3})*)|(.))/g, (_, bytes: string | undefined, char: string) =>
    bytes ? new TextDecoder().decode(Uint8Array.from(bytes.split("\\"), (b) => parseInt(b, 8))) : (ESCAPES[char] ?? char),
  );
}

/** The path of one file's part of a git diff: from the lines that name one path, else from `diff --git a/x b/x`. */
function diffPath(lines: readonly string[]): string {
  const hunk = lines.findIndex((l) => l.startsWith("@@ "));
  const headers = hunk < 0 ? lines : lines.slice(0, hunk);
  // Git ends a name that has spaces with a tab.
  const after = (start: string) => {
    const line = headers.find((l) => l.startsWith(start));
    return line === undefined ? null : unquotePath(line.slice(start.length).replace(/\t$/, ""));
  };
  const side = (start: string, prefix: string) => {
    const name = after(start);
    return name?.startsWith(prefix) ? name.slice(prefix.length) : null;
  };
  const named = side("+++ ", "b/") ?? after("rename to ") ?? after("copy to ") ?? side("--- ", "a/");
  if (named !== null) return named;
  // No other line names it (a mode change, a binary): both halves are the same path, so the middle is known.
  const names = lines[0].slice("diff --git ".length);
  const b = unquotePath(names.slice(Math.floor(names.length / 2) + 1));
  return b.startsWith("b/") ? b.slice(2) : names;
}

/** Files in a unified diff (git diff output), with their part of the text. */
export function splitUnifiedDiff(diff: string): { path: string; text: string; added: number; removed: number }[] {
  const parts = diff.split(/^(?=diff --git )/m).filter((p) => p.startsWith("diff --git "));
  return parts.map((text) => {
    const lines = text.split("\n");
    const kinds = unifiedKinds(lines);
    return { path: diffPath(lines), text, added: kinds.filter((k) => k === "add").length, removed: kinds.filter((k) => k === "del").length };
  });
}

/**
 * For each line of a unified diff, its line number in the new file: context and added lines count up from each
 * hunk's `+start`; headers, hunk lines and removed lines have none.
 */
export function newLineNumbers(diff: string): (number | undefined)[] {
  let next = 0;
  let inHunk = false;
  return diff.split("\n").map((l, i, all) => {
    // What follows the last line break is no line of the file.
    if (!l && i === all.length - 1) return undefined;
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l);
    if (h) {
      next = Number(h[1]);
      inHunk = true;
      return undefined;
    }
    if (!inHunk || l.startsWith("-") || l.startsWith("\\")) return undefined;
    if (l.startsWith("diff --git ")) {
      inHunk = false;
      return undefined;
    }
    return next++;
  });
}
