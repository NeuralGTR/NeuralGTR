/** Handing over, as the Electron app sees it. Only the user's yes in the native dialog leads from `asking` to `open`. */

import type { Failure } from "./format.js";

export type GiveState =
  /** There is no new app to give it to yet. */
  | { status: "off" }
  | { status: "idle" }
  | { status: "asking" }
  /** The native app may come for it until then. */
  | { status: "open"; until: number }
  | { status: "giving"; items: number; of: number }
  | { status: "done" }
  /** On a Mac: the copy is in a file and waits for the native app until then. */
  | { status: "kept"; until: number }
  /** The new app isn't on this computer yet, and the page to download it was opened. */
  | { status: "install" }
  /** `updating`: an update of this app could take the new one's place. */
  | { status: "failed"; why: Failure | "updating" };
export type GiveEvent =
  | { type: "asked" }
  /** `until`: how long the way in is open; without it the copy is written to a file at once. */
  | { type: "answered"; yes: boolean; until?: number }
  | { type: "entered" }
  | { type: "moved"; items: number; of: number }
  | { type: "finished" }
  /** A copy waits in the file. */
  | { type: "kept"; until: number }
  /** It doesn't any more. */
  | { type: "gone" }
  | { type: "install" }
  | { type: "failed"; why: Failure | "updating" }
  | { type: "stopped" };

export function giveNext(s: GiveState, e: GiveEvent): GiveState {
  const busy = s.status === "open" || s.status === "giving";
  switch (e.type) {
    case "asked":
      return busy || s.status === "asking" ? s : { status: "asking" };
    case "answered":
      if (s.status !== "asking") return s;
      if (!e.yes) return { status: "idle" };
      return e.until === undefined ? { status: "giving", items: 0, of: 0 } : { status: "open", until: e.until };
    case "entered":
      return s.status === "open" ? { status: "giving", items: 0, of: 0 } : s;
    case "moved":
      return s.status === "giving" ? { status: "giving", items: e.items, of: e.of } : s;
    case "finished":
      return s.status === "giving" ? { status: "done" } : s;
    case "kept":
      return s.status === "giving" || s.status === "idle" ? { status: "kept", until: e.until } : s;
    case "gone":
      return s.status === "kept" ? { status: "idle" } : s;
    case "install":
      return busy || s.status === "asking" ? s : { status: "install" };
    case "failed":
      return busy || s.status === "asking" ? { status: "failed", why: e.why } : s;
    case "stopped":
      return busy ? { status: "idle" } : s;
  }
}
