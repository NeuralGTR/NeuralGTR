"use client";

import { useEffect, useReducer } from "react";

import { noTabs, transition, type SessionTabs, type TabsEvent } from "@/lib/agent/session-tabs";

/** The sessions opened on this page (lib/agent/session-tabs.ts), the shown one among them. `sessions` is null until the list is loaded. */
export function useSessionTabs(sessions: Record<string, unknown> | null): { state: SessionTabs; send: (ev: TabsEvent) => void } {
  const [state, send] = useReducer(transition, undefined, () => transition(noTabs(), { type: "restored", tabs: [], active: null }));
  useEffect(() => {
    if (sessions) send({ type: "sessions", ids: new Set(Object.keys(sessions)) });
  }, [sessions]);
  return { state, send };
}
