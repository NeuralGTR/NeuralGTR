/**
 * What the app asks another computer besides `agent-protocol/v1` (docs/product/remote.md#projects-over-ssh-and-in-wsl):
 * its folders, and which of them are projects. Only the main process (or `ngtr`) sends these, never the page.
 */

import type { Target } from "./target";

export const ELSEWHERE_LOOK = "elsewhere:look";
export const ELSEWHERE_OPEN = "elsewhere:open";
export const ELSEWHERE_CLOSE = "elsewhere:close";

/** The computers to choose from. `wsl` null: this isn't Windows. */
export interface ElsewhereChoices {
  recent: Target[];
  ssh: string[];
  wsl: string[] | null;
}

export interface FolderList {
  path: string;
  home: string;
  parent: string | null;
  /** Names of the folders in it. */
  folders: string[];
  /** There are more than are listed. */
  more: boolean;
}

/** An answer to `ELSEWHERE_LOOK`, checked: it comes from the other computer. */
export function cleanFolders(raw: unknown): FolderList | null {
  const f = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  // A name with control or direction characters could show as another one in the question that names it.
  const str = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 4096 && !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(v);
  if (!str(f.path) || !str(f.home) || !Array.isArray(f.folders)) return null;
  return { path: f.path, home: f.home, parent: str(f.parent) ? f.parent : null, folders: f.folders.filter(str).slice(0, 2000), more: f.more === true };
}
