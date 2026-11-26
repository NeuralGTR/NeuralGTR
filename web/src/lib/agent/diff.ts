/**
 * A line diff for the agent's edits (NeuralGTR Code shows every change as a diff). Myers-style LCS on
 * lines, grouped into hunks with a few lines of context. Big files fall back to a whole-file change.
 */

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

/** Files in a unified diff (git diff output), with their part of the text. */
export function splitUnifiedDiff(diff: string): { path: string; text: string; added: number; removed: number }[] {
  const parts = diff.split(/^(?=diff --git )/m).filter((p) => p.startsWith("diff --git "));
  return parts.map((text) => {
    const m = /^diff --git a\/(.+?) b\/(.+)$/m.exec(text);
    let added = 0;
    let removed = 0;
    for (const line of text.split("\n")) {
      if (line.startsWith("+") && !line.startsWith("+++")) added++;
      else if (line.startsWith("-") && !line.startsWith("---")) removed++;
    }
    return { path: m?.[2] ?? "?", text, added, removed };
  });
}

/**
 * For each line of a unified diff, its line number in the new file: context and added lines count up from each
 * hunk's `+start`; headers, hunk lines and removed lines have none.
 */
export function newLineNumbers(diff: string): (number | undefined)[] {
  let next = 0;
  let inHunk = false;
  return diff.split("\n").map((l) => {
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
