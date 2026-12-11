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
import { ID_PATTERN } from "@/lib/sync/types";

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

// ---- copies written through `PUT /api/code-sessions` (ngtr) ----

const COMPUTER_ID = /^[A-Za-z0-9_-]{8,64}$/;
const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
const time = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);

/** A computer as a client names itself, or null. */
export function cleanComputer(raw: unknown): SessionComputer | null {
  const c = (raw ?? {}) as Record<string, unknown>;
  if (typeof c.id !== "string" || !COMPUTER_ID.test(c.id)) return null;
  const name = str(c.name, 60).trim();
  return name ? { id: c.id, name, platform: str(c.platform, 20) } : null;
}

/**
 * A synced copy as a client sent it, held to the same limits as `snapshotSession` makes, and always under `computer`
 * (the one the request is from); null when it isn't one.
 */
export function cleanSyncedSession(raw: unknown, computer: SessionComputer): SyncedCodeSession | null {
  const s = (raw ?? {}) as Record<string, unknown>;
  if (typeof s.id !== "string" || !ID_PATTERN.test(s.id) || !Array.isArray(s.entries)) return null;
  const entries = s.entries.slice(-MAX_ENTRIES).flatMap((e): SyncedEntry[] => {
    const x = (e ?? {}) as Record<string, unknown>;
    if ((x.kind === "user" || x.kind === "assistant") && typeof x.text === "string") return [{ kind: x.kind, text: cut(x.text), at: time(x.at) }];
    if (x.kind === "tools") return [{ kind: "tools", count: Math.max(1, Math.min(time(x.count), 100_000)), failed: Math.min(time(x.failed), 100_000), at: time(x.at) }];
    return [];
  });
  if (!entries.some((e) => e.kind === "user")) return null;
  return {
    id: s.id,
    computer,
    project: str(s.project, 200),
    title: str(s.title, 200),
    createdAt: time(s.createdAt),
    updatedAt: time(s.updatedAt),
    entries,
    earlier: Math.min(time(s.earlier), 1_000_000),
  };
}
