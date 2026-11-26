/**
 * Where a NeuralGTR Code project's files are, for the UI (docs/product/desktop.md#where-your-files-are): the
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

/** The files the last turn (since the last user message) created or changed, in the order first touched. */
export function turnFiles(items: AgentItem[]): ChangedFile[] {
  let start = 0;
  items.forEach((it, i) => {
    if (it.kind === "user") start = i + 1;
  });
  const out = new Map<string, ChangedFile>();
  for (const it of items.slice(start)) {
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
