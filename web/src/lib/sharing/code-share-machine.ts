import type { SharedCodeSession } from "./types";

/**
 * The **Share link** dialog of a Code session (docs/product/sharing.md#code-session-links), as a state machine
 * (web/AGENTS.md#lifecycles-are-state-machines): look up whether the session already has a link, then share it, update
 * what the link shows, replace the link or delete it. Each request carries an attempt id; a result for another attempt
 * (an earlier session, a closed dialog) is ignored.
 */

export type CodeShareAction = "share" | "new-link" | "delete";

export type CodeShareState =
  | { status: "closed" }
  | { status: "loading"; attempt: number; diffs: boolean }
  /** Looked up; `share` is the session's link, or null before it has one. */
  | { status: "ready"; share: SharedCodeSession | null; diffs: boolean; error: string | null }
  | { status: "working"; attempt: number; action: CodeShareAction; share: SharedCodeSession | null; diffs: boolean }
  | { status: "load-failed"; error: string; diffs: boolean };

export type CodeShareEvent =
  | { type: "open"; attempt: number }
  | { type: "close" }
  | { type: "loaded"; attempt: number; share: SharedCodeSession | null }
  | { type: "load-failed"; attempt: number; error: string }
  | { type: "set-diffs"; diffs: boolean }
  | { type: "start"; attempt: number; action: CodeShareAction }
  | { type: "done"; attempt: number; share: SharedCodeSession | null }
  | { type: "failed"; attempt: number; error: string };

export const initialCodeShare: CodeShareState = { status: "closed" };

export function transition(state: CodeShareState, event: CodeShareEvent): CodeShareState {
  switch (event.type) {
    case "open":
      return { status: "loading", attempt: event.attempt, diffs: false };
    case "close":
      return state.status === "closed" ? state : initialCodeShare;
    case "loaded":
      if (state.status !== "loading" || state.attempt !== event.attempt) return state;
      return { status: "ready", share: event.share, diffs: event.share?.diffs ?? false, error: null };
    case "load-failed":
      if (state.status !== "loading" || state.attempt !== event.attempt) return state;
      return { status: "load-failed", error: event.error, diffs: state.diffs };
    case "set-diffs":
      return state.status === "ready" ? { ...state, diffs: event.diffs } : state;
    case "start":
      // Claimed before the request goes, so a second click can't send it twice.
      if (state.status !== "ready") return state;
      if (event.action !== "share" && !state.share) return state;
      return { status: "working", attempt: event.attempt, action: event.action, share: state.share, diffs: state.diffs };
    case "done":
      if (state.status !== "working" || state.attempt !== event.attempt) return state;
      return { status: "ready", share: event.share, diffs: event.share?.diffs ?? state.diffs, error: null };
    case "failed":
      if (state.status !== "working" || state.attempt !== event.attempt) return state;
      return { status: "ready", share: state.share, diffs: state.diffs, error: event.error };
  }
}

/** The session's link, while there is one to show. */
export const shareOf = (s: CodeShareState): SharedCodeSession | null => (s.status === "ready" || s.status === "working" ? s.share : null);
export const isBusy = (s: CodeShareState) => s.status === "loading" || s.status === "working";
export const errorOf = (s: CodeShareState): string | null => (s.status === "ready" ? s.error : s.status === "load-failed" ? s.error : null);
/** The link's content is older than the session: **Update link** has something to send. */
export const isStale = (s: CodeShareState, sessionUpdatedAt: number) => {
  const share = shareOf(s);
  return !!share && share.status === "active" && (share.sessionUpdatedAt < sessionUpdatedAt || (s.status === "ready" && s.diffs !== share.diffs));
};
