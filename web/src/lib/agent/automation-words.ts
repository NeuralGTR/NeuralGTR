/**
 * Automations in words for the native app (docs/product/desktop-core.md#automations): its window asks the app's host, so
 * schedules, cron, time zones and dates are read by the same code as in the web app's dialog
 * (app/crates/ngtr-app/src/automations.rs).
 */

import { checkSchedule, describeSchedule, MAX_AUTOMATIONS, nextRuns, scriptLine, type Schedule } from "./automations";
import { formatter } from "@/lib/i18n/core";

/** How many of the next runs the form shows. */
export const RUNS_SHOWN = 3;
/** The time zone a new cron schedule starts with. */
export const ownTimeZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

export interface AutomationWords {
  /** By automation: its schedule, when it runs next, its script's line, and when each of its runs was (`full`). */
  list: Record<string, { schedule: string; next: string | null; script: string | null; runs: string[] }>;
  /** What the schedule in the form means, or what is wrong with it. */
  draft: { words: string; runs: string[] } | { error: string } | null;
  /** Sunday to Saturday. */
  days: string[];
  timeZone: string;
  /** What the time zone of a cron schedule can be; empty while no such schedule is in the form. */
  zones: string[];
}

type Asked = { id: string; schedule: Schedule; nextAt: number | null; script?: string; runs: number[] };

function meaning(schedule: unknown, now: number): AutomationWords["draft"] {
  try {
    const good = checkSchedule(schedule);
    const when = (at: number) => formatter().dateTime(new Date(at), { weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" });
    return { words: describeSchedule(good), runs: nextRuns(good, now, RUNS_SHOWN).map(when) };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

export function automationWords(a: { list?: unknown; draft?: unknown }, now = Date.now()): AutomationWords {
  const list = (Array.isArray(a.list) ? (a.list as Asked[]) : []).slice(0, MAX_AUTOMATIONS);
  const day = (d: number) => formatter().dateTime(Date.UTC(2026, 10, 1 + d, 12), { weekday: "short", timeZone: "UTC" });
  return {
    list: Object.fromEntries(
      list.map((one) => [
        one.id,
        {
          schedule: describeSchedule(one.schedule),
          next: one.nextAt ? formatter().dateTime(new Date(one.nextAt), "weekdayTime") : null,
          script: one.script ? scriptLine(one.script) : null,
          runs: one.runs.map((at) => formatter().dateTime(new Date(at), "full")),
        },
      ]),
    ),
    draft: a.draft ? meaning(a.draft, now) : null,
    days: [0, 1, 2, 3, 4, 5, 6].map(day),
    timeZone: ownTimeZone(),
    zones: (a.draft as Partial<Schedule> | undefined)?.kind === "cron" ? ["UTC", ...Intl.supportedValuesOf("timeZone").filter((z) => z !== "UTC")] : [],
  };
}
