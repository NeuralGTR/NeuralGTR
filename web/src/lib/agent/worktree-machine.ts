/**
 * A worktree session's branch menu (docs/product/code.md#worktrees): its status (commits ahead, uncommitted
 * changes), merging it back and removing it. One union, one pure transition (web/AGENTS.md#lifecycles-are-state-machines);
 * the driver is components/code/worktree-menu.tsx.
 */

import { translator } from "@/lib/i18n/core";

/** What the desktop app reports (desktop/src/code/worktrees.ts WorktreeStatus). */
export interface WorktreeInfo {
  branch: string;
  baseBranch: string;
  ahead: number;
  changed: number;
  mainChanged: number;
  mainBranch: string;
}

export type WorktreeAction = "status" | "merge" | "remove";

export type WorktreeState =
  | { status: "idle" }
  /** A call is running; `info` is the last status, still shown meanwhile; `note` a finished merge's result. */
  | { status: "busy"; attempt: number; action: WorktreeAction; info: WorktreeInfo | null; note: string | null }
  | { status: "ready"; info: WorktreeInfo; note: string | null }
  | { status: "failed"; attempt: number; error: string; info: WorktreeInfo | null }
  | { status: "removed" };

export type WorktreeEvent =
  | { type: "start"; attempt: number; action: WorktreeAction }
  | { type: "status"; attempt: number; info: WorktreeInfo }
  /** A merge finished; the driver asks for the status next, under the same attempt. */
  | { type: "merged"; attempt: number; note: string }
  | { type: "removed"; attempt: number }
  | { type: "error"; attempt: number; error: string };

const infoOf = (s: WorktreeState): WorktreeInfo | null => (s.status === "busy" || s.status === "failed" || s.status === "ready" ? s.info : null);

export function worktreeTransition(s: WorktreeState, e: WorktreeEvent): WorktreeState {
  if (s.status === "removed") return s;
  if (e.type === "start") return s.status === "busy" ? s : { status: "busy", attempt: e.attempt, action: e.action, info: infoOf(s), note: null };
  // Results only for the call that is running now.
  if (s.status !== "busy" || s.attempt !== e.attempt) return s;
  switch (e.type) {
    case "status":
      return { status: "ready", info: e.info, note: s.note };
    case "merged":
      return { ...s, note: e.note };
    case "removed":
      return { status: "removed" };
    case "error":
      return { status: "failed", attempt: e.attempt, error: e.error, info: s.info };
  }
}

/** The status line: "2 commits ahead of main · 1 uncommitted change". */
export function worktreeSummary(info: WorktreeInfo): string {
  const t = translator("code");
  const base = info.baseBranch;
  const parts = [info.ahead ? t("worktreeMenu.ahead", { count: info.ahead, base }) : t("worktreeMenu.noCommits", { base })];
  if (info.changed) parts.push(t("worktreeMenu.uncommitted", { count: info.changed }));
  return parts.join(" · ");
}

export const worktreeBusy = (s: WorktreeState): WorktreeAction | null => (s.status === "busy" ? s.action : null);
export const worktreeInfo = infoOf;
export const worktreeError = (s: WorktreeState): string | null => (s.status === "failed" ? s.error : null);
export const worktreeNote = (s: WorktreeState): string | null => (s.status === "ready" ? s.note : null);
