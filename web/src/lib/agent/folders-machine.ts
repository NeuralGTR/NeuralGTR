/**
 * The Code folders dialog (docs/product/desktop.md#projects-with-several-folders): folders gathered one pick or drop at a
 * time, the first one the main folder, then opened as a project or added to one. The paths stay in the main process;
 * the page holds only the ids it gave (lib/desktop/desktop-bridge.ts `PickedFolder`).
 */

import type { PickedFolder } from "@/lib/desktop/desktop-bridge";

export type FoldersState =
  | { status: "closed" }
  | { status: "editing"; folders: PickedFolder[]; error: string | null }
  | { status: "adding"; folders: PickedFolder[]; attempt: number }
  | { status: "saving"; folders: PickedFolder[]; attempt: number };

export type FoldersEvent =
  | { type: "open" }
  | { type: "close" }
  | { type: "add"; attempt: number }
  | { type: "added"; attempt: number; folders: PickedFolder[] }
  | { type: "remove"; id: string }
  | { type: "main"; id: string }
  | { type: "save"; attempt: number }
  | { type: "saved"; attempt: number }
  | { type: "failed"; attempt: number; error: string };

export const FOLDERS_CLOSED: FoldersState = { status: "closed" };

/** Folders the main process gave back, without one already in the list (the same folder picked twice). */
function merged(list: PickedFolder[], more: PickedFolder[]): PickedFolder[] {
  const out = [...list];
  for (const f of more) if (!out.some((x) => x.path === f.path)) out.push(f);
  return out;
}

export function foldersTransition(s: FoldersState, e: FoldersEvent): FoldersState {
  switch (e.type) {
    case "open":
      return s.status === "closed" ? { status: "editing", folders: [], error: null } : s;
    case "close":
      // A pick in flight can't be taken back (the native dialog is open), and a save is on its way: wait for both.
      return s.status === "editing" ? FOLDERS_CLOSED : s;
    case "add":
      return s.status === "editing" ? { status: "adding", folders: s.folders, attempt: e.attempt } : s;
    case "added":
      return s.status === "adding" && s.attempt === e.attempt ? { status: "editing", folders: merged(s.folders, e.folders), error: null } : s;
    case "remove":
      return s.status === "editing" ? { ...s, folders: s.folders.filter((f) => f.id !== e.id), error: null } : s;
    case "main": {
      if (s.status !== "editing") return s;
      const f = s.folders.find((x) => x.id === e.id);
      return f ? { ...s, folders: [f, ...s.folders.filter((x) => x.id !== e.id)] } : s;
    }
    case "save":
      return s.status === "editing" && s.folders.length ? { status: "saving", folders: s.folders, attempt: e.attempt } : s;
    case "saved":
      return s.status === "saving" && s.attempt === e.attempt ? FOLDERS_CLOSED : s;
    case "failed":
      return (s.status === "adding" || s.status === "saving") && s.attempt === e.attempt ? { status: "editing", folders: s.folders, error: e.error } : s;
  }
}

export const foldersOf = (s: FoldersState): PickedFolder[] => (s.status === "closed" ? [] : s.folders);
export const foldersBusy = (s: FoldersState): boolean => s.status === "adding" || s.status === "saving";
export const foldersError = (s: FoldersState): string | null => (s.status === "editing" ? s.error : null);
export const canSaveFolders = (s: FoldersState): boolean => s.status === "editing" && s.folders.length > 0;
