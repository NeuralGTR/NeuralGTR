/**
 * Working in a paired computer's Code from a browser (docs/product/remote.md; web/AGENTS.md#lifecycles-are-state-machines):
 * once the encrypted channel is live (lib/pairing/phone-machine.ts), check that this device has full access, then
 * switch the Code workspace over to that computer. A dropped relay stream doesn't tear the workspace down: it waits,
 * still attached, for the same connection to come back, and the SDK client catches up from where it was. Only a new
 * connection (another `link`) or losing the pairing detaches it. Pure; components/code/remote-code.tsx is the driver.
 *
 * Being attached is a selector (`attachedTo`), not a one-time effect: the driver attaches for as long as it says so, and
 * attaches again when the Code view is shown after being hidden (its effects end while hidden).
 */

export type RemoteState =
  /** The computer isn't connected (asleep, the app closed, not paired). */
  | { status: "off"; attempt: number }
  /** `link`: the connection being checked (use-phone.ts's attempt), so its client is the one attached. */
  | { status: "checking"; attempt: number; link: number }
  /** The workspace runs against the computer. */
  | { status: "ready"; attempt: number; link: number; platform: string }
  /** The connection dropped while the workspace was open: it stays, attached to the same client, until it's back. */
  | { status: "reconnecting"; attempt: number; link: number; platform: string }
  /** Paired, but this device may only watch or steer: the phone view, not the workspace. */
  | { status: "limited"; attempt: number }
  | { status: "failed"; attempt: number; link: number; error: string };

export type RemoteEvent =
  /** The connection `link` is live (the computer answered). */
  | { type: "live"; link: number }
  /** The connection dropped and is trying again. */
  | { type: "lost" }
  /** No pairing any more (forgotten, or the join failed): nothing to come back to. */
  | { type: "gone" }
  | { type: "checked"; attempt: number; platform: string }
  | { type: "refused"; attempt: number }
  | { type: "check-failed"; attempt: number; error: string }
  | { type: "retry" };

export type RemoteEffect = { type: "check"; attempt: number };

export const startRemote = (): RemoteState => ({ status: "off", attempt: 0 });

/** The connection the workspace works through, or null: each new one (another `link`) is attached afresh. */
export const attachedTo = (s: RemoteState): { link: number; platform: string } | null =>
  s.status === "ready" || s.status === "reconnecting" ? { link: s.link, platform: s.platform } : null;

export function transition(s: RemoteState, ev: RemoteEvent): { state: RemoteState; effects: RemoteEffect[] } {
  const same = { state: s, effects: [] as RemoteEffect[] };
  const current = (attempt: number) => s.status === "checking" && s.attempt === attempt;
  const check = (link: number) => {
    const attempt = s.attempt + 1;
    return { state: { status: "checking" as const, attempt, link }, effects: [{ type: "check" as const, attempt }] };
  };
  switch (ev.type) {
    case "live":
      // The same connection is back: the workspace carries on, nothing to check again.
      if (s.status === "reconnecting" && s.link === ev.link) return { state: { ...s, status: "ready" }, effects: [] };
      if (s.status === "ready" || s.status === "reconnecting") return s.link === ev.link ? same : check(ev.link);
      if (s.status === "off") return check(ev.link);
      return same;
    case "retry":
      return s.status === "failed" ? check(s.link) : same;
    case "lost":
      if (s.status === "ready") return { state: { ...s, status: "reconnecting" }, effects: [] };
      if (s.status === "off" || s.status === "reconnecting") return same;
      return { state: { status: "off", attempt: s.attempt }, effects: [] };
    case "gone":
      if (s.status === "off") return same;
      return { state: { status: "off", attempt: s.attempt }, effects: [] };
    case "checked":
      if (!current(ev.attempt) || s.status !== "checking") return same;
      return { state: { status: "ready", attempt: s.attempt, link: s.link, platform: ev.platform }, effects: [] };
    case "refused":
      if (!current(ev.attempt)) return same;
      return { state: { status: "limited", attempt: s.attempt }, effects: [] };
    case "check-failed":
      if (!current(ev.attempt) || s.status !== "checking") return same;
      return { state: { status: "failed", attempt: s.attempt, link: s.link, error: ev.error }, effects: [] };
  }
}
