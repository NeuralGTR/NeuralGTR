"use client";

import { useCallback, useEffect, useReducer, useRef, type Dispatch, type RefObject, type SetStateAction } from "react";

import { fetchSchedules } from "@/lib/schedules/client";
import { mergeRuns } from "@/lib/schedules/merge";
import { initialSchedules, transition, type SchedulesState } from "@/lib/schedules/schedules-machine";
import type { Conversation } from "@/types/chat";

/** Where this browser has picked runs up to, per account (no content). */
const CURSOR_KEY = "neuralgtr.schedules.v1";
const POLL_MS = 60_000;

function loadCursor(meId: string): number {
  try {
    return Number((JSON.parse(localStorage.getItem(CURSOR_KEY) ?? "{}") as Record<string, unknown>)[meId]) || 0;
  } catch {
    return 0;
  }
}

function saveCursor(meId: string, at: number) {
  try {
    const all = JSON.parse(localStorage.getItem(CURSOR_KEY) ?? "{}") as Record<string, number>;
    localStorage.setItem(CURSOR_KEY, JSON.stringify({ ...all, [meId]: at }));
  } catch {}
}

interface Options {
  meId: string | null;
  setConversations: Dispatch<SetStateAction<Conversation[]>>;
  /** Chats with a reply running: runs for them wait for the next pull. */
  replyingRef: RefObject<ReadonlySet<string>>;
}

export interface Schedules {
  state: SchedulesState;
  /** Loads the list again and picks up new runs (after a change, or "Run now"). */
  refresh: () => void;
}

/**
 * Scheduled chats in the browser (docs/product/web.md#scheduled-chats): the account's schedules, and the replies they
 * made on the server, added to their chats (`mergeRuns`) from where this browser left off. Pulls when signed in, every
 * minute while the tab is visible, and when it gets focus; account sync then carries the chats to other devices.
 */
export function useSchedules({ meId, setConversations, replyingRef }: Options): Schedules {
  const [state, dispatch] = useReducer(transition, initialSchedules);
  const attempt = useRef(0);

  const refresh = useCallback(() => {
    if (!meId) return;
    const id = ++attempt.current;
    dispatch({ type: "load", attempt: id });
    const since = loadCursor(meId);
    fetchSchedules(since).then(
      (list) => {
        if (!list) return dispatch({ type: "unavailable", attempt: id });
        dispatch({
          type: "loaded",
          attempt: id,
          schedules: list.schedules,
          limits: list.limits,
        });
        if (!list.runs.length) return;
        const titles = new Map(list.schedules.map((s) => [s.id, s.title]));
        let deferred: number | null = null;
        setConversations((prev) => {
          const merged = mergeRuns(prev, list.runs, titles, replyingRef.current ?? new Set());
          deferred = merged.deferred.length ? Math.min(...merged.deferred.map((r) => r.at)) : null;
          return merged.list;
        });
        // Up to the newest run, or the first one held back (it comes again next time; the rest are skipped by id).
        saveCursor(meId, deferred ?? Math.max(since, ...list.runs.map((r) => r.at)));
      },
      (e: unknown) =>
        dispatch({
          type: "failed",
          attempt: id,
          error: e instanceof Error ? e.message : String(e),
        }),
    );
  }, [meId, setConversations, replyingRef]);

  useEffect(() => {
    if (!meId) {
      dispatch({ type: "signedOut" });
      return;
    }
    refresh();
    const tick = () => {
      if (document.visibilityState === "visible") refresh();
    };
    const timer = setInterval(tick, POLL_MS);
    window.addEventListener("focus", tick);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", tick);
    };
  }, [meId, refresh]);

  return { state, refresh };
}
