/**
 * What the desktop app shows after an update (docs/product/desktop.md#whats-new-after-an-update):
 * `/updates/desktop/<platform>-<arch>/notes.json?v=<running>` answers the notes of the newest stable releases up to the running
 * version, newest first (lib/desktop/whats-new.ts). The app picks the ones since the version it ran before on its own, so that
 * version never leaves the computer.
 */

import { WHATS_NEW_MAX_NOTES, WHATS_NEW_MAX_RELEASES, type WhatsNew } from "@/lib/desktop/whats-new";
import { newer } from "@/lib/semver";

import type { Release } from "./changelog";

const VERSION = /^v?(\d+\.\d+\.\d+)$/;

/** The notes for a copy that says it runs `current`; null when that is no version. */
export function releaseNotes(releases: Release[], current: string | null): WhatsNew | null {
  const running = current && VERSION.exec(current)?.[1];
  if (!running) return null;
  const picked = releases
    .filter((r) => !r.prerelease)
    .map((r) => ({ r, v: VERSION.exec(r.tag)?.[1] }))
    .filter((x): x is { r: Release; v: string } => !!x.v && !newer(x.v, running))
    .sort((a, b) => (newer(a.v, b.v) ? -1 : newer(b.v, a.v) ? 1 : 0))
    .slice(0, WHATS_NEW_MAX_RELEASES);
  return {
    version: running,
    releases: picked.map(({ r, v }) => ({ version: v, name: r.title, date: r.date, url: r.url, notes: r.notes.slice(0, WHATS_NEW_MAX_NOTES) })),
  };
}
