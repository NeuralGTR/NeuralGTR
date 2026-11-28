/**
 * The `/diff` viewer's data (docs/product/desktop.md#the-full-screen-interface): git's unified diff read into files and
 * rows, and the changed files as a tree. Pure; tui-app.ts runs git and tui.ts draws it.
 */

/** One row of a file's diff: kept, added or removed, with its line number (the new file's; the old one's when removed). */
export interface ViewRow {
  kind: " " | "+" | "-";
  text: string;
  n: number;
}

export interface DiffFile {
  path: string;
  /** Modified, added, deleted, renamed, or untracked. */
  status: "M" | "A" | "D" | "R" | "?";
  added: number;
  removed: number;
  /** null between hunks. */
  rows: (ViewRow | null)[];
  binary: boolean;
}

export interface DiffView {
  files: DiffFile[];
  selected: number;
  scroll: number;
  /** At narrow widths one side shows at a time. */
  focus: "files" | "diff";
}

const unquote = (p: string) => (p.startsWith('"') ? p.slice(1, -1).replace(/\\(.)/g, "$1") : p);

/** `git diff` output as files: status, counts and rows. */
export function parseUnifiedDiff(text: string): DiffFile[] {
  const files: DiffFile[] = [];
  let f: DiffFile | null = null;
  let oldN = 0;
  let newN = 0;
  let inHunk = false;
  for (const line of text.split("\n")) {
    const head = /^diff --git (?:"?a\/)(.+?)"? (?:"?b\/)(.+?)"?$/.exec(line);
    if (head) {
      f = { path: unquote(head[2]), status: "M", added: 0, removed: 0, rows: [], binary: false };
      files.push(f);
      inHunk = false;
      continue;
    }
    if (!f) continue;
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) {
      if (f.rows.length) f.rows.push(null);
      oldN = Number(hunk[1]);
      newN = Number(hunk[2]);
      inHunk = true;
      continue;
    }
    if (!inHunk) {
      if (line.startsWith("new file mode")) f.status = "A";
      else if (line.startsWith("deleted file mode")) f.status = "D";
      else if (line.startsWith("rename to ")) {
        f.status = "R";
        f.path = unquote(line.slice(10));
      } else if (line.startsWith("Binary files")) f.binary = true;
      continue;
    }
    if (line.startsWith("+")) {
      f.rows.push({ kind: "+", text: line.slice(1), n: newN++ });
      f.added++;
    } else if (line.startsWith("-")) {
      f.rows.push({ kind: "-", text: line.slice(1), n: oldN++ });
      f.removed++;
    } else if (line.startsWith(" ")) {
      f.rows.push({ kind: " ", text: line.slice(1), n: newN++ });
      oldN++;
    }
  }
  return files;
}

/** A new file not yet known to git, as all added. */
export function untrackedFile(path: string, content: string | null): DiffFile {
  if (content === null) return { path, status: "?", added: 0, removed: 0, rows: [], binary: true };
  const lines = content.replace(/\n$/, "").split("\n");
  return { path, status: "?", added: lines.length, removed: 0, rows: lines.map((text, i) => ({ kind: "+", text, n: i + 1 })), binary: false };
}

/** A row of the file tree: a folder (no file) or a file, indented by depth. */
export interface TreeRow {
  depth: number;
  label: string;
  file: number | null;
}

/** The files as a tree: each folder once, then what is in it, sorted by path. */
export function fileTree(paths: readonly string[]): TreeRow[] {
  const order = paths.map((p, i) => ({ parts: p.split("/"), i })).sort((a, b) => a.parts.join("/").localeCompare(b.parts.join("/")));
  const rows: TreeRow[] = [];
  let prev: string[] = [];
  for (const { parts, i } of order) {
    const dirs = parts.slice(0, -1);
    let same = 0;
    while (same < dirs.length && same < prev.length && dirs[same] === prev[same]) same++;
    for (let k = same; k < dirs.length; k++) rows.push({ depth: k, label: `${dirs[k]}/`, file: null });
    rows.push({ depth: dirs.length, label: parts.at(-1)!, file: i });
    prev = dirs;
  }
  return rows;
}
