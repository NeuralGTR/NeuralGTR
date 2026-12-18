/**
 * How long a new desktop release takes to reach every installed copy (docs/product/desktop.md#updates). The admin
 * console sets it (AdminSettings `updateRolloutDays`, `updateReleasedToAll`), the update feed sends it in `latest.json`
 * as `rolloutDays`, and each copy waits its turn in desktop/src/update-machine.ts. Shared by the website and the desktop
 * app.
 */

/** What a copy waits when the feed doesn't say (a feed without accounts, or one from before this setting). */
export const ROLLOUT_DEFAULT_DAYS = 7;
export const ROLLOUT_MAX_DAYS = 14;

/** A rollout length as sent or stored: a whole number of days from 0 (everyone at once) to ROLLOUT_MAX_DAYS, or null. */
export function rolloutDays(raw: unknown): number | null {
  return typeof raw === "number" && Number.isInteger(raw) && raw >= 0 && raw <= ROLLOUT_MAX_DAYS ? raw : null;
}

/** What the feed sends for `version`: 0 once an admin released that version to everyone, else the set length. */
export const feedRolloutDays = (days: number, releasedToAll: string | null, version: string) => (releasedToAll === version ? 0 : days);
