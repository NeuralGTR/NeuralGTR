/**
 * The **Cloud** choice in a Code session's message box (docs/product/cloud-coding.md#sessions-on-the-cloud-computer;
 * web/AGENTS.md#lifecycles-are-state-machines): the notice with the provider, the repository and commit, the time
 * limit and Stop and delete, then the start. The driver is components/code/cloud-session.tsx; the run itself is the
 * desktop app's main process's (lib/cloud/session-machine.ts). Each opening is a new attempt.
 */

export interface SourceInfo {
  repo: string;
  commit: string;
  /** Whether the commit is on a branch of the remote this checkout knows of: only then can the sandbox clone it. */
  pushed: boolean;
}

export type ChoiceState =
  | { status: "closed"; attempt: number }
  /** The notice is open, reading the project's remote and commit. */
  | { status: "loading"; attempt: number }
  /** The notice, filled in from the project (or empty when it has no public remote); `error` from a start that failed. */
  | { status: "notice"; attempt: number; source: SourceInfo | null; error: string | null }
  | { status: "starting"; attempt: number; source: SourceInfo | null };

export type ChoiceEvent =
  | { type: "open" }
  | { type: "loaded"; attempt: number; source: SourceInfo | null }
  | { type: "start"; repo: string; commit: string }
  | { type: "started"; attempt: number }
  | { type: "start-failed"; attempt: number; error: string }
  | { type: "close" };

export type ChoiceEffect =
  | { type: "load"; attempt: number }
  /** Ask the main process for the run, then mark the session as a cloud one. */
  | { type: "start"; attempt: number; repo: string; commit: string };

export function transition(s: ChoiceState, ev: ChoiceEvent): { state: ChoiceState; effects: ChoiceEffect[] } {
  const same = { state: s, effects: [] as ChoiceEffect[] };
  switch (ev.type) {
    case "open": {
      if (s.status !== "closed") return same;
      const attempt = s.attempt + 1;
      return { state: { status: "loading", attempt }, effects: [{ type: "load", attempt }] };
    }
    case "loaded":
      if (s.status !== "loading" || s.attempt !== ev.attempt) return same;
      return { state: { status: "notice", attempt: s.attempt, source: ev.source, error: null }, effects: [] };
    case "start":
      // Claimed here, before any await: a second click finds it starting.
      if (s.status !== "notice") return same;
      return { state: { status: "starting", attempt: s.attempt, source: s.source }, effects: [{ type: "start", attempt: s.attempt, repo: ev.repo, commit: ev.commit }] };
    case "started":
      if (s.status !== "starting" || s.attempt !== ev.attempt) return same;
      return { state: { status: "closed", attempt: s.attempt }, effects: [] };
    case "start-failed":
      if (s.status !== "starting" || s.attempt !== ev.attempt) return same;
      return { state: { status: "notice", attempt: s.attempt, source: s.source, error: ev.error }, effects: [] };
    case "close":
      // A start already asked for goes on (the main process has it); only the notice closes.
      if (s.status === "closed" || s.status === "starting") return same;
      return { state: { status: "closed", attempt: s.attempt }, effects: [] };
  }
}

/** Whether the notice shows. */
export const noticeOpen = (s: ChoiceState) => s.status !== "closed";
/** Whether Start can be pressed. */
export const canStartChoice = (s: ChoiceState) => s.status === "notice";
