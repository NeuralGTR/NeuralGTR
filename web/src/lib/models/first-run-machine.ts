import type { FirstRun } from "./local-models";

/**
 * The desktop app's first-run **On this computer** (docs/product/desktop.md#first-run), as a state machine (web/AGENTS.md):
 * one click gets the best model for this computer (or starts one already here) while the welcome stays open with its
 * progress, then the welcome closes into a chat with that model. A failure stays on the card, and a click tries again.
 * The download's own progress is the main process's download state (local-download-machine.ts), read beside this.
 */
export type FirstRunState =
  | { status: "idle" }
  | { status: "working"; attempt: number; pick: FirstRun }
  | { status: "failed"; attempt: number; error: string };

export type FirstRunEvent =
  | { type: "start"; attempt: number; pick: FirstRun }
  | { type: "done"; attempt: number }
  | { type: "failed"; attempt: number; error: string };

export const FIRST_RUN_IDLE: FirstRunState = { status: "idle" };

export function firstRunTransition(s: FirstRunState, e: FirstRunEvent): FirstRunState {
  switch (e.type) {
    case "start":
      return s.status === "working" ? s : { status: "working", attempt: e.attempt, pick: e.pick };
    case "done":
      return s.status === "working" && s.attempt === e.attempt ? FIRST_RUN_IDLE : s;
    case "failed":
      return s.status === "working" && s.attempt === e.attempt ? { status: "failed", attempt: e.attempt, error: e.error } : s;
  }
}

export const firstRunBusy = (s: FirstRunState) => s.status === "working";
export const firstRunError = (s: FirstRunState) => (s.status === "failed" ? s.error : null);
