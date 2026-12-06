/**
 * Named `Intl` formats (docs/product/i18n.md#formatting), so a date or number looks the same everywhere it's shown:
 * `format.dateTime(d, "short")`, `format.number(n, "compact")`, `{when, date, short}` inside a message.
 * Each is an `Intl.DateTimeFormat`, `Intl.NumberFormat` or `Intl.ListFormat` option set; the locale decides the rest.
 */

import type { Formats } from "use-intl/core";

export const formats = {
  dateTime: {
    /** 30 Nov 2026 */
    short: { day: "numeric", month: "short", year: "numeric" },
    /** 14:05 / 2:05 PM */
    time: { hour: "numeric", minute: "2-digit" },
    /** 30 Nov 2026, 14:05 */
    full: { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" },
    /** Mon 14:05 */
    weekdayTime: { weekday: "short", hour: "numeric", minute: "2-digit" },
    /** 30 Nov, 14 */
    hourDay: { day: "numeric", month: "short", hour: "numeric" },
  },
  number: {
    /** 1.2K */
    compact: { notation: "compact", maximumFractionDigits: 1 },
    /** 42% (from 0.42) */
    percent: { style: "percent", maximumFractionDigits: 0 },
  },
  list: {
    /** a, b and c */
    and: { type: "conjunction" },
    /** a, b or c */
    or: { type: "disjunction" },
    /** a, b, c (a plain list, no "and") */
    unit: { type: "unit", style: "short" },
  },
} satisfies Formats;

/**
 * use-intl reports a missing `timeZone` once per format. We leave it unset on purpose: dates of the user's own data
 * show in the zone of the device that shows them. Every other error is reported as usual.
 */
export function ignoreTimeZoneFallback(error: { code: string; message: string }) {
  if (error.code !== "ENVIRONMENT_FALLBACK") console.error(error.message);
}
