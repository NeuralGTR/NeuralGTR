import type { SearchInfo } from "@/types/chat";
import { formatter, translator } from "@/lib/i18n/core";

/**
 * Scheduled chats (docs/product/web.md#scheduled-chats): a prompt that runs on a schedule on our servers and leaves
 * its reply in a chat. Shared by the browser and the server: the types, the limits, and when a schedule runs next.
 * Pure (no fetch, no clock): the caller passes the time.
 */

/** How often: every day, on weekdays (Mon-Fri), one day a week, or every few hours. Times are in `tz`. */
export type Cadence =
  | { kind: "daily"; hour: number }
  | { kind: "weekdays"; hour: number }
  | { kind: "weekly"; hour: number; weekday: number }
  | { kind: "hours"; every: number };

/** A schedule as the browser sees it. */
export interface Schedule {
  id: string;
  /** The chat its replies go into (made by the browser when the schedule is). */
  chatId: string;
  title: string;
  prompt: string;
  model: string;
  /** Search the web before each reply (what "the news on X" needs). */
  search: boolean;
  cadence: Cadence;
  /** The user's IANA time zone (`Europe/Lisbon`); `hour` and `weekday` are in it. */
  tz: string;
  paused: boolean;
  /** When it runs next (ms); null while paused. */
  nextRunAt: number | null;
  /** Why the last run failed, if it did (shown on the schedule; the failure also goes into the chat). */
  lastError: string;
  createdAt: number;
}

/** One run's result, picked up by the browser and added to the schedule's chat. */
export interface ScheduleRun {
  id: string;
  scheduleId: string;
  chatId: string;
  at: number;
  prompt: string;
  /** The reply, or "" when the run failed (`error` says why). */
  reply: string;
  error: string;
  model: string;
  /** The web search the reply is grounded on (its numbered sources), when the schedule searched. */
  search?: SearchInfo;
}

/** What the browser sends to make or change a schedule. */
export interface ScheduleInput {
  chatId: string;
  title: string;
  prompt: string;
  model: string;
  search: boolean;
  cadence: Cadence;
  tz: string;
}

/** Fewest hours between runs of an "every few hours" schedule (the minimum interval). */
export const MIN_EVERY_HOURS = 1;
export const MAX_EVERY_HOURS = 24;
export const MAX_PROMPT_CHARS = 4000;
export const MAX_TITLE_CHARS = 120;
export const ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const int = (v: unknown, min: number, max: number): number | null =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : null;

/** A valid IANA time zone name, or null. */
export function validTimeZone(tz: unknown): string | null {
  if (typeof tz !== "string" || !tz || tz.length > 64) return null;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return null;
  }
}

/** Checks a cadence from outside (a request body); null when it isn't one. */
export function parseCadence(raw: unknown): Cadence | null {
  const c = (raw ?? {}) as Record<string, unknown>;
  if (c.kind === "hours") {
    const every = int(c.every, MIN_EVERY_HOURS, MAX_EVERY_HOURS);
    return every === null ? null : { kind: "hours", every };
  }
  const hour = int(c.hour, 0, 23);
  if (hour === null) return null;
  if (c.kind === "daily" || c.kind === "weekdays") return { kind: c.kind, hour };
  if (c.kind === "weekly") {
    const weekday = int(c.weekday, 0, 6);
    return weekday === null ? null : { kind: "weekly", hour, weekday };
  }
  return null;
}

/** Checks a whole schedule from outside; returns the clean input or the reason it was refused. */
export function parseScheduleInput(raw: unknown): ScheduleInput | string {
  const t = translator("chat");
  const b = (raw ?? {}) as Record<string, unknown>;
  const prompt = typeof b.prompt === "string" ? b.prompt.trim() : "";
  if (!prompt) return t("schedules.errors.noPrompt");
  if (prompt.length > MAX_PROMPT_CHARS) return t("schedules.errors.tooLong", { max: MAX_PROMPT_CHARS });
  if (typeof b.chatId !== "string" || !ID_PATTERN.test(b.chatId)) return t("schedules.errors.badChat");
  if (typeof b.model !== "string" || !b.model || b.model.length > 200) return t("schedules.errors.noModel");
  const cadence = parseCadence(b.cadence);
  if (!cadence) return t("schedules.errors.noCadence");
  const tz = validTimeZone(b.tz);
  if (!tz) return t("schedules.errors.badZone");
  const title = (typeof b.title === "string" ? b.title.trim() : "").slice(0, MAX_TITLE_CHARS) || prompt.slice(0, 60);
  return {
    chatId: b.chatId,
    title,
    prompt,
    model: b.model,
    search: b.search !== false,
    cadence,
    tz,
  };
}

/** The wall-clock parts of `at` in `tz`. */
function local(at: number, tz: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(at);
  const part = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return {
    weekday: WEEKDAYS.indexOf(part("weekday") as (typeof WEEKDAYS)[number]),
    hour: Number(part("hour")),
    minute: Number(part("minute")),
  };
}

const QUARTER = 15 * 60_000;

/**
 * The first time after `after` (ms) that `cadence` runs in `tz`: on a whole local hour that matches. Steps through
 * quarter hours, so zones with half- and quarter-hour offsets work, and a daylight-saving jump just moves the run.
 */
export function nextRun(cadence: Cadence, tz: string, after: number): number {
  let t = Math.floor(after / QUARTER) * QUARTER + QUARTER;
  for (let i = 0; i < 8 * 24 * 4; i++, t += QUARTER) {
    const l = local(t, tz);
    if (l.minute !== 0) continue;
    const runs =
      cadence.kind === "hours"
        ? l.hour % cadence.every === 0
        : l.hour === cadence.hour &&
          (cadence.kind === "daily" || (cadence.kind === "weekdays" ? l.weekday >= 1 && l.weekday <= 5 : l.weekday === cadence.weekday));
    if (runs) return t;
  }
  // Unreachable for a valid cadence (every one matches within a week).
  return after + 24 * 3_600_000;
}

const clock = (hour: number) => `${String(hour).padStart(2, "0")}:00`;

/** Sunday to Saturday in the user's language. 2026-11-01 was a Sunday: weekday d is the 1st + d. */
export const weekdayName = (d: number) => formatter().dateTime(Date.UTC(2026, 10, 1 + d, 12), { weekday: "long", timeZone: "UTC" });

/** The time zone here, by its IANA name. */
export const zoneName = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/** "Every day at 08:00", "Every 6 hours", ... */
export function describeCadence(c: Cadence): string {
  const t = translator("chat");
  switch (c.kind) {
    case "daily":
    case "weekdays":
      return t("schedules.cadence", { kind: c.kind, day: "", time: clock(c.hour) });
    case "weekly":
      return t("schedules.cadence", { kind: c.kind, day: weekdayName(c.weekday), time: clock(c.hour) });
    case "hours":
      return t("schedules.everyHours", { count: c.every });
  }
}
