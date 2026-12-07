/**
 * The computers in an account (app/api/account/computers) and whether this browser can continue a synced Code session on
 * one (docs/product/sync.md#code-sessions, docs/product/remote.md#pairing-through-your-account). Pure: the synced Code
 * view (components/code/synced-code.tsx) fetches the list and reads these.
 */

import { offerToFragment } from "@/lib/pairing/channel";

/** A computer as app/api/account/computers lists it. */
export interface ListedComputer {
  id: string;
  name: string;
  platform: string;
  room: string;
  key: string;
  updatedAt: number;
  /** The app is open on it (it said so in the last few minutes). */
  online: boolean;
}

export type ComputerList =
  | { status: "loading" }
  | { status: "ready"; computers: ListedComputer[]; relay: boolean }
  /** Signed out, accounts off, or the service didn't answer: nothing is known about the computers. */
  | { status: "failed" };

export type ComputerReach =
  | { status: "checking" }
  /** On and reachable: `pair` asks it (once) to let this browser in, then Code opens on it. */
  | { status: "on"; pair: string }
  | { status: "off"; since: number }
  /** It doesn't list itself in the account (Connect through your account is off on it). */
  | { status: "unlisted" }
  /** This site doesn't run the relay a browser would reach the computer through. */
  | { status: "unavailable" };

export function computerReach(list: ComputerList, computerId: string, relayOffered: boolean): ComputerReach {
  if (!relayOffered) return { status: "unavailable" };
  if (list.status === "loading") return { status: "checking" };
  if (list.status === "failed") return { status: "unlisted" };
  if (!list.relay) return { status: "unavailable" };
  const c = list.computers.find((x) => x.id === computerId);
  if (!c) return { status: "unlisted" };
  if (!c.online) return { status: "off", since: c.updatedAt };
  return { status: "on", pair: `/pair#${offerToFragment({ room: c.room, desktopKey: c.key })}&via=account` };
}

// ---- the session to open once this browser is connected ----

const OPEN_KEY = "neuralgtr.code.open";

/** Remembers which session to open after pairing (the pairing page comes back to /app/code). */
export function openAfterConnect(sessionId: string): void {
  try {
    window.sessionStorage.setItem(OPEN_KEY, sessionId);
  } catch {
    // Storage blocked: Code opens on the computer's latest session instead.
  }
}

/** Read once per page load: React may call an initializer twice, and both calls must see it. */
let toOpen: string | null | undefined;

/** The session to open after connecting (components/code/code-workspace.tsx), taken out of storage. */
export function takeOpenAfterConnect(): string | null {
  if (toOpen !== undefined) return toOpen;
  try {
    toOpen = window.sessionStorage.getItem(OPEN_KEY);
    window.sessionStorage.removeItem(OPEN_KEY);
  } catch {
    toOpen = null;
  }
  return toOpen;
}
