/**
 * Notifications on the phone page (docs/product/phone.md#notifications): turning Web Push on and off for this
 * phone. The driver (hooks/use-phone-push.ts) asks the browser for permission, subscribes with the computer's key and
 * hands the subscription to the computer over the pairing's encrypted channel.
 */

/** Why a phone can't get notifications: no secure page, a browser without Web Push, or iOS before the page is installed. */
export type PushUnsupported = "insecure" | "no-push" | "install";

/** `attempt` is the last attempt's id, kept in every phase so a late result of an old one is never taken. */
export type PushState =
  | { status: "checking" }
  | { status: "unsupported"; why: PushUnsupported }
  | { status: "off"; attempt: number; error?: string }
  | { status: "denied"; attempt: number }
  | { status: "working"; attempt: number; goal: "on" | "off" }
  | { status: "on"; attempt: number };

export type PushEvent =
  | { type: "checked"; support: "ok" | PushUnsupported; permission: NotificationPermission | "unknown"; subscribed: boolean }
  | { type: "enable" }
  | { type: "disable" }
  | { type: "done"; attempt: number; on: boolean }
  | { type: "denied"; attempt: number }
  | { type: "failed"; attempt: number; error: string };

export type PushEffect = { type: "subscribe"; attempt: number } | { type: "unsubscribe"; attempt: number };

export const startPush = (): PushState => ({ status: "checking" });

const attemptOf = (s: PushState) => ("attempt" in s ? s.attempt : 0);

export function transition(s: PushState, e: PushEvent): { state: PushState; effects: PushEffect[] } {
  const same = { state: s, effects: [] };
  switch (e.type) {
    case "checked":
      if (s.status !== "checking") return same;
      if (e.support !== "ok") return { state: { status: "unsupported", why: e.support }, effects: [] };
      if (e.permission === "denied") return { state: { status: "denied", attempt: 0 }, effects: [] };
      return { state: e.subscribed && e.permission === "granted" ? { status: "on", attempt: 0 } : { status: "off", attempt: 0 }, effects: [] };
    case "enable": {
      if (s.status !== "off") return same;
      const attempt = attemptOf(s) + 1;
      return { state: { status: "working", attempt, goal: "on" }, effects: [{ type: "subscribe", attempt }] };
    }
    case "disable": {
      if (s.status !== "on") return same;
      const attempt = attemptOf(s) + 1;
      return { state: { status: "working", attempt, goal: "off" }, effects: [{ type: "unsubscribe", attempt }] };
    }
    case "done":
      if (s.status !== "working" || s.attempt !== e.attempt) return same;
      return { state: { status: e.on ? "on" : "off", attempt: s.attempt }, effects: [] };
    case "denied":
      if (s.status !== "working" || s.attempt !== e.attempt) return same;
      return { state: { status: "denied", attempt: s.attempt }, effects: [] };
    case "failed":
      if (s.status !== "working" || s.attempt !== e.attempt) return same;
      // Turning off failed: the phone may still be subscribed, so it stays on and can try again.
      return { state: s.goal === "off" ? { status: "on", attempt: s.attempt } : { status: "off", attempt: s.attempt, error: e.error }, effects: [] };
  }
}

/** What the switch says under it. */
export function pushLine(s: PushState): string | null {
  switch (s.status) {
    case "unsupported":
      return s.why === "install"
        ? "To get notifications on an iPhone or iPad, add this page to your Home Screen (Share → Add to Home Screen) and open it from there."
        : s.why === "insecure"
          ? "Notifications need this page over HTTPS."
          : "This browser can't show notifications from a page.";
    case "denied":
      return "Notifications are blocked for this site. Allow them in the browser's site settings, then reload.";
    case "off":
      return s.error ?? null;
    case "working":
      return s.goal === "on" ? "Turning on…" : "Turning off…";
    default:
      return null;
  }
}

export const pushBusy = (s: PushState) => s.status === "working" || s.status === "checking";
