"use client";

import { useReducer, useRef, useState } from "react";

import { desktopCall } from "@/lib/desktop/desktop-bridge";
import { startLocalModel, type LocalStatus } from "@/lib/models/local-models";
import { SETUP_IDLE, setupPlan, transition } from "@/lib/models/local-setup-machine";

/** Better models the user said Not now to, by repository, kept in this browser. */
const DISMISSED_KEY = "neuralgtr-local-setup-dismissed";
function readDismissed(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Drives **Set it up** (lib/models/local-setup-machine.ts) for the card in Settings and for the native app: what would be
 * set up here, how far it is, and the steps one after the other.
 */
export function useLocalSetup(status: LocalStatus | null) {
  const [state, dispatch] = useReducer(transition, SETUP_IDLE);
  const [dismissed, setDismissed] = useState(readDismissed);
  const attempts = useRef(0);
  const plan = setupPlan(status, dismissed);

  const run = async () => {
    if (!plan || state.status === "working") return;
    const p = plan;
    const attempt = ++attempts.current;
    dispatch({ type: "start", attempt, plan: p });
    try {
      if (p.engine) {
        const s = await desktopCall<LocalStatus>("local-models:install-engine", { name: p.engine });
        // An engine that couldn't use the GPU is no reason to stop: the model runs on the bundled one.
        if (s.download.status === "failed") await desktopCall("local-models:dismiss");
      }
      dispatch({ type: "step", attempt, step: "download" });
      const { id } = await desktopCall<{ id: string | null }>("local-models:download", { repo: p.model.repo });
      if (!id) {
        const s = await desktopCall<LocalStatus>("local-models:status");
        return dispatch(s.download.status === "failed" ? { type: "failed", attempt, error: s.download.error } : { type: "cancelled", attempt });
      }
      dispatch({ type: "step", attempt, step: "start" });
      await startLocalModel(id);
      dispatch({ type: "step", attempt, step: "speed" });
      const s = await desktopCall<LocalStatus>("local-models:speed", { id });
      const speed = s.models.find((m) => m.id === id)?.speed;
      dispatch({ type: "done", attempt, speed: speed ? { read: speed.read, write: speed.write } : null });
    } catch (e) {
      dispatch({ type: "failed", attempt, error: message(e) });
    }
  };

  const notNow = () => {
    if (!plan) return;
    const next = [...dismissed, plan.model.repo].slice(-50);
    setDismissed(next);
    try {
      localStorage.setItem(DISMISSED_KEY, JSON.stringify(next));
    } catch {
      // Storage off: it is offered again next time.
    }
  };

  return { state, plan, run, notNow, dismiss: () => dispatch({ type: "dismiss" }) };
}
