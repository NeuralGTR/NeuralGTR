/**
 * Counting installed copies of the desktop app without identifying one (docs/product/analytics.md#app-installs), the
 * way Chrome's updater does: at most once a day a copy says how many days ago it last did so, its version, and the
 * version it was on then. The server only adds one to that day's total for those words. The days since last time are
 * what make the numbers exact: a copy is counted on its first report inside a range and skipped on its later ones, so
 * nothing has to tell two copies apart. Shared by the desktop app, the server and the console; pure, so it is tested.
 */

/** Days since a copy last reported stop growing here: the longest range the console shows, and no finer than it needs. */
export const MAX_GAP = 30;
/** The stored gap of a copy that had never reported: a new install. */
export const NEW_COPY = -1;

const DAY_MS = 86_400_000;
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,5}(?:-[0-9A-Za-z.]{1,20})?$/;

/** A UTC day as a whole number, so days subtract. */
export const dayOf = (ms: number) => Math.floor(ms / DAY_MS);
export const dayText = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);

/** One report: `gap` is the days since the last one (0 only when the version changed that same day), `NEW_COPY` for a first. */
export interface InstallPing {
  version: string;
  gap: number;
  /** The version it last reported, when that was another one. */
  from: string | null;
}

/** What a copy remembers of its last report. */
export interface LastPing {
  day: number;
  version: string;
}

export function parseLastPing(raw: unknown): LastPing | null {
  const r = raw as Partial<LastPing> | null;
  return r && typeof r === "object" && Number.isInteger(r.day) && typeof r.version === "string" && VERSION.test(r.version) ? { day: r.day!, version: r.version } : null;
}

/**
 * What a copy reports now, or null when it already did today. `used` says the app was here before it ever reported
 * (an update from a version that didn't count), which is a copy coming back after a long while, not a new install.
 */
export function nextPing(last: LastPing | null, today: number, version: string, used: boolean): InstallPing | null {
  if (!last) return { version, gap: used ? MAX_GAP : NEW_COPY, from: null };
  const from = last.version === version ? null : last.version;
  // A clock set back reads as today: nothing to add unless the version changed.
  const gap = Math.min(MAX_GAP, Math.max(0, today - last.day));
  return gap === 0 && !from ? null : { version, gap, from };
}

/** A report as it arrives, checked; null for anything else. */
export function parsePing(raw: unknown): InstallPing | null {
  const r = raw as Partial<InstallPing> | null;
  if (!r || typeof r !== "object" || typeof r.version !== "string" || !VERSION.test(r.version)) return null;
  if (!Number.isInteger(r.gap) || r.gap! < NEW_COPY || r.gap! > MAX_GAP) return null;
  const from = typeof r.from === "string" && VERSION.test(r.from) && r.from !== r.version ? r.from : null;
  if (r.gap === 0 && !from) return null;
  return { version: r.version, gap: r.gap!, from: r.gap === NEW_COPY ? null : from };
}

export const INSTALL_TARGET = /^(darwin|win32|linux)-(x64|arm64)$/;

/** One stored total: how many copies said the same thing on the same day. */
export interface InstallRow {
  day: number;
  platform: string;
  arch: string;
  version: string;
  from: string;
  gap: number;
  copies: number;
}

export interface ActiveCopies {
  total: number;
  /** By the version each copy is on now, most used first. */
  versions: { version: string; copies: number }[];
  systems: { platform: string; arch: string; copies: number }[];
  /** First reports in the range. */
  installed: number;
  /** Version changes in the range. */
  updated: number;
}

/**
 * The copies used in the `days` days that end with `end`, each once, under the version it was on last. A report is a
 * copy's first in the range when its last one was before the range began; a later one that changed version moves the
 * copy from the old version to the new.
 */
export function activeCopies(rows: readonly InstallRow[], end: number, days: number): ActiveCopies {
  const start = end - days + 1;
  const versions = new Map<string, number>();
  const systems = new Map<string, number>();
  const add = (m: Map<string, number>, k: string, n: number) => m.set(k, (m.get(k) ?? 0) + n);
  let total = 0;
  let installed = 0;
  let updated = 0;
  for (const r of rows) {
    if (r.day < start || r.day > end) continue;
    if (r.gap === NEW_COPY) installed += r.copies;
    if (r.from) updated += r.copies;
    const first = r.gap === NEW_COPY || r.gap > r.day - start;
    if (first) {
      total += r.copies;
      add(versions, r.version, r.copies);
      add(systems, `${r.platform}-${r.arch}`, r.copies);
    } else if (r.from) {
      add(versions, r.version, r.copies);
      add(versions, r.from, -r.copies);
    }
  }
  const ranked = (m: Map<string, number>) => [...m].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? 1 : -1));
  return {
    total,
    versions: ranked(versions).map(([version, copies]) => ({ version, copies })),
    systems: ranked(systems).map(([id, copies]) => ({ platform: id.split("-")[0], arch: id.split("-")[1], copies })),
    installed,
    updated,
  };
}

/** The console's ranges: today, and the last 7 or 30 days with today. */
export const INSTALL_RANGES = { today: 1, "7d": 7, "30d": 30 } as const;
export type InstallRange = keyof typeof INSTALL_RANGES;
export const isInstallRange = (v: string | null): v is InstallRange => v !== null && Object.hasOwn(INSTALL_RANGES, v);

/** What `GET /api/admin/installs` answers. */
export interface InstallsReport {
  range: InstallRange;
  now: ActiveCopies;
  /** Copies used in the range just before. */
  before: number;
  /** Copies used on each of the last 30 days (UTC). */
  series: { at: string; copies: number }[];
  /** The first day still counted (totals are kept 13 months), YYYY-MM-DD; null when nothing has been yet. */
  since: string | null;
  /** Every new install since then. */
  installedEver: number;
  /** The newest released version, to mark who is up to date. */
  latest: string | null;
  /** Signed-in devices used in the last 30 days, by app and version, whether or not their version counts installs. */
  devices: { app: "desktop" | "ngtr"; version: string; devices: number }[];
  /** Downloads of each release's installers from GitHub, newest first; null when GitHub couldn't be reached. */
  downloads: ReleaseDownloads[] | null;
  /** npm's downloads of `ngtr` in the last 7 days by version; null when npm couldn't be reached. */
  ngtr: { version: string; downloads: number }[] | null;
}

export interface SystemDownloads {
  mac: number;
  windows: number;
  linux: number;
}

export interface ReleaseDownloads extends SystemDownloads {
  version: string;
  date: string;
}

/** One number per system, and all of them together. */
export type SystemTotals = SystemDownloads & { total: number };

/** Copies opened for the first time since counting began, each once: as near to people who installed it as can be told. */
export interface EverInstalled extends SystemTotals {
  /** The first day counted, YYYY-MM-DD; null when nothing has been yet. */
  since: string | null;
}

/** Every release's downloads together, by system and in all. */
export function allDownloads(releases: readonly ReleaseDownloads[]): SystemTotals {
  const sum = (system: keyof SystemDownloads) => releases.reduce((n, r) => n + r[system], 0);
  const [mac, windows, linux] = [sum("mac"), sum("windows"), sum("linux")];
  return { mac, windows, linux, total: mac + windows + linux };
}
