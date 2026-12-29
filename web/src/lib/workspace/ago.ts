import { currentLocale } from "@/lib/i18n/core";

import { AGO_UNITS, type AgoView } from "./protocol";

/** The most there can be of a unit before the next one is used, as `relativeTime` of next-intl picks it. */
const MOST = { second: 59, minute: 60, hour: 24, day: 7, week: 5, month: 12, year: 30 } as const satisfies Record<keyof AgoView, number>;

const made = new Map<string, AgoView>();

/** "3 days ago" for every unit and count, as `format.relativeTime` writes them on the page. */
export function agoWords(locale: string = currentLocale()): AgoView {
  let all = made.get(locale);
  if (!all) {
    const words = (unit: keyof AgoView) => {
      const format = new Intl.RelativeTimeFormat(locale, { numeric: unit === "second" ? "auto" : "always" });
      return Array.from({ length: MOST[unit] + 1 }, (_, n) => format.format(-n, unit));
    };
    made.set(locale, (all = Object.fromEntries(AGO_UNITS.map((u) => [u, words(u)])) as AgoView));
  }
  return all;
}
