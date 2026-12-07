/**
 * Code sessions in account sync (docs/product/sync.md#code-sessions). The computer a session runs on writes a compact
 * copy of it (what was asked, what the agent answered, and a count of its tool calls; never tool output, files or
 * diffs) as a `code-session` item, so the web app can list every session in the account and show what happened, even
 * while that computer is off. Only the computer that runs a session writes it; every other device keeps what it pulls.
 *
 * The copies live in this browser's storage like the other synced data and go with it on sign-out.
 */

import { useSyncExternalStore, type SetStateAction } from "react";

import type { CodeSession } from "@/lib/agent/protocol";

/** The computer a session runs on, as its app reports itself (code:info) and lists itself in the account. */
export interface SessionComputer {
  id: string;
  name: string;
  platform: string;
}

export type SyncedEntry =
  | { kind: "user"; text: string; at: number }
  | { kind: "assistant"; text: string; at: number }
  /** A run of tool calls, as one line ("Used 3 tools"). */
  | { kind: "tools"; count: number; failed: number; at: number };

export interface SyncedCodeSession {
  id: string;
  computer: SessionComputer;
  /** The project's name (never its path). */
  project: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  /** The last MAX_ENTRIES of the transcript. */
  entries: SyncedEntry[];
  /** How many earlier entries were left out. */
  earlier: number;
}

/** What one computer syncs: its most recent sessions, each with the end of its transcript, each text cut. */
export const MAX_SESSIONS = 30;
export const MAX_ENTRIES = 40;
export const TEXT_MAX = 2_000;

const cut = (text: string) => (text.length > TEXT_MAX ? `${text.slice(0, TEXT_MAX)}…` : text);

/**
 * The synced copy of a session, or null for one kept to this computer, one with nothing to show (no message yet), or a
 * helper session (its lead session has the task).
 */
export function snapshotSession(s: CodeSession, project: string, computer: SessionComputer): SyncedCodeSession | null {
  if (s.local || s.lead) return null;
  const entries: SyncedEntry[] = [];
  let at = s.createdAt;
  for (const it of s.items) {
    if (it.kind === "user") {
      at = it.at;
      // Notes the app sent and messages still waiting for the turn to end aren't the user's words yet.
      if (!it.auto && !it.queued && it.text.trim()) entries.push({ kind: "user", text: cut(it.text), at });
    } else if (it.kind === "assistant") {
      at = it.at;
      if (it.text.trim()) entries.push({ kind: "assistant", text: cut(it.text), at });
    } else if (it.kind === "tool") {
      const last = entries.at(-1);
      const failed = it.status === "error" ? 1 : 0;
      if (last?.kind === "tools") entries[entries.length - 1] = { ...last, count: last.count + 1, failed: last.failed + failed };
      else entries.push({ kind: "tools", count: 1, failed, at });
    }
  }
  if (!entries.some((e) => e.kind === "user")) return null;
  const kept = entries.slice(-MAX_ENTRIES);
  return {
    id: s.id,
    computer,
    project,
    title: s.title,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
    entries: kept,
    earlier: entries.length - kept.length,
  };
}

/** This computer's sessions as synced copies: the MAX_SESSIONS most recent with something to show. */
export function ownSnapshots(sessions: CodeSession[], projectName: (id: string) => string, computer: SessionComputer): SyncedCodeSession[] {
  return sessions
    .map((s) => snapshotSession(s, projectName(s.projectId), computer))
    .filter((s): s is SyncedCodeSession => s !== null)
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_SESSIONS);
}

/**
 * The kept list with this computer's sessions replaced by `own` (other computers' stay as pulled). The same list when
 * nothing changed, so an unchanged session is never synced again.
 */
export function withOwn(list: SyncedCodeSession[], own: SyncedCodeSession[], computerId: string): SyncedCodeSession[] {
  const next = [...own, ...list.filter((s) => s.computer.id !== computerId)];
  return JSON.stringify(next) === JSON.stringify(list) ? list : next;
}

// ---- the copies kept in this browser ----

export const CODE_SESSIONS_KEY = "neuralgtr.code-sessions.v1";
const EMPTY: SyncedCodeSession[] = [];
let kept: SyncedCodeSession[] | null = null;
const listeners = new Set<() => void>();

export function syncedCodeSessions(): SyncedCodeSession[] {
  if (kept) return kept;
  try {
    const raw = window.localStorage.getItem(CODE_SESSIONS_KEY);
    kept = raw ? (JSON.parse(raw) as SyncedCodeSession[]) : EMPTY;
  } catch {
    kept = EMPTY;
  }
  return kept;
}

/** Replaces the kept copies (sync's merge, this computer's own sessions, a reset); a state setter's shape. */
export function setSyncedCodeSessions(next: SetStateAction<SyncedCodeSession[]>): void {
  const prev = syncedCodeSessions();
  const value = typeof next === "function" ? next(prev) : next;
  if (value === prev) return;
  kept = value;
  try {
    if (value.length) window.localStorage.setItem(CODE_SESSIONS_KEY, JSON.stringify(value));
    else window.localStorage.removeItem(CODE_SESSIONS_KEY);
  } catch {
    // Storage full or blocked: they stay for this visit and come back with the next sync.
  }
  listeners.forEach((fn) => fn());
}

export function useSyncedCodeSessions(): SyncedCodeSession[] {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    syncedCodeSessions,
    () => EMPTY,
  );
}
