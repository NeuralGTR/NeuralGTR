/**
 * Where a NeuralGTR Code project's files are, for the UI (docs/product/code.md#where-your-files-are): the
 * folder as the user knows it (`~/NeuralGTR Code/Untitled 1`), the files a turn created or changed, and which
 * files the app may open in their default app (the desktop's `canPreview` decides; this only hides the button).
 */

import { toolEdits, type AgentItem } from "./loop";

/** The folder with the home folder shortened to `~` (macOS, Linux and Windows home paths). */
export function displayPath(root: string): string {
  return root.replace(/^\/Users\/[^/]+(?=\/|$)/, "~").replace(/^\/home\/[^/]+(?=\/|$)/, "~").replace(/^[A-Za-z]:\\Users\\[^\\]+(?=\\|$)/, "~");
}

const PREVIEWABLE = /\.(html?|svg|png|jpe?g|gif|webp|pdf|txt|md)$/i;
/** Pages, images, PDFs and text: what "Open" offers (never scripts or apps). */
export const canOpen = (path: string): boolean => PREVIEWABLE.test(path);

export interface ChangedFile {
  path: string;
  /** True when the file didn't exist before this turn. */
  created: boolean;
}

/** A message the user typed starts a turn; steering and the app's own notes belong to the turn they join. */
const startsTurn = (it: AgentItem): boolean => it.kind === "user" && !it.steer && !it.auto;

/** The files one turn's items created or changed, in the order first touched. */
function changedIn(items: AgentItem[]): ChangedFile[] {
  const out = new Map<string, ChangedFile>();
  for (const it of items) {
    if (it.kind !== "tool") continue;
    for (const e of toolEdits(it)) {
      const path = e.path || String(it.args.path ?? "");
      if (!path) continue;
      const prev = out.get(path);
      out.set(path, { path, created: prev ? prev.created : (it.name === "write_file" || it.name === "apply_patch") && e.before === "" && e.after !== "" });
    }
  }
  return [...out.values()];
}

/**
 * The files every turn created or changed, keyed by the id of the turn's last item (where the list shows in
 * the transcript). A turn runs from one typed message to the next; turns that changed nothing are left out.
 */
export function filesByTurn(items: AgentItem[]): Map<string, ChangedFile[]> {
  const out = new Map<string, ChangedFile[]>();
  let start = 0;
  items.forEach((it, i) => {
    const end = i === items.length - 1 || startsTurn(items[i + 1]);
    if (startsTurn(it)) start = i;
    if (!end) return;
    const files = changedIn(items.slice(start, i + 1));
    if (files.length) out.set(it.id, files);
  });
  return out;
}

/** Files with the folders they are in, each folder right before what is in it: what the Files tab lists. */
export function withFolders(files: string[]): string[] {
  const all = new Set(files);
  for (const f of files) for (let at = f.indexOf("/"); at > 0; at = f.indexOf("/", at + 1)) all.add(f.slice(0, at));
  // The slash comes before every letter, so "src/a" follows "src" and not "src-old".
  const key = (p: string) => p.replaceAll("/", "\0");
  return [...all].map((p) => [key(p), p] as const).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, p]) => p);
}

/** Folder entries in a glob listing: a path that other paths sit under. */
export function folderEntries(paths: string[]): Set<string> {
  const set = new Set(paths);
  const dirs = new Set<string>();
  for (const p of paths) {
    const parts = p.split("/");
    for (let i = 1; i < parts.length; i++) {
      const d = parts.slice(0, i).join("/");
      if (set.has(d)) dirs.add(d);
    }
  }
  return dirs;
}
