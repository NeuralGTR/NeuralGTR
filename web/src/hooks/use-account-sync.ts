"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react";

import { api, ApiError } from "@/lib/accounts/client";
import {
  detectChanges,
  emptyState,
  loadSyncState,
  markPushed,
  mergeRemote,
  pushBatches,
  saveSyncState,
  type LocalData,
  type SyncState,
} from "@/lib/sync/client";
import type { SyncedCodeSession } from "@/lib/sync/code-sessions";
import type { Preferences } from "@/lib/sync/preferences";
import type { PullResponse, PushResponse, SyncItem } from "@/lib/sync/types";
import type { ChatSettings, Conversation, KnowledgeBase, Memory, Project } from "@/types/chat";

/** Wait this long after the last local change before syncing (ms), but no longer than MAX_WAIT. */
const DEBOUNCE = 1_000;
const MAX_WAIT = 5_000;
/**
 * Check for changes from other devices this often while the page is visible (ms). Changes normally arrive at once
 * through GET /api/sync/events; this catches one a dropped stream missed.
 */
const POLL = 60_000;

export type AccountSyncStatus = "off" | "idle" | "syncing" | "error";

export interface AccountSync {
  status: AccountSyncStatus;
  lastSyncedAt: number | null;
  error: string | null;
  /** Chats too big to sync (over the per-item limit). */
  tooBig: number;
  usage: { items: number; bytes: number } | null;
  /** Syncs now; resolves when done (sign-out waits for it so nothing unsaved is lost). */
  syncNow: () => Promise<void>;
}

interface Options {
  /** The signed-in account; sync is off without one. */
  meId: string | null;
  data: LocalData;
  setConversations: Dispatch<SetStateAction<Conversation[]>>;
  setProjects: Dispatch<SetStateAction<Project[]>>;
  setMemories: Dispatch<SetStateAction<Memory[]>>;
  setSettings: Dispatch<SetStateAction<ChatSettings>>;
  setCodeSessions: Dispatch<SetStateAction<SyncedCodeSession[]>>;
  setPreferences: (p: Preferences) => void;
  setKnowledge: Dispatch<SetStateAction<KnowledgeBase[]>>;
  /** Called when the account's providers or search engine changed on another device (read them again). */
  onProvidersChanged?: () => void;
  /** Another account signed in on this browser: start from empty local data. */
  resetLocal: () => void;
  /** Chats with a reply running: changes from other devices to them wait until it ends. */
  replyingRef: RefObject<ReadonlySet<string>>;
}

/**
 * Keeps this browser's chats, projects, memories, settings and Code sessions in step with the signed-in account
 * (docs/product/sync.md). The server stores them encrypted; the newest edit of each item wins.
 */
