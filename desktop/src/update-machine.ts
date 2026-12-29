import { ROLLOUT_DEFAULT_DAYS, rolloutDays } from "@/lib/desktop/rollout";
import type { WhatsNew } from "@/lib/desktop/whats-new";
import { newer } from "@/lib/semver";
import { SOURCE_URL } from "@/lib/site";

/**
 * The update check's lifecycle and rules (docs/product/desktop.md#updates), pure so they are tested as tables; the
 * driver is updates.ts. One state is the truth: off (a build without a feed), idle, checking, downloading, ready to
 * install on restart, or error. A check says who started it: the app on its own (`auto`), the menu's "Check for
 * Updates…" (`menu`, which answers in a dialog) or Settings → About (`settings`, which shows its outcome in the page).
 * Either of the last two answers even when there is nothing to do, and skips the staged rollout.
 */

export type CheckBy = "auto" | "menu" | "settings";

export type UpdateState =
  | { status: "off" }
  | { status: "idle" }
  | { status: "checking"; by: CheckBy }
  | { status: "downloading"; by: CheckBy }
  | { status: "ready" }
  | { status: "error"; message: string };

export type UpdateEvent =
  | { type: "enabled" }
  | { type: "check"; by: CheckBy }
  /** Nothing to install now: up to date, held by the rollout, or left to the system's own updates. */
  | { type: "none" }
  | { type: "found" }
  | { type: "downloaded" }
  | { type: "failed"; message: string };

export function transition(s: UpdateState, e: UpdateEvent): UpdateState {
  switch (s.status) {
    case "off":
      return e.type === "enabled" ? { status: "idle" } : s;
    case "idle":
    case "error":
      return e.type === "check" ? { status: "checking", by: e.by } : s;
    case "checking":
      if (e.type === "none") return { status: "idle" };
      if (e.type === "found") return { status: "downloading", by: s.by };
      if (e.type === "downloaded") return { status: "ready" };
      return e.type === "failed" ? { status: "error", message: e.message } : s;
    case "downloading":
      if (e.type === "downloaded") return { status: "ready" };
      if (e.type === "none") return { status: "idle" };
      return e.type === "failed" ? { status: "error", message: e.message } : s;
    case "ready":
      return s;
  }
}

/** Whether a new check may start (none runs, and nothing waits for a restart). */
export const canCheck = (s: UpdateState) => s.status === "idle" || s.status === "error";
/** Who started the running check, or null when none runs. */
const startedBy = (s: UpdateState): CheckBy | null => (s.status === "checking" || s.status === "downloading" ? s.by : null);
/** Whether the running check was asked for (the menu or Settings): it skips the rollout and its outcome is shown. */
export const isManual = (s: UpdateState) => {
  const by = startedBy(s);
  return by === "menu" || by === "settings";
};
/** Whether the running check answers in native dialogs: only the menu's, since Settings shows its outcome itself. */
export const answersInDialog = (s: UpdateState) => startedBy(s) === "menu";

/**
 * The staged rollout: every copy keeps a random group from 0 to 6 on this computer (never sent anywhere), and a new
 * version reaches group N after N sevenths of the rollout's days (the feed's `rolloutDays`, set in the admin console;
 * a week when the feed doesn't say), so a bad release reaches a seventh of the copies first. 0 days: every copy at
 * once. A check from the menu skips it.
 */
export const ROLLOUT_GROUPS = 7;
const DAY = 24 * 60 * 60 * 1000;

/** A stored group, or null when there is none yet or it isn't one. */
export function rolloutGroup(raw: unknown): number | null {
  const g = (raw as { group?: unknown } | null)?.group;
  return typeof g === "number" && Number.isInteger(g) && g >= 0 && g < ROLLOUT_GROUPS ? g : null;
}

/** Whether a release published on `date` (YYYY-MM-DD), rolled out over `days`, still waits for this copy's group at `now`. */
export function heldByRollout(group: number, date: string, now: number, days: number = ROLLOUT_DEFAULT_DAYS): boolean {
  const published = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(published)) return false;
  return now - published < ((group * days) / ROLLOUT_GROUPS) * DAY;
}

/**
 * The feed's `latest.json` (web/src/lib/changelog/update-feed.ts), checked: every address must be on github.com.
 * `rolloutDays` is null when the feed doesn't say, `native` (the new app's newest release) while there is none.
 */
