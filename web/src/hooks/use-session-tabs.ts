"use client";

import { useEffect, useReducer, useState } from "react";

import { noTabs, transition, type SessionTabs, type TabsEvent } from "@/lib/agent/session-tabs";
import { saveTabs, windowStart } from "@/lib/desktop/app-windows";

/**
 * This window's session tabs (lib/agent/session-tabs.ts): restored from the main process, which is told of every change
 * and keeps them with the window. `sessions` is null until the list is loaded. `first`: a window that never had tabs,
 * so the workspace may open one itself. With `kept` off (Code of a paired computer) nothing is restored or saved.
 */
export function useSessionTabs(kept: boolean, sessions: Record<string, unknown> | null): { state: SessionTabs; send: (ev: TabsEvent) => void; first: boolean } {
  const [state, send] = useReducer(transition, undefined, noTabs);
  const [first, setFirst] = useState(false);
  useEffect(() => {
    let left = false;
    void (kept ? windowStart() : Promise.resolve(null)).then((s) => {
      if (left) return;
      setFirst(!s?.tabs);
      send({ type: "restored", tabs: s?.tabs ?? [], active: s?.active ?? null });
    });
    return () => {
      left = true;
    };
  }, [kept]);
  const { status, tabs, active } = state;
  useEffect(() => {
    if (sessions) send({ type: "sessions", ids: new Set(Object.keys(sessions)) });
  }, [sessions, status]);
  useEffect(() => {
    // Not before the sessions are here: what is saved then is what they are pruned to.
    if (kept && status === "ready" && sessions) saveTabs(tabs, active);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a change to the sessions alone changes no tab
  }, [kept, status, tabs, active, !sessions]);
  return { state, send, first };
}
