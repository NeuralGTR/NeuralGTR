/** Handing over, as the Electron app sees it. Only the user's yes in the native dialog leads from `asking` to `open`. */

import type { Failure } from "./format.js";

export type GiveState =
  | { status: "idle" }
  | { status: "asking" }
  /** The native app may come for it until then. */
  | { status: "open"; until: number }
  | { status: "giving"; items: number; of: number }
  | { status: "done" }
  | { status: "failed"; why: Failure };
export type GiveEvent =
  | { type: "asked" }
  | { type: "answered"; yes: boolean; until: number }
  | { type: "entered" }
  | { type: "moved"; items: number; of: number }
  | { type: "finished" }
  | { type: "failed"; why: Failure }
  | { type: "stopped" };

export function giveNext(s: GiveState, e: GiveEvent): GiveState {
  const busy = s.status === "open" || s.status === "giving";
  switch (e.type) {
    case "asked":
      return busy || s.status === "asking" ? s : { status: "asking" };
    case "answered":
      if (s.status !== "asking") return s;
      return e.yes ? { status: "open", until: e.until } : { status: "idle" };
    case "entered":
      return s.status === "open" ? { status: "giving", items: 0, of: 0 } : s;
    case "moved":
      return s.status === "giving" ? { status: "giving", items: e.items, of: e.of } : s;
    case "finished":
      return s.status === "giving" ? { status: "done" } : s;
    case "failed":
      return busy ? { status: "failed", why: e.why } : s;
    case "stopped":
      return busy ? { status: "idle" } : s;
  }
}
