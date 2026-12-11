/**
 * "Continue in Code" outside the desktop app (docs/product/web.md#continue-in-code): the user checks the goal, the app
 * leaves the session's first message in the account under a short code, and the dialog shows the `ngtr --from-chat`
 * command to run in the project's folder. Pure, so it is tested; hooks/use-terminal-handoff.ts drives it.
 */

import { defaultGoal, handoffCommand, handoffMessage, type HandoffPayload, type HandoffRequest } from "./handoff";

interface Form {
  req: HandoffRequest;
  goal: string;
  include: boolean;
}

export type TerminalHandoffState =
  | { status: "idle" }
  | ({ status: "open"; error: string | null } & Form)
  /** The hand-off is on its way to the account; `attempt` tells its answer from an older one's. */
  | ({ status: "making"; attempt: number } & Form)
  | { status: "ready"; req: HandoffRequest; command: string; expiresAt: number };

export type TerminalHandoffEvent =
  | { type: "open"; req: HandoffRequest }
  | { type: "edit"; goal: string }
  | { type: "include"; on: boolean }
  | { type: "make"; attempt: number }
  | { type: "made"; attempt: number; code: string; expiresAt: number }
  | { type: "failed"; attempt: number; error: string }
  /** The user closed it, or (with `id`) the reply that asked for it stopped. */
  | { type: "close"; id?: string };

export function transition(s: TerminalHandoffState, ev: TerminalHandoffEvent): TerminalHandoffState {
  switch (ev.type) {
    case "open":
      return { status: "open", req: ev.req, goal: ev.req.goal.trim() || defaultGoal(ev.req.chat), include: true, error: null };
    case "edit":
      return s.status === "open" ? { ...s, goal: ev.goal } : s;
    case "include":
      return s.status === "open" ? { ...s, include: ev.on } : s;
    case "make":
      return s.status === "open" && s.goal.trim() ? { status: "making", req: s.req, goal: s.goal, include: s.include, attempt: ev.attempt } : s;
    case "made":
      return s.status === "making" && s.attempt === ev.attempt ? { status: "ready", req: s.req, command: handoffCommand(ev.code), expiresAt: ev.expiresAt } : s;
    case "failed":
      return s.status === "making" && s.attempt === ev.attempt ? { status: "open", req: s.req, goal: s.goal, include: s.include, error: ev.error } : s;
    case "close":
      if (s.status === "idle" || (ev.id !== undefined && s.req.id !== ev.id)) return s;
      return { status: "idle" };
  }
}

/** What goes to the account: the session's first message and its files (a video stays in the browser it was added in). */
export function payloadOf(s: Extract<TerminalHandoffState, { status: "making" }>): HandoffPayload {
  const { text, attachments } = handoffMessage(s.goal, s.req.chat, s.include);
  return { title: s.req.chat.title, text, attachments: attachments.filter((a) => a.kind !== "video") };
}

/** Selectors for the dialog. */
export const canMake = (s: TerminalHandoffState) => s.status === "open" && !!s.goal.trim();
export const terminalHandoffBusy = (s: TerminalHandoffState) => s.status === "making";
export const terminalHandoffError = (s: TerminalHandoffState) => (s.status === "open" ? s.error : null);
