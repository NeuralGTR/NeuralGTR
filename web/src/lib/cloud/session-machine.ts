/**
 * The lifecycle of one Code session's cloud computer (docs/product/cloud-coding.md#sessions-on-the-cloud-computer;
 * web/AGENTS.md#lifecycles-are-state-machines). The driver is lib/cloud/cloud-sessions.ts, which the desktop app's main
 * process runs: it holds the link's key, asks the broker for the run and sends the session's tool calls. Each start is a
 * new attempt; results of an older one are ignored.
 */

import type { RunInfo } from "./cloud-machine";
import type { LinkState } from "./link";

export interface Source {
  repo: string;
  commit: string;
}

/** Why a session's cloud computer isn't there any more. */
export type EndReason = "stopped" | "expired" | "failed" | "refused";

export type CloudSessionState =
  /** Asking the broker for the run; the link waits for its worker. */
  | { status: "starting"; attempt: number; source: Source }
  | { status: "live"; attempt: number; source: Source; run: RunInfo; link: LinkState }
  /** Stop and delete asked (or the run expired, or its worker wasn't the run's); the provider's confirmation is awaited. */
  | { status: "stopping"; attempt: number; source: Source; runId: string; why: EndReason }
  /**
   * Gone: `cleaned` once the provider confirmed the deletion, `runId` when a run was made (so a deletion that wasn't
   * confirmed can be asked again), `error` the words for a start or stop that failed.
   */
  | { status: "ended"; attempt: number; source: Source; why: EndReason; runId: string | null; cleaned: boolean; error: string | null };

export type CloudSessionEvent =
  | { type: "start"; source: Source }
  | { type: "started"; attempt: number; run: RunInfo }
  | { type: "start-failed"; attempt: number; error: string }
  | { type: "link"; attempt: number; state: LinkState }
  /** Its 30 minutes are over: the provider ends it on its own; the broker is asked to confirm. */
  | { type: "expired"; attempt: number }
  | { type: "stop" }
  | { type: "stopped"; attempt: number; run: RunInfo }
  | { type: "stop-failed"; attempt: number; error: string };

export type CloudSessionEffect =
  /** Open a link (a fresh pairing) and ask the broker for a run with its offer. */
  | { type: "start"; attempt: number; source: Source }
  /** Forget this attempt's side of the link: its key, its relay stream, waiting calls. */
  | { type: "close-link"; attempt: number }
  | { type: "stop"; attempt: number; runId: string };

type Result = { state: CloudSessionState | null; effects: CloudSessionEffect[] };

/** The next state of a session's cloud computer; `null` is a session that never had one. */
export function transition(s: CloudSessionState | null, ev: CloudSessionEvent): Result {
  const same: Result = { state: s, effects: [] };
  switch (ev.type) {
    case "start": {
      // A new run only when there's none: never two for one session, and a stop is seen through first.
      if (s && s.status !== "ended") return same;
      const attempt = (s?.attempt ?? 0) + 1;
      return { state: { status: "starting", attempt, source: ev.source }, effects: [{ type: "start", attempt, source: ev.source }] };
    }
    case "started":
      if (s?.status !== "starting" || s.attempt !== ev.attempt) return same;
      return { state: { status: "live", attempt: s.attempt, source: s.source, run: ev.run, link: "waiting" }, effects: [] };
    case "start-failed":
      if (s?.status !== "starting" || s.attempt !== ev.attempt) return same;
      return {
        state: { status: "ended", attempt: s.attempt, source: s.source, why: "failed", runId: null, cleaned: true, error: ev.error },
        effects: [{ type: "close-link", attempt: s.attempt }],
      };
    case "link":
      if (s?.status !== "live" || s.attempt !== ev.attempt || s.link === ev.state) return same;
      // A worker that isn't the run's: nothing more is sent to it, and the sandbox is deleted.
      if (ev.state === "refused") return stopping(s, "refused");
      return { state: { ...s, link: ev.state }, effects: [] };
    case "expired":
      if (s?.status !== "live" || s.attempt !== ev.attempt) return same;
      return stopping(s, "expired");
    case "stop":
      if (s?.status === "live") return stopping(s, "stopped");
      // A deletion that wasn't confirmed is asked again.
      if (s?.status === "ended" && s.runId && !s.cleaned) {
        const attempt = s.attempt + 1;
        return { state: { status: "stopping", attempt, source: s.source, runId: s.runId, why: s.why }, effects: [{ type: "stop", attempt, runId: s.runId }] };
      }
      return same;
    case "stopped":
      if (s?.status !== "stopping" || s.attempt !== ev.attempt) return same;
      return { state: ended(s, ev.run.cleanedAt !== null, null), effects: [] };
    case "stop-failed":
      if (s?.status !== "stopping" || s.attempt !== ev.attempt) return same;
      return { state: ended(s, false, ev.error), effects: [] };
  }
}

function stopping(s: Extract<CloudSessionState, { status: "live" }>, why: EndReason): Result {
  return {
    state: { status: "stopping", attempt: s.attempt, source: s.source, runId: s.run.id, why },
    effects: [
      { type: "close-link", attempt: s.attempt },
      { type: "stop", attempt: s.attempt, runId: s.run.id },
    ],
  };
}

function ended(s: Extract<CloudSessionState, { status: "stopping" }>, cleaned: boolean, error: string | null): CloudSessionState {
  return { status: "ended", attempt: s.attempt, source: s.source, why: s.why, runId: s.runId, cleaned, error };
}

// ---- selectors ----

/** Whether the session offers Stop and delete: a live run, or one whose deletion wasn't confirmed. */
export const canStop = (s: CloudSessionState | null): boolean => s?.status === "live" || (s?.status === "ended" && !!s.runId && !s.cleaned);
/** Whether a new run can be started for the session. */
export const canStart = (s: CloudSessionState | null): boolean => !s || s.status === "ended";