export function useAccountSync({
  meId,
  data,
  setConversations,
  setProjects,
  setMemories,
  setSettings,
  setCodeSessions,
  setPreferences,
  setKnowledge,
  onProvidersChanged,
  resetLocal,
  replyingRef,
}: Options): AccountSync {
  const t = useTranslations("chat.sync");
  const dataRef = useRef(data);
  const stateRef = useRef<SyncState | null>(null);
  const running = useRef(false);
  const again = useRef(false);
  const [status, setStatus] = useState<AccountSyncStatus>("off");
  const [error, setError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [tooBig, setTooBig] = useState(0);
  const [usage, setUsage] = useState<AccountSync["usage"]>(null);

  useEffect(() => {
    dataRef.current = data;
  });

  /** Applies the server's items to local state (each list through an updater, so nothing queued is lost). */
  const apply = useCallback(
    (remote: SyncItem[]) => {
      const busy = replyingRef.current;
      const items = busy.size ? remote.filter((r) => !(r.kind === "conversation" && busy.has(r.id))) : remote;
      if (!items.length) return;
      const state = stateRef.current!;
      const merged = mergeRemote(dataRef.current, state, items);
      stateRef.current = merged.state;
      if (!merged.changed) return;
      const withList = <K extends keyof LocalData>(key: K) => (prev: LocalData[K]) => mergeRemote({ ...dataRef.current, [key]: prev }, state, items).data[key];
      setConversations(withList("conversations"));
      setProjects(withList("projects"));
      setMemories(withList("memories"));
      setSettings(withList("settings"));
      setCodeSessions(withList("codeSessions"));
      setKnowledge((prev) => withList("knowledge")(prev) ?? prev);
      if (merged.data.preferences && merged.data.preferences !== dataRef.current.preferences) setPreferences(merged.data.preferences);
    },
    [setConversations, setProjects, setMemories, setSettings, setCodeSessions, setPreferences, setKnowledge, replyingRef],
  );

  // A change made while a cycle ran gets another cycle right after (through a ref: no self-reference).
  const cycleRef = useRef<() => Promise<void>>(async () => {});
  const cycle = useCallback(async () => {
    if (!meId) return;
    if (running.current) {
      again.current = true;
      return;
    }
    running.current = true;
    setStatus("syncing");
    try {
      let state = stateRef.current ?? loadSyncState();
      if (state.userId && state.userId !== meId) {
        // Someone else's data was left here (their session ended without signing out): start clean.
        resetLocal();
        state = emptyState(meId);
        stateRef.current = state;
        saveSyncState(state);
        // The next cycle runs once the emptied data has rendered (the change effect below).
        setStatus("idle");
        return;
      }
      if (!state.userId) state = { ...emptyState(meId), pending: state.pending };
      stateRef.current = detectChanges(state, dataRef.current);

      // Pull what other devices changed.
      for (let page = 0; page < 50; page++) {
        const res: PullResponse & { usage: AccountSync["usage"] } = await api(`/api/sync?since=${stateRef.current.rev}&code=1&prefs=1&kb=1`);
        apply(res.items);
        stateRef.current = { ...stateRef.current, rev: res.rev };
        setUsage(res.usage);
        if (!res.more) break;
      }

      // Push this browser's changes.
      const { batches, tooBig: big } = pushBatches(stateRef.current, dataRef.current);
      stateRef.current = { ...stateRef.current, tooBig: { ...stateRef.current.tooBig, ...big } };
      for (const batch of batches) {
        const before = stateRef.current.rev;
        const res = await api<PushResponse>("/api/sync", { body: { changes: batch } });
        const refused = new Set(res.rejected.map((r) => `${r.kind}:${r.id}`));
        stateRef.current = markPushed(
          stateRef.current,
          batch.filter((c) => !refused.has(`${c.kind}:${c.id}`)),
        );
        apply(res.rejected);
        // Skip ahead only past our own writes; anything another device wrote meanwhile comes next pull.
        if (res.rev - (batch.length - res.rejected.length) === before) stateRef.current = { ...stateRef.current, rev: res.rev };
      }

      const now = Date.now();
      stateRef.current = { ...stateRef.current, lastSyncedAt: now, paused: undefined };
      saveSyncState(stateRef.current);
      setLastSyncedAt(now);
      setTooBig(Object.keys(stateRef.current.tooBig).length);
      setError(null);
      setStatus("idle");
    } catch (e) {
      if (stateRef.current) saveSyncState(stateRef.current);
      if (e instanceof ApiError && (e.status === 401 || e.status === 404)) {
        // Signed out elsewhere, or accounts are off on this server.
        setStatus("off");
      } else {
        setError(e instanceof Error ? e.message : t("syncFailed"));
        setStatus("error");
      }
    } finally {
      running.current = false;
      if (again.current) {
        again.current = false;
        setTimeout(() => void cycleRef.current(), 0);
      }
    }
  }, [meId, apply, resetLocal, t]);

  useEffect(() => {
    cycleRef.current = cycle;
  }, [cycle]);

  // Sign-in: load where this browser left off and sync right away.
  useEffect(() => {
    if (!meId) {
      stateRef.current = null;
      return;
    }
    const saved = loadSyncState();
    stateRef.current = saved;
    const id = setTimeout(() => {
      setLastSyncedAt(saved.userId === meId ? saved.lastSyncedAt : null);
      void cycle();
    }, 0);
    return () => clearTimeout(id);
  }, [meId, cycle]);

  // Local changes: sync shortly after they stop (or at most MAX_WAIT after the first).
  const firstChange = useRef<number | null>(null);
  useEffect(() => {
    if (!meId) return;
    firstChange.current ??= Date.now();
    const wait = Math.max(0, Math.min(DEBOUNCE, firstChange.current + MAX_WAIT - Date.now()));
    const id = setTimeout(() => {
      firstChange.current = null;
      void cycle();
    }, wait);
    return () => clearTimeout(id);
  }, [meId, data.conversations, data.projects, data.memories, data.settings, data.codeSessions, data.preferences, data.knowledge, cycle]);

  // Other devices' changes: poll while visible, and on coming back to the tab.
  useEffect(() => {
    if (!meId) return;
    const tick = () => {
      if (document.visibilityState === "visible") void cycle();
    };
    const id = setInterval(tick, POLL);
    window.addEventListener("focus", tick);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(id);
      window.removeEventListener("focus", tick);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [meId, cycle]);

  // Other devices' changes as they happen: the server says when the account was written to, and this pulls it then.
  const providersRef = useRef(onProvidersChanged);
  useEffect(() => {
    providersRef.current = onProvidersChanged;
  });
  useEffect(() => {
    if (!meId || typeof EventSource === "undefined") return;
    const events = new EventSource("/api/sync/events");
    events.onmessage = (m) => {
      let e: { type?: unknown; rev?: unknown };
      try {
        e = JSON.parse(String(m.data)) as typeof e;
      } catch {
        return;
      }
      // Our own push comes back too: nothing to pull when we already have that revision.
      if (e.type === "sync" && typeof e.rev === "number" && e.rev > (stateRef.current?.rev ?? 0)) void cycleRef.current();
      if (e.type === "providers") providersRef.current?.();
    };
    // Reconnected after a drop: anything written meanwhile is pulled now (the first open follows sign-in's own sync).
    let opened = false;
    events.onopen = () => {
      if (opened) void cycleRef.current();
      opened = true;
    };
    return () => events.close();
  }, [meId]);

  const syncNow = useCallback(() => cycle(), [cycle]);
  return { status: meId ? status : "off", lastSyncedAt, error, tooBig, usage, syncNow };
}
