/**
 * **Set it up** on Settings → Models → On this computer (docs/product/local-models.md#best-setup-for-this-computer): the
 * best recommended model for this computer, with the faster GPU engine first when this computer would get one, downloaded,
 * started and its speed checked, in one click. A pure machine (web/AGENTS.md#lifecycles-are-state-machines); the card in
 * components/chat/local-setup-card.tsx drives it, and the desktop app does each step.
 */

import type { GpuEngineName, LocalStatus, Suggestion } from "./local-models";

/** What setting up would do here: the model, and the engine to get first, if any. */
export interface SetupPlan {
  /** "first" when there is no model to chat with yet; "better" when a recommended one beats every model here. */
  kind: "first" | "better";
  model: Suggestion;
  engine: GpuEngineName | null;
}

/**
 * The plan for this computer, or null when there is nothing to set up (a model here already is the best that fits) or it
 * can't run now (no llama-server, a download running). A better model the user said Not now to isn't offered again.
 */
export function setupPlan(status: LocalStatus | null, dismissed: readonly string[] = []): SetupPlan | null {
  if (!status?.server || status.download.status === "preparing" || status.download.status === "downloading") return null;
  const chat = status.models.filter((m) => m.jobs.includes("chat"));
  const better = status.better && !dismissed.includes(status.better.repo) ? status.better : null;
  const model = chat.length ? better : status.suggestions.find((s) => s.top);
  if (!model) return null;
  const offer = status.engines?.offer.engine ?? null;
  const engine = offer && status.engines?.engines.some((e) => e.name === offer && (!e.installed || e.outdated)) ? offer : null;
  return { kind: chat.length ? "better" : "first", model, engine };
}

export type SetupStep = "engine" | "download" | "start" | "speed";

export type SetupState =
  | { status: "idle" }
  | { status: "working"; attempt: number; model: Suggestion; engine: GpuEngineName | null; step: SetupStep }
  | { status: "done"; attempt: number; model: Suggestion; speed: { read: number; write: number } | null }
  | { status: "failed"; attempt: number; model: Suggestion; step: SetupStep; error: string };

export type SetupEvent =
  | { type: "start"; attempt: number; plan: SetupPlan }
  | { type: "step"; attempt: number; step: SetupStep }
  | { type: "done"; attempt: number; speed: { read: number; write: number } | null }
  | { type: "failed"; attempt: number; error: string }
  /** The download was cancelled (from the download panel): nothing to show. */
  | { type: "cancelled"; attempt: number }
  | { type: "dismiss" };

export const SETUP_IDLE: SetupState = { status: "idle" };

export function transition(s: SetupState, e: SetupEvent): SetupState {
  const current = s.status === "working" && "attempt" in e && e.attempt === s.attempt;
  switch (e.type) {
    case "start":
      return s.status === "working" ? s : { status: "working", attempt: e.attempt, model: e.plan.model, engine: e.plan.engine, step: e.plan.engine ? "engine" : "download" };
    case "step":
      return current && s.status === "working" ? { ...s, step: e.step } : s;
    case "done":
      return current ? { status: "done", attempt: e.attempt, model: s.model, speed: e.speed } : s;
    case "failed":
      return current && s.status === "working" ? { status: "failed", attempt: e.attempt, model: s.model, step: s.step, error: e.error } : s;
    case "cancelled":
      return current ? SETUP_IDLE : s;
    case "dismiss":
      return s.status === "done" || s.status === "failed" ? SETUP_IDLE : s;
  }
}
