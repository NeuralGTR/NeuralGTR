/**
 * The **New cloud computer** screen's lifecycle (docs/product/cloud-coding.md#what-you-see; web/AGENTS.md#lifecycles-are-state-machines).
 * The driver is components/code/cloud-computer.tsx: it loads what the server offers, opens the link (lib/cloud/link.ts),
 * calls the broker and runs the tools. Each start is a new attempt; results of an older one are ignored.
 */

import type { LinkState } from "./link";
import type { WorkerTool } from "./worker-tools";

/** A run as the broker reports it (lib/server/cloud/broker.ts `CloudRun`). */
export interface RunInfo {
  id: string;
  state: "starting" | "running" | "stopping" | "ended";
  createdAt: number;
  expiresAt: number;
  chargedMicros: number | null;
  cleanedAt: number | null;
}

export interface Copy {
  repo: string;
  commit: string;
}

export type ToolOutcome = { tool: WorkerTool; ok: true; output: string; cut: boolean } | { tool: WorkerTool; ok: false; error: string };

export type CloudState =
  | { status: "loading" }
  /** Nothing to show here: the server doesn't offer it. */
  | { status: "off" }
  /** Offered, but this server can't start one now (no provider, no relay). */
  | { status: "unavailable"; reason: "provider" | "relay" }
  /** `open`: a run from before (another tab, a reload) whose cleanup isn't confirmed; it can only be stopped. */
  | { status: "idle"; attempt: number; provider: string; minutes: number; open: RunInfo | null; error: string | null }
  | { status: "starting"; attempt: number; provider: string; minutes: number; copy: Copy }
  | {
      status: "live";
      attempt: number;
      provider: string;
      minutes: number;
      copy: Copy;
      run: RunInfo;
      link: LinkState;
      /** The call running now (one at a time), and the last one's outcome. */
      calling: { id: number; tool: WorkerTool } | null;
      last: ToolOutcome | null;
    }
  | { status: "stopping"; attempt: number; provider: string; minutes: number; runId: string }
  | { status: "stopped"; attempt: number; provider: string; minutes: number; run: RunInfo | null; error: string | null };

export type CloudEvent =
  | { type: "loaded"; provider: string | null; relay: boolean; minutes: number; runs: RunInfo[] }
  | { type: "not-offered" }
  | { type: "load-failed"; error: string }
  | { type: "start"; copy: Copy }
  | { type: "started"; attempt: number; run: RunInfo }
  | { type: "start-failed"; attempt: number; error: string }
  | { type: "link"; attempt: number; state: LinkState }
  | { type: "call"; id: number; tool: WorkerTool }
  | { type: "called"; attempt: number; id: number; outcome: ToolOutcome }
  /** Stop the live run, or the one left open from before. */
  | { type: "stop" }
  | { type: "stopped"; attempt: number; run: RunInfo }
  | { type: "stop-failed"; attempt: number; error: string }
  /** Back to the form after a run ended. */
  | { type: "again" };

export type CloudEffect =
  | { type: "start"; attempt: number; copy: Copy }
  | { type: "call"; attempt: number; id: number; tool: WorkerTool }
  | { type: "stop"; attempt: number; runId: string }
  /** Forget this attempt's side of the link: its key, its relay stream, waiting calls. */
  | { type: "close-link"; attempt: number };

const open = (runs: RunInfo[]) => runs.find((r) => r.cleanedAt === null) ?? null;

