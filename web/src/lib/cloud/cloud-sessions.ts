/**
 * The user's side of Code sessions on a cloud computer (docs/product/cloud-coding.md#sessions-on-the-cloud-computer):
 * the driver of lib/cloud/session-machine.ts for every session that has one. It makes each run's pairing offer, asks
 * the broker for the run, holds the link (its private key never leaves this object), and sends the session's tool calls
 * to the run's worker. The desktop app's main process runs it (desktop/src/code/cloud.ts), so neither the window nor the
 * agent host ever holds a key or listens on the relay as a computer. Isomorphic: no Electron, no DOM.
 */

import type { RelayLink, RelayOptions } from "@/lib/pairing/relay-client";

import type { RunInfo } from "./cloud-machine";
import { CloudCallError, openCloudLink, type CloudLink } from "./link";
import { COMMIT } from "./protocol";
import { isWorkerTool } from "./worker-tools";
import { canStop, transition, type CloudSessionEffect, type CloudSessionEvent, type CloudSessionState, type Source } from "./session-machine";

/** One request to the account's broker (`/api/cloud/runs`), with the account's session: its status and JSON body. */
export type BrokerRequest = (method: "GET" | "POST" | "DELETE", path: string, body?: unknown) => Promise<{ status: number; body: unknown }>;

export interface CloudSessionsOptions {
  /** The service's origin: the relay the link listens on, where the broker sends the worker too. */
  origin: () => string;
  request: BrokerRequest;
  connect: (o: RelayOptions) => RelayLink;
  /** A session's cloud computer changed (to tell the windows). */
  onChange: (session: string, state: CloudSessionState | null) => void;
}

/** A Code session's id as the agent host makes them (lib/agent/loop.ts newId): what the runs are keyed by. */
const SESSION_ID = /^[A-Za-z0-9_-]{1,80}$/;
export const isSessionId = (s: unknown): s is string => typeof s === "string" && SESSION_ID.test(s);

const errorOf = (body: unknown, fallback: string) => {
  const e = body && typeof body === "object" ? (body as { error?: unknown }).error : undefined;
  return typeof e === "string" && e ? e.slice(0, 500) : fallback;
};

export interface CloudSessions {
  /** Every session's cloud computer this process knows of. */
  list(): { session: string; state: CloudSessionState }[];
  get(session: string): CloudSessionState | null;
  /** Starts a run for the session; false when it has one already (or one being stopped). */
  start(session: string, source: Source): boolean;
  stop(session: string): void;
  /** One tool call on the session's cloud computer: its output, or a CloudCallError in plain words. */
  call(session: string, name: string, args: Record<string, unknown>): Promise<{ output: string; cut: boolean }>;
  /** Closes every link (the app quits). Runs keep going on the provider until their expiry or a stop. */
  close(): void;
}

export function cloudSessions(o: CloudSessionsOptions): CloudSessions {
  const states = new Map<string, CloudSessionState>();
  const links = new Map<string, CloudLink>();
  const expiries = new Map<string, ReturnType<typeof setTimeout>>();
  const key = (session: string, attempt: number) => `${session}#${attempt}`;

  function dispatch(session: string, ev: CloudSessionEvent): void {
    const before = states.get(session) ?? null;
    const r = transition(before, ev);
    if (r.state === before) return;
    if (r.state) states.set(session, r.state);
    else states.delete(session);
    // The run's own clock: when it's over, the session's computer is too.
    if (r.state?.status === "live" && before?.status !== "live") {
      const { attempt } = r.state;
      clearTimeout(expiries.get(session));
      expiries.set(session, setTimeout(() => dispatch(session, { type: "expired", attempt }), Math.max(0, r.state.run.expiresAt - Date.now())));
    } else if (r.state?.status !== "live") {
      clearTimeout(expiries.get(session));
      expiries.delete(session);
    }
    for (const e of r.effects) void run(session, e);
    o.onChange(session, r.state);
  }

  async function run(session: string, e: CloudSessionEffect): Promise<void> {
    if (e.type === "close-link") {
      links.get(key(session, e.attempt))?.close();
      links.delete(key(session, e.attempt));
      return;
    }
    if (e.type === "stop") {
      try {
        const r = await o.request("DELETE", `/api/cloud/runs?id=${encodeURIComponent(e.runId)}`);
        const v = r.body as { run?: RunInfo };
        if (r.status >= 400 || !v?.run) return dispatch(session, { type: "stop-failed", attempt: e.attempt, error: errorOf(r.body, "The cloud computer couldn't be stopped. Try Stop and delete again.") });
        dispatch(session, { type: "stopped", attempt: e.attempt, run: v.run });
      } catch {
        dispatch(session, { type: "stop-failed", attempt: e.attempt, error: "The service couldn't be reached to stop the cloud computer. Try Stop and delete again." });
      }
      return;
    }
    try {
      const link = await openCloudLink({ origin: o.origin(), connect: o.connect, onState: (state) => dispatch(session, { type: "link", attempt: e.attempt, state }) });
      links.set(key(session, e.attempt), link);
      const r = await o.request("POST", "/api/cloud/runs", { ...e.source, room: link.offer.room, key: link.offer.desktopKey, session: link.session });
      const v = r.body as { run?: RunInfo };
      if (r.status >= 400 || !v?.run) return dispatch(session, { type: "start-failed", attempt: e.attempt, error: errorOf(r.body, "The cloud computer couldn't be started.") });
      link.bind(v.run.id, e.source.commit);
      dispatch(session, { type: "started", attempt: e.attempt, run: v.run });
    } catch {
      dispatch(session, { type: "start-failed", attempt: e.attempt, error: "The service couldn't be reached to start the cloud computer." });
    }
  }

  return {
    list: () => [...states].map(([session, state]) => ({ session, state })),
    get: (session) => states.get(session) ?? null,
    start(session, source) {
      if (!isSessionId(session) || !COMMIT.test(source.commit) || typeof source.repo !== "string") return false;
      const before = states.get(session) ?? null;
      dispatch(session, { type: "start", source: { repo: source.repo, commit: source.commit } });
      return states.get(session) !== before && states.get(session)?.status === "starting";
    },
    stop(session) {
      if (canStop(states.get(session) ?? null)) dispatch(session, { type: "stop" });
    },
    async call(session, name, args) {
      const s = states.get(session) ?? null;
      if (s?.status !== "live") throw new CloudCallError(endedText(s));
      // The worker refuses anything off its list too; this says so without a round trip.
      if (!isWorkerTool(name)) throw new CloudCallError(`The cloud computer doesn't run ${name.slice(0, 60)}. It has the project's files, git and commands only.`);
      const link = links.get(key(session, s.attempt));
      if (!link) throw new CloudCallError(endedText(s));
      return link.call(name, args);
    },
    close() {
      for (const t of expiries.values()) clearTimeout(t);
      expiries.clear();
      for (const l of links.values()) l.close();
      links.clear();
    },
  };
}

/** What a tool call on a session whose cloud computer isn't live says, for the model. */
function endedText(s: CloudSessionState | null): string {
  if (!s) return "This session runs on a cloud computer, and none is running for it (the app may have restarted). Nothing runs on the user's computer instead. Tell the user to start a cloud computer for this session again.";
  if (s.status === "starting") return "The cloud computer is still starting. Try again in a moment.";
  if (s.status === "ended" && s.why === "expired") return "This session's cloud computer reached its time limit and was deleted with its changes. Nothing runs on the user's computer instead. Tell the user to start a new one if there is more to do.";
  return "This session's cloud computer was stopped and deleted with its changes. Nothing runs on the user's computer instead. Tell the user to start a new one if there is more to do.";
}
