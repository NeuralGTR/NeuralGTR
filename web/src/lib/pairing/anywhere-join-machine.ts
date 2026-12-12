/**
 * Connecting this browser to a computer for Local Anywhere (web/AGENTS.md#lifecycles-are-state-machines): from a
 * scanned code or a computer in the account, until the computer answered with its models. Pure;
 * hooks/use-anywhere.ts is the driver.
 */

import type { PairingOffer } from "./channel";

/**
 * A computer to connect: from its offer (`account`: its id in the account, when asked through it), or from the link
 * under its code, pasted on a device that didn't scan it (read by the driver: lib/pairing/anywhere-client.ts readLink).
 */
export type JoinTarget = { offer: PairingOffer; account: string | null } | { link: string; account: null };

export type JoinState =
  | { status: "idle" }
  /** `code` is set once the computer shows its question. */
  | { status: "asking"; attempt: number; account: string | null; code: string | null }
  /** `guest`: the computer is someone else's, who let this browser in by an invite. */
  | { status: "connected"; name: string; models: number; first: string | null; guest: boolean }
  | { status: "failed"; error: string };

export type JoinEvent =
  | { type: "join"; target: JoinTarget }
  | { type: "code"; attempt: number; code: string }
  /** `first`: the model list's id of its first model. */
  | { type: "connected"; attempt: number; name: string; models: number; first: string | null; guest: boolean }
  | { type: "failed"; attempt: number; error: string };

export type JoinEffect = { type: "join"; attempt: number; target: JoinTarget };

export const idleJoin: JoinState = { status: "idle" };
let attempts = 0;

export function transition(s: JoinState, ev: JoinEvent): { state: JoinState; effects: JoinEffect[] } {
  const same = { state: s, effects: [] as JoinEffect[] };
  switch (ev.type) {
    case "join": {
      if (s.status === "asking") return same;
      const attempt = ++attempts;
      return { state: { status: "asking", attempt, account: ev.target.account, code: null }, effects: [{ type: "join", attempt, target: ev.target }] };
    }
    case "code":
      return s.status === "asking" && s.attempt === ev.attempt ? { state: { ...s, code: ev.code }, effects: [] } : same;
    case "connected":
      if (s.status !== "asking" || s.attempt !== ev.attempt) return same;
      return { state: { status: "connected", name: ev.name, models: ev.models, first: ev.first, guest: ev.guest }, effects: [] };
    case "failed":
      return s.status === "asking" && s.attempt === ev.attempt ? { state: { status: "failed", error: ev.error }, effects: [] } : same;
  }
}