export function transition(s: CloudState, ev: CloudEvent): { state: CloudState; effects: CloudEffect[] } {
  const same = { state: s, effects: [] as CloudEffect[] };
  switch (ev.type) {
    case "loaded":
      if (s.status !== "loading" && s.status !== "unavailable") return same;
      if (!ev.provider) return { state: { status: "unavailable", reason: "provider" }, effects: [] };
      if (!ev.relay) return { state: { status: "unavailable", reason: "relay" }, effects: [] };
      return { state: { status: "idle", attempt: 0, provider: ev.provider, minutes: ev.minutes, open: open(ev.runs), error: null }, effects: [] };
    case "not-offered":
      return s.status === "loading" ? { state: { status: "off" }, effects: [] } : same;
    case "load-failed":
      return s.status === "loading" ? { state: { status: "unavailable", reason: "provider" }, effects: [] } : same;
    case "start": {
      // One run at a time; a run left open from before is stopped first.
      if (s.status !== "idle" || s.open) return same;
      const attempt = s.attempt + 1;
      return { state: { status: "starting", attempt, provider: s.provider, minutes: s.minutes, copy: ev.copy }, effects: [{ type: "start", attempt, copy: ev.copy }] };
    }
    case "started":
      if (s.status !== "starting" || s.attempt !== ev.attempt) return same;
      return { state: { ...s, status: "live", run: ev.run, link: "waiting", calling: null, last: null }, effects: [] };
    case "start-failed":
      if (s.status !== "starting" || s.attempt !== ev.attempt) return same;
      return {
        state: { status: "idle", attempt: s.attempt, provider: s.provider, minutes: s.minutes, open: null, error: ev.error },
        effects: [{ type: "close-link", attempt: s.attempt }],
      };
    case "link":
      if (s.status !== "live" || s.attempt !== ev.attempt || s.link === ev.state) return same;
      return { state: { ...s, link: ev.state }, effects: [] };
    case "call":
      if (s.status !== "live" || s.calling || s.link === "waiting" || s.link === "refused") return same;
      return { state: { ...s, calling: { id: ev.id, tool: ev.tool } }, effects: [{ type: "call", attempt: s.attempt, id: ev.id, tool: ev.tool }] };
    case "called":
      if (s.status !== "live" || s.attempt !== ev.attempt || s.calling?.id !== ev.id) return same;
      return { state: { ...s, calling: null, last: ev.outcome }, effects: [] };
    case "stop": {
      if (s.status === "live")
        return {
          state: { status: "stopping", attempt: s.attempt, provider: s.provider, minutes: s.minutes, runId: s.run.id },
          effects: [
            { type: "close-link", attempt: s.attempt },
            { type: "stop", attempt: s.attempt, runId: s.run.id },
          ],
        };
      if (s.status === "idle" && s.open) {
        const attempt = s.attempt + 1;
        return { state: { status: "stopping", attempt, provider: s.provider, minutes: s.minutes, runId: s.open.id }, effects: [{ type: "stop", attempt, runId: s.open.id }] };
      }
      return same;
    }
    case "stopped":
      if (s.status !== "stopping" || s.attempt !== ev.attempt) return same;
      return { state: { status: "stopped", attempt: s.attempt, provider: s.provider, minutes: s.minutes, run: ev.run, error: null }, effects: [] };
    case "stop-failed":
      if (s.status !== "stopping" || s.attempt !== ev.attempt) return same;
      return { state: { status: "stopped", attempt: s.attempt, provider: s.provider, minutes: s.minutes, run: null, error: ev.error }, effects: [] };
    case "again":
      // A stop that didn't reach the server leaves the run open: the form waits until the next load shows it gone.
      if (s.status !== "stopped") return same;
      return {
        state: { status: "idle", attempt: s.attempt, provider: s.provider, minutes: s.minutes, open: s.run?.cleanedAt === null ? s.run : null, error: null },
        effects: [],
      };
  }
}

// ---- selectors ----

/** Whether a tool can be run now. */
export const canCall = (s: CloudState) => s.status === "live" && !s.calling && (s.link === "connected" || s.link === "away");
/** Whether the screen offers Stop and delete. */
export const canStop = (s: CloudState) => s.status === "live" || (s.status === "idle" && !!s.open);
/** Whether the deletion is confirmed by the provider. */
export const deletionConfirmed = (s: CloudState) => s.status === "stopped" && !!s.run?.cleanedAt;
