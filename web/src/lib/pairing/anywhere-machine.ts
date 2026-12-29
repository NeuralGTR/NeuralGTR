/**
 * The browser's link to one computer for Local Anywhere (docs/product/local-anywhere.md#on-the-other-device;
 * web/AGENTS.md#lifecycles-are-state-machines): opened when a request needs it, live once the computer answered,
 * closed again after a quiet spell. Pure; anywhere-link.ts is the driver.
 */

export type LinkState =
  | { status: "idle" }
  /** Reaching the computer: the relay, then its answer. */
  | { status: "connecting"; attempt: number }
  | { status: "live"; attempt: number }
  /** It didn't answer in time: asleep, off, or sharing turned off. The next request tries again. */
  | { status: "away"; attempt: number };

export type LinkEvent =
  /** A request wants the computer. */
  | { type: "need" }
  /** The computer answered, for the first time or after it restarted. */
  | { type: "answered"; attempt: number }
  /** The relay's stream dropped (a locked phone, a changed network). */
  | { type: "dropped"; attempt: number }
  | { type: "timeout"; attempt: number }
  /** Nothing used it for a while, or it was removed. */
  | { type: "release" };

export type LinkEffect =
  | { type: "open"; attempt: number }
  | { type: "close" }
  /** Requests waiting for the link go out. */
  | { type: "ready" }
  /** Requests already sent get no more answers on this connection. */
  | { type: "cut" }
  /** Requests waiting for the link are told the computer is away. */
  | { type: "refuse" }
  /** Give up when it isn't live in time. */
  | { type: "wait"; attempt: number };

export const idleLink: LinkState = { status: "idle" };

const attemptOf = (s: LinkState) => (s.status === "idle" ? 0 : s.attempt);

/** `last`: the highest attempt so far, kept by the driver, so an idle link never reuses one. */
export function transition(s: LinkState, ev: LinkEvent, last = attemptOf(s)): { state: LinkState; effects: LinkEffect[] } {
  const same = { state: s, effects: [] as LinkEffect[] };
  switch (ev.type) {
    case "need": {
      if (s.status === "connecting" || s.status === "live") return same;
      const attempt = last + 1;
      return { state: { status: "connecting", attempt }, effects: [{ type: "open", attempt }, { type: "wait", attempt }] };
    }
    case "answered":
      if (attemptOf(s) !== ev.attempt) return same;
      if (s.status === "connecting") return { state: { status: "live", attempt: ev.attempt }, effects: [{ type: "ready" }] };
      // Already live: the computer started over, and what was asked before went with it.
      return s.status === "live" ? { state: { ...s }, effects: [{ type: "cut" }] } : same;
    case "dropped":
      if (s.status !== "live" || s.attempt !== ev.attempt) return same;
      return { state: { status: "connecting", attempt: s.attempt }, effects: [{ type: "cut" }, { type: "wait", attempt: s.attempt }] };
    case "timeout":
      if (s.status !== "connecting" || s.attempt !== ev.attempt) return same;
      return { state: { status: "away", attempt: s.attempt }, effects: [{ type: "close" }, { type: "refuse" }] };
    case "release":
      if (s.status === "idle") return same;
      if (s.status === "away") return { state: idleLink, effects: [] };
      return { state: idleLink, effects: [{ type: "close" }, { type: "cut" }, { type: "refuse" }] };
  }
}
