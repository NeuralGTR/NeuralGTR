/**
 * Working in a paired computer's Code from a browser (docs/product/remote.md; web/AGENTS.md#lifecycles-are-state-machines):
 * once the encrypted channel is live (lib/pairing/phone-machine.ts), check that this device has full access, then
 * switch the Code workspace over to that computer; back off when the channel drops. Pure; components/code/remote-code.tsx
 * is the driver.
 */

export type RemoteState =
  /** The computer isn't connected (asleep, the app closed, not paired). */
  | { status: "off"; attempt: number }
  | { status: "checking"; attempt: number }
  /** The workspace runs against the computer. */
  | { status: "ready"; attempt: number; platform: string }
  /** Paired, but this device may only watch or steer: the phone view, not the workspace. */
  | { status: "limited"; attempt: number }
  | { status: "failed"; attempt: number; error: string };

export type RemoteEvent =
  | { type: "live" }
  | { type: "lost" }
  | { type: "checked"; attempt: number; platform: string }
  | { type: "refused"; attempt: number }
  | { type: "check-failed"; attempt: number; error: string }
  | { type: "retry" };

export type RemoteEffect = { type: "check"; attempt: number } | { type: "attach"; platform: string } | { type: "detach" };

export const startRemote = (): RemoteState => ({ status: "off", attempt: 0 });

export function transition(s: RemoteState, ev: RemoteEvent): { state: RemoteState; effects: RemoteEffect[] } {
  const same = { state: s, effects: [] as RemoteEffect[] };
  const current = (attempt: number) => s.status === "checking" && s.attempt === attempt;
  switch (ev.type) {
    case "live":
    case "retry": {
      if (ev.type === "live" ? s.status !== "off" : s.status !== "failed") return same;
      const attempt = s.attempt + 1;
      return { state: { status: "checking", attempt }, effects: [{ type: "check", attempt }] };
    }
    case "lost":
      if (s.status === "off") return same;
      return { state: { status: "off", attempt: s.attempt }, effects: s.status === "ready" ? [{ type: "detach" }] : [] };
    case "checked":
      if (!current(ev.attempt)) return same;
      return { state: { status: "ready", attempt: s.attempt, platform: ev.platform }, effects: [{ type: "attach", platform: ev.platform }] };
    case "refused":
      if (!current(ev.attempt)) return same;
      return { state: { status: "limited", attempt: s.attempt }, effects: [] };
    case "check-failed":
      if (!current(ev.attempt)) return same;
      return { state: { status: "failed", attempt: s.attempt, error: ev.error }, effects: [] };
  }
}
