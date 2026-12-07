/**
 * The live view of background app control (docs/product/desktop.md#the-live-view): while a model uses an app in the
 * background, the desktop app's main process sends small pictures of that app's window (`screen:live`), and the reply
 * that is running shows them as one card. A pure machine: frames arrive, `ended` closes it, a new reply starts clean.
 */

export interface LiveFrame {
  app: string;
  title: string;
  /** A JPEG data URL from the desktop app. */
  image: string;
  width: number;
  height: number;
  /** Where the model last clicked or scrolled, as fractions of the picture (0..1); the view draws a pointer there. */
  point?: { x: number; y: number };
}

/** `showFailed`: the user's Show window didn't bring the app forward (it closed, or the system refused). */
export type LiveView = { status: "off" } | { status: "live"; frame: LiveFrame; collapsed: boolean; showFailed: boolean };

export type LiveEvent =
  | { type: "frame"; frame: LiveFrame }
  | { type: "ended" }
  | { type: "toggle" }
  | { type: "reset" }
  | { type: "show" }
  | { type: "show-failed" };

export const LIVE_OFF: LiveView = { status: "off" };

export function transition(s: LiveView, e: LiveEvent): LiveView {
  switch (e.type) {
    case "frame":
      return s.status === "live" ? { ...s, frame: e.frame } : { status: "live", frame: e.frame, collapsed: false, showFailed: false };
    case "toggle":
      return s.status === "live" ? { ...s, collapsed: !s.collapsed } : s;
    case "show":
      return s.status === "live" && s.showFailed ? { ...s, showFailed: false } : s;
    case "show-failed":
      return s.status === "live" ? { ...s, showFailed: true } : s;
    case "ended":
    case "reset":
      return s.status === "off" ? s : LIVE_OFF;
  }
}

/** The main process's message, checked where it enters the page: a frame, the end, or nothing usable. */
export function parseLive(data: unknown): LiveEvent | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  if (d.ended === true) return { type: "ended" };
  const { app, title, image, width, height } = d;
  if (typeof app !== "string" || typeof image !== "string" || !image.startsWith("data:image/jpeg;base64,")) return null;
  if (typeof width !== "number" || typeof height !== "number" || width <= 0 || height <= 0) return null;
  const frame: LiveFrame = { app, title: typeof title === "string" ? title : "", image, width, height };
  const p = d.point as Record<string, unknown> | undefined;
  if (p && typeof p.x === "number" && typeof p.y === "number" && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1) frame.point = { x: p.x, y: p.y };
  return { type: "frame", frame };
}
