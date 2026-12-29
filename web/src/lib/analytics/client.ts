/**
 * The page's side of analytics (docs/product/analytics.md#how-it-counts): sends pageviews, page leaves, app events and
 * web vitals to `/api/analytics`, and turns counting on or off for this browser. It sends nothing at all when the
 * person turned analytics off, the browser sends Global Privacy Control, or this is the desktop app (whose server is
 * the person's own computer; its main process counts the copy instead, docs/product/analytics.md#app-installs).
 */

import { desktopBridge, desktopCall } from "@/lib/desktop/desktop-bridge";

import { CHOICE_COOKIE } from "./consent";
import { UTM_KEYS, type AppEvent, type EventProps, type Vital } from "./events";

const ENDPOINT = "/api/analytics";

/** Whether this browser asked not to be counted (the choice cookie, or Global Privacy Control). */
export function analyticsBlocked(): boolean {
  if (typeof document === "undefined") return true;
  if ((navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true) return true;
  return document.cookie.split(";").some((c) => c.trim() === `${CHOICE_COOKIE}=off`);
}

/** Whether Global Privacy Control decides for this browser (Settings then shows the switch off and says why). */
export const privacyControlOn = () =>
  typeof navigator !== "undefined" && (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true;

function send(payload: Record<string, unknown>): void {
  if (analyticsBlocked() || desktopBridge()) return;
  const body = JSON.stringify({ ...payload, w: window.screen?.width ?? 0, l: navigator.language });
  // text/plain needs no CORS preflight, and sendBeacon survives the page closing.
  const blob = new Blob([body], { type: "text/plain" });
  if (navigator.sendBeacon?.(ENDPOINT, blob)) return;
  void fetch(ENDPOINT, { method: "POST", body, headers: { "Content-Type": "text/plain" }, keepalive: true, credentials: "same-origin" }).catch(() => {});
}

/** The last pageview sent: the same page again within a second is one view (React may run an effect twice). */
let lastView: { path: string; at: number } | null = null;
const REPEAT_MS = 1000;

/** A page was shown. The campaign comes from `utm_*` (or `ref` as the source) in the address; the address's other query isn't sent. */
export function trackPageview(path: string, referrer: string): void {
  const now = Date.now();
  if (lastView && lastView.path === path && now - lastView.at < REPEAT_MS) return;
  lastView = { path, at: now };
  const params = new URLSearchParams(window.location.search);
  const utm: Record<string, string> = {};
  for (const k of UTM_KEYS) {
    const v = params.get(`utm_${k}`) ?? (k === "source" ? params.get("ref") : null);
    if (v) utm[k] = v;
  }
  send({ k: "pageview", p: path, r: referrer, u: utm });
}

/** The person left a page after it was visible for `ms`. */
export const trackLeave = (path: string, ms: number) => send({ k: "leave", p: path, v: Math.round(ms) });

/** A web vital for the current page. */
export const trackVital = (path: string, name: Vital, value: number) => send({ k: "vital", p: path, n: name, v: value });

/** Something done in the app, with properties from the event's closed lists (lib/analytics/events.ts `APP_EVENTS`). */
export function track<E extends AppEvent>(name: E, props: EventProps<E> = {} as EventProps<E>): void {
  if (typeof window === "undefined") return;
  send({ k: "event", p: window.location.pathname, n: name, o: props });
}

/**
 * Turns counting on or off for this browser (and, through the cookie's domain, the website, app and docs). Off also
 * deletes what was stored for it. In the desktop app it is the main process's switch for counting this copy
 * (desktop/src/install-count.ts). Resolves to whether it worked.
 */
export async function setAnalyticsChoice(on: boolean): Promise<boolean> {
  try {
    if (desktopBridge()) return (await desktopCall<boolean>("counting:set", { on })) === on;
    const res = await fetch(`${ENDPOINT}/choice`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ on }) });
    return res.ok;
  } catch {
    return false;
  }
}

/** Whether counting is on here; asks the main process in the desktop app. */
export async function analyticsOn(): Promise<boolean> {
  return desktopBridge() ? desktopCall<boolean>("counting:get").catch(() => true) : !analyticsBlocked();
}
