/**
 * Pairing a phone from the desktop app's Settings (docs/product/phone.md#pairing-a-phone; web/AGENTS.md#lifecycles-are-state-machines):
 * ask the agent host for a link, show it as a code until a phone joins, it expires, or the user closes it. Pure;
 * components/chat/phones-settings.tsx is the driver.
 */

export type PairState =
  | { status: "idle" }
  | { status: "starting"; attempt: number }
  | { status: "showing"; attempt: number; link: string; expiresAt: number }
  | { status: "paired"; name: string }
  /** `error` null: the code expired before it was used. */
  | { status: "failed"; error: string | null };

export type PairEvent =
  | { type: "start" }
  | { type: "link"; attempt: number; link: string; expiresAt: number }
  | { type: "failed"; attempt: number; error: string }
  /** From the main process: a phone joined (or saving it failed). Only while a code is showing. */
  | { type: "paired"; name: string }
  | { type: "paired-failed"; error: string }
  | { type: "expired"; attempt: number }
  | { type: "close" };

export type PairEffect = { type: "ask"; attempt: number } | { type: "cancel" };

export const idle: PairState = { status: "idle" };

let attempts = 0;

export function transition(s: PairState, ev: PairEvent): { state: PairState; effects: PairEffect[] } {
  const same = { state: s, effects: [] as PairEffect[] };
  switch (ev.type) {
    case "start": {
      if (s.status === "starting" || s.status === "showing") return same;
      const attempt = ++attempts;
      return { state: { status: "starting", attempt }, effects: [{ type: "ask", attempt }] };
    }
    case "link":
      if (s.status !== "starting" || s.attempt !== ev.attempt) return same;
      return { state: { status: "showing", attempt: s.attempt, link: ev.link, expiresAt: ev.expiresAt }, effects: [] };
    case "failed":
      if (s.status !== "starting" || s.attempt !== ev.attempt) return same;
      return { state: { status: "failed", error: ev.error }, effects: [] };
    case "paired":
      return s.status === "showing" ? { state: { status: "paired", name: ev.name }, effects: [] } : same;
    case "paired-failed":
      return s.status === "showing" ? { state: { status: "failed", error: ev.error }, effects: [] } : same;
    case "expired":
      if (s.status !== "showing" || s.attempt !== ev.attempt) return same;
      return { state: { status: "failed", error: null }, effects: [{ type: "cancel" }] };
    case "close":
      if (s.status === "idle") return same;
      return { state: idle, effects: s.status === "starting" || s.status === "showing" ? [{ type: "cancel" }] : [] };
  }
}

export const dialogOpen = (s: PairState) => s.status !== "idle";
