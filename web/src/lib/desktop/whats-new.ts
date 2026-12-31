/**
 * What's new after the desktop app updates (docs/product/desktop.md#whats-new-after-an-update): the notes of every
 * release since the version that ran before, shown once in a dialog. The website's update feed answers them
 * (`notes.json`, lib/changelog/release-notes.ts), the main process fetches and checks them (desktop/src/whats-new.ts) and
 * hands them to the page (`updates:whats-new`), which checks them again with the same parser.
 */

/** One release's notes, as the dialog shows them. */
export interface WhatsNewRelease {
  /** `0.4.0`. */
  version: string;
  /** The release's title, e.g. `NeuralGTR 0.4.0`. */
  name: string;
  /** YYYY-MM-DD. */
  date: string;
  /** The release on GitHub. */
  url: string;
  /** The notes as written for users (Markdown); may be empty. */
  notes: string;
}

/** The releases between the version that ran before and this one, newest first. */
export interface WhatsNew {
  /** The version running now. */
  version: string;
  releases: WhatsNewRelease[];
}

/** At most this many releases are listed; a copy that skipped more reads the rest in the changelog. */
export const WHATS_NEW_MAX_RELEASES = 10;
/** A release's notes are cut at this many characters. */
export const WHATS_NEW_MAX_NOTES = 20_000;

const VERSION = /^\d+\.\d+\.\d+$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function release(raw: unknown): WhatsNewRelease | null {
  const o = raw as Record<string, unknown> | null;
  if (!o || typeof o !== "object") return null;
  if (typeof o.version !== "string" || !VERSION.test(o.version)) return null;
  if (typeof o.date !== "string" || !DATE.test(o.date)) return null;
  if (typeof o.url !== "string" || !o.url.startsWith("https://github.com/")) return null;
  const name = typeof o.name === "string" && o.name.trim() ? o.name.trim().slice(0, 100) : o.version;
  const notes = typeof o.notes === "string" ? o.notes.trim().slice(0, WHATS_NEW_MAX_NOTES) : "";
  return { version: o.version, name, date: o.date, url: o.url, notes };
}

/** The feed's or the main process's answer, checked: null when it isn't one or names no release. */
export function parseWhatsNew(raw: unknown): WhatsNew | null {
  const o = raw as Record<string, unknown> | null;
  if (!o || typeof o !== "object" || typeof o.version !== "string" || !VERSION.test(o.version) || !Array.isArray(o.releases)) return null;
  const releases: WhatsNewRelease[] = [];
  for (const r of o.releases.slice(0, WHATS_NEW_MAX_RELEASES)) {
    const ok = release(r);
    if (ok && !releases.some((x) => x.version === ok.version)) releases.push(ok);
  }
  return releases.length ? { version: o.version, releases } : null;
}
