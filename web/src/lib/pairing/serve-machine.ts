/**
 * The two pages of `ngtr serve` (docs/product/remote.md#a-server-ngtr-serve; web/AGENTS.md#lifecycles-are-state-machines), pure:
 *
 * - The gate (/app/serve, components/pairing/serve-gate.tsx) trades a one-time code for this browser's token, and shows
 *   which computer a browser that is already in belongs to.
 * - Code itself (/app/code, components/code/serve-code.tsx) connects with that token and works there. A dropped
 *   connection keeps the workspace until it is back; a token the server doesn't know any more ends it.
 */

/** Why the gate asks for a code (again). */
export type GateWhy = "code" | "unreachable" | "removed" | null;

export type GateState =
  /** Asking the server whether it knows this browser's token. `open`: go on to Code without a stop. */
  | { status: "checking"; attempt: number; open: boolean }
  | { status: "unreachable"; attempt: number; token: string; open: boolean }
  | { status: "unpaired"; attempt: number; why: GateWhy }
  | { status: "pairing"; attempt: number }
  | { status: "paired"; attempt: number; token: string; name: string }
  /** On the way to Code. */
  | { status: "leaving"; attempt: number };

export type GateEvent =
  | { type: "start"; token: string | null; code: string | null; open: boolean; removed: boolean }
  | { type: "known"; attempt: number; token: string; name: string }
  | { type: "unknown"; attempt: number }
  | { type: "no-answer"; attempt: number; token: string }
  | { type: "pair"; code: string }
  | { type: "traded"; attempt: number; token: string }
  | { type: "not-traded"; attempt: number; why: "code" | "unreachable" }
  | { type: "retry" }
  | { type: "open" }
  | { type: "forget" };

export type GateEffect =
  | { type: "ask"; attempt: number; token: string }
  | { type: "trade"; attempt: number; code: string }
  | { type: "keep"; token: string }
  /** Forgets the token here; with one, the server is told to put this browser out. */
  | { type: "drop"; tell: string | null }
  | { type: "go" };

export const startGate = (): GateState => ({ status: "checking", attempt: 0, open: false });

export function gate(s: GateState, ev: GateEvent): { state: GateState; effects: GateEffect[] } {
  const same = { state: s, effects: [] };
  const attempt = s.attempt + 1;
  if ("attempt" in ev && ev.attempt !== s.attempt) return same;
  const pair = (code: string) => ({ state: { status: "pairing" as const, attempt }, effects: [{ type: "trade" as const, attempt, code }] });
  const ask = (token: string, open: boolean) => ({ state: { status: "checking" as const, attempt, open }, effects: [{ type: "ask" as const, attempt, token }] });
  const out = (why: GateWhy, tell: string | null) => ({ state: { status: "unpaired" as const, attempt, why }, effects: [{ type: "drop" as const, tell }] });
  switch (ev.type) {
    case "start":
      if (s.status !== "checking" || s.attempt !== 0) return same;
      if (ev.removed) return out("removed", null);
      // A browser that is already in stays in: a link opened again carries a code that was used.
      if (ev.token) return ask(ev.token, ev.open || ev.code !== null);
      return ev.code ? pair(ev.code) : { state: { status: "unpaired", attempt, why: null }, effects: [] };
    case "known":
      if (s.status !== "checking") return same;
      return s.open ? { state: { status: "leaving", attempt }, effects: [{ type: "go" }] } : { state: { status: "paired", attempt, token: ev.token, name: ev.name }, effects: [] };
    case "unknown":
      return s.status === "checking" ? out("removed", null) : same;
    case "no-answer":
      return s.status === "checking" ? { state: { status: "unreachable", attempt, token: ev.token, open: s.open }, effects: [] } : same;
    case "pair":
      return s.status === "unpaired" ? pair(ev.code) : same;
    case "traded":
      return s.status === "pairing" ? { state: { status: "leaving", attempt }, effects: [{ type: "keep", token: ev.token }, { type: "go" }] } : same;
    case "not-traded":
      return s.status === "pairing" ? { state: { status: "unpaired", attempt, why: ev.why }, effects: [] } : same;
    case "retry":
      return s.status === "unreachable" ? ask(s.token, s.open) : same;
    case "open":
      return s.status === "paired" ? { state: { status: "leaving", attempt }, effects: [{ type: "go" }] } : same;
    case "forget":
      return s.status === "paired" || s.status === "unreachable" ? out(null, s.token) : same;
  }
}

export type ServedState =
  | { status: "starting"; attempt: number }
  | { status: "connecting"; attempt: number; lost: boolean }
  | { status: "ready"; attempt: number; platform: string; lost: boolean }
  /** This browser has no token, or the server put it out: the gate takes over. */
  | { status: "out"; attempt: number; removed: boolean };

export type ServedEvent =
  | { type: "start"; token: string | null }
  | { type: "live"; attempt: number }
  | { type: "lost"; attempt: number }
  | { type: "refused"; attempt: number }
  | { type: "platform"; attempt: number; platform: string };

export type ServedEffect =
  | { type: "connect"; attempt: number; token: string }
  | { type: "ask-platform"; attempt: number }
  | { type: "disconnect" };

export const startServed = (): ServedState => ({ status: "starting", attempt: 0 });

/** The connection the workspace works through, or null. */
export const servedBy = (s: ServedState): { attempt: number; platform: string } | null => (s.status === "ready" ? { attempt: s.attempt, platform: s.platform } : null);

export function served(s: ServedState, ev: ServedEvent): { state: ServedState; effects: ServedEffect[] } {
  const same = { state: s, effects: [] };
  const attempt = s.attempt + 1;
  if ("attempt" in ev && ev.attempt !== s.attempt) return same;
  switch (ev.type) {
    case "start":
      if (s.status !== "starting") return same;
      return ev.token
        ? { state: { status: "connecting", attempt, lost: false }, effects: [{ type: "connect", attempt, token: ev.token }] }
        : { state: { status: "out", attempt, removed: false }, effects: [] };
    case "live":
      if (s.status === "connecting") return { state: { ...s, lost: false }, effects: [{ type: "ask-platform", attempt: s.attempt }] };
      return s.status === "ready" && s.lost ? { state: { ...s, lost: false }, effects: [] } : same;
    case "platform":
      return s.status === "connecting" ? { state: { status: "ready", attempt: s.attempt, platform: ev.platform, lost: false }, effects: [] } : same;
    case "lost":
      return (s.status === "connecting" || s.status === "ready") && !s.lost ? { state: { ...s, lost: true }, effects: [] } : same;
    case "refused":
      return s.status === "connecting" || s.status === "ready" ? { state: { status: "out", attempt, removed: true }, effects: [{ type: "disconnect" }] } : same;
  }
}
