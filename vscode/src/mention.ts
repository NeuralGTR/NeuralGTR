/**
 * What the extension types into ngtr (docs/product/vscode.md): the open file or the selection as an `@path#L37-42`
 * mention, which ngtr attaches to the next message (desktop/cli/attach.ts). Pure, so it is tested without VS Code.
 */

/** A selection as VS Code gives it: zero-based lines and characters. */
export interface Selection {
  startLine: number;
  startChar: number;
  endLine: number;
  endChar: number;
}

/**
 * The selected lines, one-based, or null for no selection. A selection that ends at the start of a line (a whole
 * line picked by its number or with Shift+↓) doesn't take that line.
 */
export function selectedLines(s: Selection | null): { start: number; end: number } | null {
  if (!s || (s.startLine === s.endLine && s.startChar === s.endChar)) return null;
  const end = s.endChar === 0 && s.endLine > s.startLine ? s.endLine - 1 : s.endLine;
  return { start: s.startLine + 1, end: end + 1 };
}

/**
 * The file's path from the folder ngtr runs in, with `/` between parts, or null when the file is outside it (ngtr
 * only reads files in its project).
 */
export function projectPath(root: string, file: string, sep: "/" | "\\"): string | null {
  const norm = (p: string) => (sep === "\\" ? p.replace(/\\/g, "/") : p).replace(/\/+$/, "");
  const r = norm(root);
  const f = norm(file);
  // Windows paths compare without case, as the file system does.
  const same = (a: string, b: string) => (sep === "\\" ? a.toLowerCase() === b.toLowerCase() : a === b);
  if (!same(f.slice(0, r.length + 1), `${r}/`)) return null;
  return f.slice(r.length + 1) || null;
}

/** `@path`, `@path#L12` or `@path#L37-42`; spaces in the path escaped as ngtr reads them (`\ `). */
export function mention(path: string, lines: { start: number; end: number } | null): string {
  const p = path.replace(/ /g, "\\ ");
  if (!lines) return `@${p}`;
  return lines.start === lines.end ? `@${p}#L${lines.start}` : `@${p}#L${lines.start}-${lines.end}`;
}
