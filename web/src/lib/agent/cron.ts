/**
 * Cron schedules for automations (docs/product/code.md#cron-schedules): the usual five fields (minute, hour, day of
 * the month, month, day of the week) read in a time zone the user picks, not the computer's. Pure: `Intl` knows the
 * zones and their clock changes.
 *
 * As in cron itself, when both day fields are given, either one matching is enough. A time the clocks skip in spring
 * runs right after the change; one that comes twice in autumn runs once.
 */

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const MACROS: Record<string, string> = {
  "@hourly": "0 * * * *",
  "@daily": "0 0 * * *",
  "@midnight": "0 0 * * *",
  "@weekly": "0 0 * * 0",
  "@monthly": "0 0 1 * *",
  "@yearly": "0 0 1 1 *",
  "@annually": "0 0 1 1 *",
};

export interface Cron {
  /** Minutes of the day it runs at, in order. */
  times: number[];
  /** Days of the month, months (1-12) and weekdays (0 = Sunday); null where the field is `*`. */
  days: Set<number> | null;
  months: Set<number> | null;
  weekdays: Set<number> | null;
}

/** One field as its values, or null for one that isn't valid. `names` stand for low, low + 1, … */
function field(text: string, low: number, high: number, names: string[] = []): Set<number> | null {
  const out = new Set<number>();
  const value = (s: string) => {
    const at = names.indexOf(s.toLowerCase());
    return at >= 0 ? at + low : /^\d{1,2}$/.test(s) ? Number(s) : NaN;
  };
  for (const part of text.split(",")) {
    const m = /^(\*|[^/-]+)(?:-([^/-]+))?(?:\/(\d{1,2}))?$/.exec(part);
    if (!m || (m[1] === "*" && m[2] !== undefined)) return null;
    const step = m[3] === undefined ? 1 : Number(m[3]);
    const from = m[1] === "*" ? low : value(m[1]);
    // "5/15" means from 5 on, as "5-59/15".
    const to = m[2] !== undefined ? value(m[2]) : m[1] === "*" || m[3] !== undefined ? high : from;
    if (!(step >= 1) || !(from >= low) || !(to <= high) || !(from <= to)) return null;
    for (let v = from; v <= to; v += step) out.add(v);
  }
  return out;
}

/** The expression read, or null when it isn't one. */
export function parseCron(expression: string): Cron | null {
  const text = expression.trim();
  const parts = (MACROS[text.toLowerCase()] ?? text).split(/\s+/);
  if (parts.length !== 5) return null;
  const minutes = field(parts[0], 0, 59);
  const hours = field(parts[1], 0, 23);
  const days = field(parts[2], 1, 31);
  const months = field(parts[3], 1, 12, MONTHS);
  // 7 is Sunday too, as 0 is.
  const weekdays = field(parts[4], 0, 7, DAYS);
  if (!minutes || !hours || !days || !months || !weekdays) return null;
  const times = [...hours].flatMap((h) => [...minutes].map((m) => h * 60 + m)).sort((a, b) => a - b);
  return {
    times,
    days: parts[2].startsWith("*") && days.size === 31 ? null : days,
    months: months.size === 12 ? null : months,
    weekdays: parts[4].startsWith("*") && weekdays.size === 8 ? null : new Set([...weekdays].map((d) => d % 7)),
  };
}

/** The shortest time between two runs, in minutes. */
export function shortestGap(c: Cron): number {
  const wrap = c.times[0] + 1440 - c.times[c.times.length - 1];
  return Math.min(wrap, ...c.times.slice(1).map((t, i) => t - c.times[i]));
}

const formats = new Map<string, Intl.DateTimeFormat>();
function clock(timeZone: string): Intl.DateTimeFormat {
  let f = formats.get(timeZone);
  if (!f) {
    // Only read apart below, never shown.
    f = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
    formats.set(timeZone, f);
  }
  return f;
}

export function validTimeZone(timeZone: string): boolean {
  try {
    clock(timeZone);
    return true;
  } catch {
    return false;
  }
}

/** What clocks in the zone show at `at`, as if it were UTC. */
function wall(at: number, timeZone: string): number {
  const p = Object.fromEntries(clock(timeZone).formatToParts(at).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}

/** The moment clocks in the zone show `shown` (as UTC); the first of two, or just after a skipped one. */
function moment(shown: number, timeZone: string): number {
  const day = 86_400_000;
  const before = wall(shown - day, timeZone) - (shown - day);
  const after = wall(shown + day, timeZone) - (shown + day);
  const fits = [shown - before, shown - after].filter((at) => wall(at, timeZone) === shown);
  return fits.length ? Math.min(...fits) : shown - before;
}

/** The first run strictly after `after`, or null when there is none in the next eight years (February 30th). */
export function nextCron(c: Cron, timeZone: string, after: number): number | null {
  const start = new Date(wall(after, timeZone));
  for (let i = 0; i <= 8 * 366; i++) {
    const d = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate() + i));
    if (c.months && !c.months.has(d.getUTCMonth() + 1)) continue;
    const day = c.days?.has(d.getUTCDate());
    const weekday = c.weekdays?.has(d.getUTCDay());
    if (c.days && c.weekdays ? !day && !weekday : day === false || weekday === false) continue;
    const next = c.times.map((t) => moment(d.getTime() + t * 60_000, timeZone)).filter((at) => at > after);
    if (next.length) return Math.min(...next);
  }
  return null;
}
