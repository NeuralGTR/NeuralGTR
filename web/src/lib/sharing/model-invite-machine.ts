/**
 * Opening an invite link to a shared model (docs/product/sharing.md#shared-models; web/AGENTS.md#lifecycles-are-state-machines):
 * read what it offers, ask the person to sign in if they aren't, show who shares what and where the messages go, then
 * join on their yes. Pure; components/share/model-invite-page.tsx is the driver.
 */

import type { ModelShareInvite } from "./model-shares";

export type InviteState =
  | { status: "idle" }
  /** The page was opened without a token. */
  | { status: "no-link" }
  | { status: "loading"; attempt: number; token: string }
  | { status: "sign-in"; token: string }
  | { status: "ready"; token: string; invite: ModelShareInvite }
  | {
      status: "joining";
      attempt: number;
      token: string;
      invite: ModelShareInvite;
    }
  | { status: "joined"; name: string }
  | { status: "failed"; error: string };

export type InviteEvent =
  /** The page found a token (or none). */
  | { type: "open"; token: string | null }
  | { type: "previewed"; attempt: number; invite: ModelShareInvite }
  | { type: "join" }
  | { type: "joined"; attempt: number; name: string }
  /** A request failed; 401 means the person isn't signed in. */
  | { type: "failed"; attempt: number; status: number; error: string };

export type InviteEffect = { type: "preview"; attempt: number; token: string } | { type: "join"; attempt: number; token: string };

export const idleInvite: InviteState = { status: "idle" };
let attempts = 0;

export function transition(s: InviteState, ev: InviteEvent): { state: InviteState; effects: InviteEffect[] } {
  const same = { state: s, effects: [] as InviteEffect[] };
  switch (ev.type) {
    case "open": {
      // Another link opened in the same tab is another invite: it starts over, and the old attempt's results are ignored.
      if (!ev.token) return s.status === "idle" ? { state: { status: "no-link" }, effects: [] } : same;
      const attempt = ++attempts;
      return {
        state: { status: "loading", attempt, token: ev.token },
        effects: [{ type: "preview", attempt, token: ev.token }],
      };
    }
    case "previewed":
      if (s.status !== "loading" || s.attempt !== ev.attempt) return same;
      // Already in it (or it's their own): nothing to ask.
      if (ev.invite.joined)
        return {
          state: { status: "joined", name: ev.invite.name },
          effects: [],
        };
      return {
        state: { status: "ready", token: s.token, invite: ev.invite },
        effects: [],
      };
    case "join": {
      if (s.status !== "ready") return same;
      const attempt = ++attempts;
      return {
        state: { status: "joining", attempt, token: s.token, invite: s.invite },
        effects: [{ type: "join", attempt, token: s.token }],
      };
    }
    case "joined":
      return s.status === "joining" && s.attempt === ev.attempt ? { state: { status: "joined", name: ev.name }, effects: [] } : same;
    case "failed":
      if ((s.status !== "loading" && s.status !== "joining") || s.attempt !== ev.attempt) return same;
      if (ev.status === 401) return { state: { status: "sign-in", token: s.token }, effects: [] };
      return { state: { status: "failed", error: ev.error }, effects: [] };
  }
}

/** The token to keep across the sign-in round trip (the fragment doesn't survive it). */
export const pendingToken = (s: InviteState): string | null => (s.status === "sign-in" ? s.token : null);
