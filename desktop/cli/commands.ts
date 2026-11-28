/**
 * The pure parts of ngtr's session commands (docs/product/desktop.md#the-full-screen-interface): what `/undo` takes
 * back, the `/sessions` list and the Ctrl+P palette's filter. tui-app.ts runs them against the host.
 */

import type { AgentItem } from "@/lib/agent/loop";
import type { CodeSession } from "@/lib/agent/protocol";

/** The message `/undo` takes back: the last one you typed (not one the app added), or null when there is none. */
export function lastUndoable(items: readonly AgentItem[]): Extract<AgentItem, { kind: "user" }> | null {
  const it = items.findLast((x) => x.kind === "user" && !x.auto);
  return it?.kind === "user" ? it : null;
}

/** What `/redo` puts back: the session as it was before the undo, and the folder's checkpoint taken then (if any). */
export interface RedoEntry {
  session: CodeSession;
  snapshot: string | null;
}

/**
 * The redo stack after a change to the session: kept while the session is still exactly what the last undo left
 * (its items end where they did), emptied once anything new happens, as in an editor.
 */
export function keepRedo(stack: readonly RedoEntry[], session: CodeSession | undefined, after: { id: string; count: number; lastId?: string } | null): RedoEntry[] {
  if (!stack.length || !session || !after || after.id !== session.id) return [];
  return session.items.length === after.count && session.items.at(-1)?.id === after.lastId ? [...stack] : [];
}

/** This folder's sessions for `/sessions`, newest first, the archived ones left out. */
export function sessionChoices(all: Record<string, CodeSession>, projectId: string): CodeSession[] {
  return Object.values(all)
    .filter((s) => (s.workProjectId ?? s.projectId) === projectId || s.projectId === projectId)
    .filter((s) => !s.archived && !s.automation)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export interface PaletteEntry {
  label: string;
  detail?: string;
  hint?: string;
}

/**
 * The palette's entries matching what is typed: every word must appear in the label or detail; labels that start with
 * the query come first, then labels containing it, then the rest, each group in its own order.
 */
export function filterPalette<T extends PaletteEntry>(entries: readonly T[], query: string): T[] {
  const q = query.trim().toLowerCase().replace(/^\//, "");
  if (!q) return [...entries];
  const words = q.split(/\s+/);
  const rank = (e: T) => {
    const label = e.label.toLowerCase().replace(/^\//, "");
    return label.startsWith(q) ? 0 : label.includes(q) ? 1 : 2;
  };
  return entries
    .filter((e) => {
      const hay = `${e.label} ${e.detail ?? ""}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    })
    .map((e, i) => ({ e, i, r: rank(e) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.e);
}
