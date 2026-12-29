/**
 * The computers in an account (app/api/account/computers) and whether this browser can continue a synced Code session on
 * one (docs/product/sync.md#code-sessions, docs/product/remote.md#pairing-through-your-account). Pure: the synced Code
 * view (components/code/synced-code.tsx) fetches the list and reads these.
 */

import { offerToFragment } from "@/lib/pairing/channel";

/**
 * A listed computer says it's still on this often (the desktop's agent-host.ts, ngtr's cli/phones.ts); the service
 * counts it on for ONLINE_MS after (lib/server/accounts/computers.ts).
 */
export const LISTED_BEAT_MS = 2 * 60_000;

/** A computer as app/api/account/computers lists it. */
export interface ListedComputer {
  id: string;
  name: string;
  platform: string;
  room: string;
  key: string;
  /** Local Anywhere is on there: this browser may ask for its local models. */
  models?: boolean;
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
  /** On, and this browser is already paired with it and connecting: no need to ask it again. */
  | { status: "connecting" }
  | { status: "off"; since: number }
  /** It doesn't list itself in the account (Connect through your account is off on it). */
  | { status: "unlisted" }
  /** This site doesn't run the relay a browser would reach the computer through. */
  | { status: "unavailable" };

/** `connecting`: the account id of the computer this browser is paired with and connecting to, if any. */
export function computerReach(list: ComputerList, computerId: string, relayOffered: boolean, connecting: string | null = null): ComputerReach {
  if (!relayOffered) return { status: "unavailable" };
  if (list.status === "loading") return { status: "checking" };
  if (list.status === "failed") return { status: "unlisted" };
  if (!list.relay) return { status: "unavailable" };
  const c = list.computers.find((x) => x.id === computerId);
  if (!c) return { status: "unlisted" };
  if (!c.online) return { status: "off", since: c.updatedAt };
  if (c.id === connecting) return { status: "connecting" };
  return { status: "on", pair: pairLink(c) };
}

/**
 * `/pair` with a listed computer's offer (docs/product/remote.md#pairing-through-your-account). The computer's id goes
 * with it, so a browser already paired with that computer connects with its pairing instead of asking it again.
 */
export const pairLink = (c: Pick<ListedComputer, "id" | "room" | "key">) =>
  `/pair#${offerToFragment({ room: c.room, desktopKey: c.key })}&via=account&computer=${encodeURIComponent(c.id)}`;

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