export type Latest = { version: string; name: string | null; url: string; date: string; rolloutDays: number | null; native: { version: string; url: string } | null; appimage: string | null; sums: string | null };

const GITHUB = (v: unknown): v is string => typeof v === "string" && v.startsWith("https://github.com/");

/** The new app's release, checked: its page is that version's in our own repository. Null when it isn't one. */
export function nativeOf(raw: unknown): { version: string; url: string } | null {
  const o = raw as Record<string, unknown> | null | undefined;
  return typeof o?.version === "string" && /^\d+\.\d+\.\d+$/.test(o.version) && SOURCE_URL && o.url === `${SOURCE_URL}/releases/tag/v${o.version}` ? { version: o.version, url: o.url } : null;
}

export function parseLatest(json: unknown): Latest | null {
  const o = json as Record<string, unknown> | null;
  if (!o || typeof o !== "object") return null;
  const version = typeof o.version === "string" && /^\d+\.\d+\.\d+$/.test(o.version) ? o.version : null;
  const date = typeof o.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(o.date) ? o.date : null;
  if (!version || !date || !GITHUB(o.url)) return null;
  const name = typeof o.name === "string" && o.name.trim() ? o.name.trim().slice(0, 100) : null;
  const both = GITHUB(o.appimage) && GITHUB(o.sums);
  return { version, name, url: o.url, date, rolloutDays: rolloutDays(o.rolloutDays), native: nativeOf(o.native), appimage: both ? (o.appimage as string) : null, sums: both ? (o.sums as string) : null };
}

/** A file's SHA-256 in a SHA256SUMS.txt (`<hash>  <name>` lines), or null when it isn't listed. */
export function sumFor(text: string, file: string): string | null {
  for (const line of text.split("\n")) {
    const m = /^([0-9a-f]{64}) [ *](.+)$/.exec(line.trim());
    if (m && m[2] === file) return m[1];
  }
  return null;
}

/**
 * What's new after an update (docs/product/desktop.md#whats-new-after-an-update): which notes the dialog asks for, from
 * the version last seen (whats-new.json, written when the dialog closes) and the running one. `{ since }` asks for the
 * releases after it; `{ since: null }`, only the running version's: a copy with no record that was used before (its
 * rollout group exists), i.e. one updated from a version without the dialog. null: nothing to show, a fresh install
 * included.
 */
export function whatsNewSince(raw: unknown, usedBefore: boolean, running: string): { since: string | null } | null {
  const seen = (raw as { seen?: unknown } | null)?.seen;
  if (typeof seen === "string" && /^\d+\.\d+\.\d+(?:-[\w.]+)?$/.test(seen)) return newer(running, seen) ? { since: seen.replace(/-.*$/, "") } : null;
  return usedBefore ? { since: null } : null;
}

/** The feed's notes cut to what the dialog shows: the releases after `since`, or only the running version's when null. */
export function pickWhatsNew(notes: WhatsNew, since: string | null): WhatsNew | null {
  const releases = notes.releases.filter((r) => (since ? newer(r.version, since) : r.version === notes.version));
  return releases.length ? { version: notes.version, releases } : null;
}

/** The repository files a `.deb` or `.rpm` writes when it adds our repository (packaging/linux/). */
export const REPO_FILES = ["/etc/apt/sources.list.d/neuralgtr.sources", "/etc/yum.repos.d/neuralgtr.repo"];

/**
 * How this Linux copy updates: an AppImage replaces itself; a Snap from the store updates through it; a `.deb` or `.rpm`
 * with our repository through the system's updates; any other copy is told when a new version is out: a zip, a package whose
 * repository was removed, a Snap installed from a file (its revision is x1, x2, ...), and a Flatpak, which is on no store yet.
 */
export type LinuxInstall = "appimage" | "store" | "repository" | "package";

export function linuxInstall(env: Record<string, string | undefined>, exists: (path: string) => boolean): LinuxInstall {
  if (env.APPIMAGE) return "appimage";
  if (env.FLATPAK_ID) return "package";
  if (env.SNAP) return /^\d+$/.test(env.SNAP_REVISION ?? "") ? "store" : "package";
  return REPO_FILES.some(exists) ? "repository" : "package";
}
