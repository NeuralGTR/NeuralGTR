/**
 * Code sessions in account sync (docs/product/sync.md#code-sessions). The computer a session runs on writes a compact
 * copy of it (what was asked, what the agent answered, and a count of its tool calls; never tool output, files or
 * diffs) as a `code-session` item, so the web app can list every session in the account and show what happened, even
 * while that computer is off. Only the computer that runs a session writes it; every other device keeps what it pulls.
 *
 * The copies live in this browser's storage like the other synced data and go with it on sign-out.
 */

import { useSyncExternalStore, type SetStateAction } from "react";

import type { SyncedCodeSession } from "./code-session-copy";

export * from "./code-session-copy";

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

