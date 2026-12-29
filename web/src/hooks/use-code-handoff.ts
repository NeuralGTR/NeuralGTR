"use client";

import { useCallback, useEffect, useReducer, useRef } from "react";

import { onHandoffRequest, type HandoffOutcome } from "@/lib/agent/handoff";
import { startOf, transition, type HandoffState } from "@/lib/agent/handoff-machine";
import { codeCall, type CodeProject } from "@/lib/desktop/desktop-bridge";
import type { Attachment } from "@/types/chat";

/** What the shell does once the user starts: a new Code session in `project` whose first message is `text`. */
export interface HandoffStart {
  key: string;
  projectId: string;
  text: string;
  attachments: Attachment[];
}

/** A request can't wait for the project list forever. */
const LOAD_TIMEOUT_MS = 15_000;

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * The driver of the "Continue in Code" dialog (lib/agent/handoff-machine.ts): takes requests from the chat's menu and
 * the model's continue_in_code calls (lib/agent/handoff.ts), reads the projects, runs the folder picker, and answers
 * each request's caller once it is started or closed.
 */
export function useCodeHandoff(enabled: boolean, onStart: (s: HandoffStart) => void) {
  const [state, dispatch] = useReducer(transition, { status: "idle" } as HandoffState);
  // Each open request's caller, told how it ended.
  const callers = useRef(new Map<string, (o: HandoffOutcome) => void>());
  const settle = (id: string, o: HandoffOutcome) => {
    callers.current.get(id)?.(o);
    callers.current.delete(id);
  };

  useEffect(() => {
    if (!enabled) return;
    const off = onHandoffRequest((req, done) => {
      // A newer request replaces the open one.
      for (const id of [...callers.current.keys()]) settle(id, { status: "cancelled" });
      callers.current.set(req.id, done);
      dispatch({ type: "open", req });
      return () => {
        callers.current.delete(req.id);
        dispatch({ type: "cancel", id: req.id });
      };
    });
    const pending = callers.current;
    return () => {
      off();
      for (const done of pending.values()) done({ status: "cancelled" });
      pending.clear();
    };
  }, [enabled]);

  const loadingId = state.status === "loading" ? state.req.id : null;
  useEffect(() => {
    if (!loadingId) return;
    const timer = setTimeout(() => dispatch({ type: "failed", id: loadingId, error: "timeout" }), LOAD_TIMEOUT_MS);
    codeCall<CodeProject[]>("code:projects").then(
      (projects) => dispatch({ type: "loaded", id: loadingId, projects }),
      (e: unknown) => dispatch({ type: "failed", id: loadingId, error: message(e) }),
    ).finally(() => clearTimeout(timer));
    return () => clearTimeout(timer);
  }, [loadingId]);

  const addingId = state.status === "adding" ? state.req.id : null;
  useEffect(() => {
    if (!addingId) return;
    codeCall<CodeProject | null>("code:add-project").then(
      (project) => dispatch({ type: "added", id: addingId, project }),
      (e: unknown) => dispatch({ type: "failed", id: addingId, error: message(e) }),
    );
  }, [addingId]);

  const start = useCallback(() => {
    const go = startOf(state);
    if (!go) return;
    dispatch({ type: "start" });
    settle(go.req.id, { status: "started", project: go.project.name });
    onStart({ key: go.req.id, projectId: go.project.id, text: go.text, attachments: go.attachments });
  }, [state, onStart]);

  const cancel = useCallback(() => {
    if (state.status === "idle") return;
    dispatch({ type: "cancel" });
    settle(state.req.id, { status: "cancelled" });
  }, [state]);

  return { state, dispatch, start, cancel };
}
