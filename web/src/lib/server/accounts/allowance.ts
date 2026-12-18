import "server-only";

/**
 * The usage allowance's database side (docs/product/accounts.md#usage-allowance): model time spent per account,
 * per guest network and for the whole site, in 10-minute buckets (`spend`), and the status the gate checks.
 * The arithmetic is in lib/accounts/allowance.ts.
 */

import type { AdminSettings } from "@/lib/accounts/types";
import { BUCKET_MS, WEEK_MS, WINDOW_MS, bucketOf, meter, type AllowanceMeter, type AllowanceStatus, type SpendBucket } from "@/lib/accounts/allowance";
import { keyedHash } from "@/lib/server/sharing/crypto";
import { all, run } from "./db";

export const SITE = "site";
/** The hosted GPUs' billed awake time (lib/server/hosting-budget.ts), kept for the month like the site's. */
export const GPU = "gpu";
/** Past this share of the site's monthly cap guests stop, so accounts keep what is left. */
export const GUEST_SITE_SHARE = 0.8;

const KEEP_MS = 8 * 24 * 60 * 60_000;
const KEEP_SITE_MS = 40 * 24 * 60 * 60_000;

export const accountSubject = (userId: string) => `u:${userId}`;
/** A guest's subject: a keyed hash of its network (the address, or its IPv6 /64), so no address is stored. */
export const guestSubject = (network: string) => `g:${keyedHash("allowance-guest", network).slice(0, 32)}`;

const minutes = (n: number) => n * 60_000;

async function buckets(subject: string, since: number): Promise<SpendBucket[]> {
  const rows = await all<{ bucket: number; ms: number }>("SELECT bucket, ms FROM spend WHERE subject = ? AND bucket >= ?", subject, bucketOf(since));
  return rows.map((r) => ({ bucket: Number(r.bucket), ms: Number(r.ms) }));
}

/** The allowance of an account (`guest` false) or a guest network right now, by the site's settings. */
export async function allowanceStatus(subject: string, guest: boolean, settings: AdminSettings, now = Date.now()): Promise<AllowanceStatus> {
  const windowMin = guest ? settings.guestWindow : settings.allowanceWindow;
  const weekMin = guest ? 0 : settings.allowanceWeek;
  if (!windowMin && !weekMin) return { window: null, week: null };
  const rows = await buckets(subject, now - (weekMin ? WEEK_MS : WINDOW_MS));
  return {
    window: windowMin ? meter(rows, now, WINDOW_MS, minutes(windowMin)) : null,
    week: weekMin ? meter(rows, now, WEEK_MS, minutes(weekMin)) : null,
  };
}

/** Start of the current UTC month. */
export const monthStart = (now = Date.now()) => {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
};

/** Start of the next UTC month, when the site's monthly cap starts over. */
export const monthEnd = (now = Date.now()) => {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
};

/** The site's spend this UTC month against its cap, or null when there is no cap. */
export async function siteMonth(settings: AdminSettings, now = Date.now()): Promise<AllowanceMeter | null> {
  if (!settings.siteMonthHours) return null;
  const start = monthStart(now);
  const usedMs = (await buckets(SITE, start)).filter((b) => b.bucket >= start).reduce((s, b) => s + b.ms, 0);
  const limitMs = settings.siteMonthHours * 60 * 60_000;
  return { limitMs, usedMs, resetsAt: usedMs >= limitMs ? monthEnd(now) : null };
}

let prunedAt = 0;

/** Adds `ms` of billed GPU time to this month's meter (lib/server/hosting-budget.ts). */
export async function recordGpu(ms: number, now = Date.now()): Promise<void> {
  if (!(ms > 0)) return;
  await run(
    "INSERT INTO spend (subject, bucket, ms) VALUES (?, ?, ?) ON CONFLICT (subject, bucket) DO UPDATE SET ms = spend.ms + excluded.ms",
    GPU,
    bucketOf(now),
    Math.round(ms),
  );
}

/** Billed GPU time this UTC month, ms. */
export async function gpuMonthMs(now = Date.now()): Promise<number> {
  const start = monthStart(now);
  return (await buckets(GPU, start)).filter((b) => b.bucket >= start).reduce((s, b) => s + b.ms, 0);
}

/** Adds `ms` of model time to `subject` (null: the site only, e.g. an admin) and to the site total. */
export async function recordSpend(subject: string | null, ms: number, now = Date.now()): Promise<void> {
  if (!(ms > 0)) return;
  const bucket = bucketOf(now);
  for (const s of subject ? [subject, SITE] : [SITE]) {
    await run(
      "INSERT INTO spend (subject, bucket, ms) VALUES (?, ?, ?) ON CONFLICT (subject, bucket) DO UPDATE SET ms = spend.ms + excluded.ms",
      s,
      bucket,
      Math.round(ms),
    );
  }
  // Old buckets go at most once an hour: nothing reads account rows past a week or site and GPU rows past a month.
  if (now - prunedAt > 60 * 60_000) {
    prunedAt = now;
    await run("DELETE FROM spend WHERE (subject NOT IN (?, ?) AND bucket < ?) OR bucket < ?", SITE, GPU, now - KEEP_MS - BUCKET_MS, now - KEEP_SITE_MS);
  }
}
