/**
 * The /link page's lifecycle (docs/product/desktop.md#signing-in; web/AGENTS.md#lifecycles-are-state-machines): read the
 * code the desktop app opened the page with, look it up (signing in first if needed), let the person approve or turn
 * it down, then say what happened. Pure; components/account/link-desktop.tsx is the driver.
 */

export interface LinkInfo {
  code: string;
  name: string;
  createdAt: number;
}

export type LinkState =
  | { status: "loading"; attempt: number }
  /** Not signed in: the page sends the person to sign-in and back. */
  | { status: "sign-in" }
  | { status: "ask"; info: LinkInfo; error: string | null }
  | { status: "deciding"; info: LinkInfo; approve: boolean }
  | { status: "done"; approved: boolean; name: string }
  | { status: "failed"; error: string };

export type LinkEvent =
  | { type: "loaded"; attempt: number; info: LinkInfo }
  | { type: "load-failed"; attempt: number; error: string; signIn: boolean }
  | { type: "decide"; approve: boolean }
  | { type: "decided" }
  | { type: "decide-failed"; error: string; gone: boolean };

export const startLink = (): LinkState => ({ status: "loading", attempt: 1 });

export function transition(s: LinkState, ev: LinkEvent): LinkState {
  switch (ev.type) {
    case "loaded":
      return s.status === "loading" && s.attempt === ev.attempt ? { status: "ask", info: ev.info, error: null } : s;
    case "load-failed":
      if (s.status !== "loading" || s.attempt !== ev.attempt) return s;
      return ev.signIn ? { status: "sign-in" } : { status: "failed", error: ev.error };
    case "decide":
      // Claimed here, before the request: a second click finds "deciding" and does nothing.
      return s.status === "ask" ? { status: "deciding", info: s.info, approve: ev.approve } : s;
    case "decided":
      return s.status === "deciding" ? { status: "done", approved: s.approve, name: s.info.name } : s;
    case "decide-failed":
      if (s.status !== "deciding") return s;
      return ev.gone ? { status: "failed", error: ev.error } : { status: "ask", info: s.info, error: ev.error };
  }
}
