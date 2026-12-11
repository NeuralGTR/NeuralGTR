"use client";

import { useCallback, useEffect, useReducer, useRef } from "react";

import { onHandoffRequest, type HandoffOutcome } from "@/lib/agent/handoff";
import { payloadOf, transition, type TerminalHandoffState } from "@/lib/agent/terminal-handoff-machine";

/** Leaving the hand-off can't hang the dialog. */
const MAKE_TIMEOUT_MS = 30_000;

/**
 * The driver of "Continue in Code" in a browser signed in to the account (lib/agent/terminal-handoff-machine.ts): takes
 * requests from the chat's menu and the model's continue_in_code calls, leaves the hand-off in the account
 * (POST /api/handoffs) and answers each request's caller once the command is shown or the dialog is closed.
 */
export function useTerminalHandoff(enabled: boolean) {
  const [state, dispatch] = useReducer(transition, { status: "idle" } as TerminalHandoffState);
  const callers = useRef(new Map<string, (o: HandoffOutcome) => void>());
  const attempts = useRef(0);
  const settle = (id: string, o: HandoffOutcome) => {
    callers.current.get(id)?.(o);
    callers.current.delete(id);
  };

  useEffect(() => {
    if (!enabled) return;
    const off = onHandoffRequest((req, done) => {
      for (const id of [...callers.current.keys()]) settle(id, { status: "cancelled" });
      callers.current.set(req.id, done);
      dispatch({ type: "open", req });
      return () => {
        callers.current.delete(req.id);
        dispatch({ type: "close", id: req.id });
      };
    });
    const pending = callers.current;
    return () => {
      off();
      for (const done of pending.values()) done({ status: "cancelled" });
      pending.clear();
    };
  }, [enabled]);

  const making = state.status === "making" ? state : null;
  useEffect(() => {
    if (!making) return;
    const { attempt } = making;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(new Error("timeout")), MAKE_TIMEOUT_MS);
    fetch("/api/handoffs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payloadOf(making)), signal: ctl.signal })
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as { code?: string; expiresAt?: number; error?: string };
        if (!res.ok || !data.code || !data.expiresAt) throw new Error(data.error || `HTTP ${res.status}`);
        dispatch({ type: "made", attempt, code: data.code, expiresAt: data.expiresAt });
        settle(making.req.id, { status: "command" });
      })
      .catch((e: unknown) => {
        if (ctl.signal.aborted && ctl.signal.reason?.message !== "timeout") return;
        dispatch({ type: "failed", attempt, error: ctl.signal.aborted ? "timeout" : e instanceof Error ? e.message : String(e) });
      })
      .finally(() => clearTimeout(timer));
    return () => {
      clearTimeout(timer);
      ctl.abort();
    };
    // Keyed on the attempt: an edit can't happen while making, and a new attempt is a new request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [making?.attempt]);

  const make = useCallback(() => dispatch({ type: "make", attempt: ++attempts.current }), []);

  const close = useCallback(() => {
    if (state.status === "idle") return;
    dispatch({ type: "close" });
    settle(state.req.id, { status: "cancelled" });
  }, [state]);

  return { state, dispatch, make, close };
}
