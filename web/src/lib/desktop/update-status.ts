/**
 * The desktop app's updates as Settings → About shows them (docs/product/desktop.md#updates). The main process sends an
 * `UpdateView` (desktop/src/updates.ts, `updates:status` and the `updates:changed` event); the page checks it once here
 * and reads what to say and which button to offer from `aboutUpdate`, a pure selector.
 */

/** How this copy installs updates: Squirrel on macOS and Windows (`auto`), an AppImage swapping itself, or not itself. */
export type UpdateHow = "auto" | "appimage" | "repository" | "store" | "package";

export const UPDATE_STATUSES = ["off", "idle", "checking", "downloading", "ready", "error"] as const;
export type UpdateStatus = (typeof UPDATE_STATUSES)[number];

/** The new NeuralGTR, once there is a release of it to move to; `moved` after the user said yes to that. */
export interface NewApp {
  version: string;
  url: string;
  moved: boolean;
}

export interface UpdateView {
  /** The version running. */
  version: string;
  status: UpdateStatus;
  /** Why the last check failed, while `status` is `error`. */
  error: string | null;
  /** When the update server last answered (ms since 1970), or null before the first answer since launch. */
  checkedAt: number | null;
  /** A newer release the feed named that this copy hasn't installed: still held by the rollout, or one it can't install itself. */
  newer: { version: string; name: string | null; url: string } | null;
  how: UpdateHow;
  newApp: NewApp | null;
}

const HOWS: readonly UpdateHow[] = ["auto", "appimage", "repository", "store", "package"];
const VERSION = /^\d+\.\d+\.\d+(?:-[\w.]+)?$/;

/** The main process's answer, checked; null when it isn't one (an older app, a bad message). */
export function parseUpdateView(raw: unknown): UpdateView | null {
  const o = raw as Record<string, unknown> | null;
  if (!o || typeof o !== "object") return null;
  if (typeof o.version !== "string" || !VERSION.test(o.version)) return null;
  if (!(UPDATE_STATUSES as readonly unknown[]).includes(o.status) || !(HOWS as readonly unknown[]).includes(o.how)) return null;
  const n = o.newer as Record<string, unknown> | null;
  const newer =
    n && typeof n === "object" && typeof n.version === "string" && VERSION.test(n.version) && typeof n.url === "string" && n.url.startsWith("https://github.com/")
      ? { version: n.version, name: typeof n.name === "string" && n.name ? n.name.slice(0, 100) : null, url: n.url }
      : null;
  const a = o.newApp as Record<string, unknown> | null | undefined;
  const newApp =
    typeof a?.version === "string" && VERSION.test(a.version) && typeof a.url === "string" && a.url.startsWith("https://github.com/") ? { version: a.version, url: a.url, moved: a.moved === true } : null;
  return {
    version: o.version,
    status: o.status as UpdateStatus,
    error: o.status === "error" && typeof o.error === "string" ? o.error.slice(0, 500) : null,
    checkedAt: typeof o.checkedAt === "number" && Number.isFinite(o.checkedAt) ? o.checkedAt : null,
    newer,
    how: o.how as UpdateHow,
    newApp,
  };
}

/** What the update row says. */
export type AboutLine =
  | "off"
  | "notChecked"
  | "upToDate"
  | "checking"
  | "downloading"
  | "ready"
  | "failed"
  /** A newer version reaches this copy later in the staged rollout; Check now gets it at once. */
  | "rollingOut"
  | "systemUpdates"
  | "store"
  | "download"
  /** The user moved to the new app: this one no longer updates itself. */
  | "moved"
  /** After the move there is a newer version of this one, for who still uses it. */
  | "movedNewer";

/** The row's one button. */
export type AboutAction = "check" | "restart" | "download" | null;

/** A system's own updates or a store still install what is newer, so there is nothing to download by hand. */
const afterMove = (v: UpdateView): { line: AboutLine; action: AboutAction; busy: boolean } =>
  v.newer && v.how !== "repository" && v.how !== "store" ? { line: "movedNewer", action: "download", busy: false } : { line: "moved", action: null, busy: false };

export function aboutUpdate(v: UpdateView): { line: AboutLine; action: AboutAction; busy: boolean } {
  switch (v.status) {
    case "off":
      return { line: "off", action: null, busy: false };
    case "checking":
      return { line: "checking", action: null, busy: true };
    case "downloading":
      return { line: "downloading", action: null, busy: true };
    case "ready":
      return { line: "ready", action: "restart", busy: false };
    case "error":
      if (v.newApp?.moved) return afterMove(v);
      return { line: "failed", action: "check", busy: false };
    case "idle":
      if (v.newApp?.moved) return afterMove(v);
      if (v.newer) {
        if (v.how === "package") return { line: "download", action: "download", busy: false };
        if (v.how === "repository") return { line: "systemUpdates", action: "check", busy: false };
        if (v.how === "store") return { line: "store", action: null, busy: false };
        return { line: "rollingOut", action: "check", busy: false };
      }
      return { line: v.checkedAt === null ? "notChecked" : "upToDate", action: "check", busy: false };
  }
}
