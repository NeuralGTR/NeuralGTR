/**
 * The analytics report the admin console shows (docs/product/analytics.md#the-console): the question it asks
 * (range, time zone, filters) checked once where it enters the API, and the answer's shape. Shared by the route,
 * the store and the console section.
 */

import type { Area, Vital } from "./events";

export const RANGES = ["today", "24h", "7d", "30d", "90d", "12m"] as const;
export type RangeId = (typeof RANGES)[number];

export type Bucket = "hour" | "day" | "week" | "month";

/** The dimensions a breakdown can be by, and so the filters a report can have (each is one column). */
export const DIMENSIONS = ["area", "path", "referrer_host", "utm_source", "utm_medium", "utm_campaign", "country", "region", "city", "device", "browser", "os", "language"] as const;
export type Dimension = (typeof DIMENSIONS)[number];

export interface ReportQuery {
  range: RangeId;
  from: number;
  to: number;
  bucket: Bucket;
  /** IANA time zone the console is in: days and hours are counted in it. */
  tz: string;
  /** Exact matches on dimensions; "" is "none" (a direct visit, an unknown country). */
  filters: Partial<Record<Dimension, string>>;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const validZone = (tz: string) => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

/** Midnight today in `tz`, as epoch ms (the zone's offset now; a DST change that day moves it by its hour). */
export function startOfDay(now: number, tz: string): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" })
      .formatToParts(new Date(now))
      .map((p) => [p.type, Number(p.value)]),
  );
  const wall = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  const offset = wall - Math.floor(now / 1000) * 1000;
  return Date.UTC(parts.year, parts.month - 1, parts.day) - offset;
}

/** Reads a report question from the console's address. Unknown ranges, zones and filters fall back or are dropped. */
export function parseReportQuery(params: URLSearchParams, now = Date.now()): ReportQuery {
  const range = (RANGES as readonly string[]).includes(params.get("range") ?? "") ? (params.get("range") as RangeId) : "7d";
  const tzRaw = params.get("tz") ?? "UTC";
  const tz = tzRaw.length <= 64 && validZone(tzRaw) ? tzRaw : "UTC";
  const filters: ReportQuery["filters"] = {};
  for (const d of DIMENSIONS) {
    const v = params.get(`f.${d}`);
    if (v !== null) filters[d] = v.slice(0, 300);
  }
  const span = { today: 0, "24h": DAY, "7d": 7 * DAY, "30d": 30 * DAY, "90d": 90 * DAY, "12m": 365 * DAY }[range];
  const from = range === "today" ? startOfDay(now, tz) : now - span;
  const bucket: Bucket = range === "today" || range === "24h" ? "hour" : range === "12m" ? "month" : range === "90d" ? "week" : "day";
  // `to` is exclusive, so a row written this very millisecond is still in.
  return { range, from, to: now + 1, bucket, tz, filters };
}

export interface Totals {
  visitors: number;
  visits: number;
  pageviews: number;
  /** Share of visits with one pageview, 0..1. */
  bounceRate: number;
  /** Mean visit length in ms. */
  visitDuration: number;
  viewsPerVisit: number;
}

export interface Row {
  key: string;
  visitors: number;
  views: number;
}

export interface PageRow extends Row {
  /** Mean ms visible, from page leaves. */
  timeOnPage: number | null;
}

export interface EventRow {
  name: string;
  events: number;
  visitors: number;
  props: { key: string; value: string; events: number }[];
}

export interface VitalRow {
  name: Vital;
  p75: number;
  samples: number;
  good: number;
  poor: number;
}

export interface AnalyticsReport {
  query: { range: RangeId; bucket: Bucket; tz: string; filters: ReportQuery["filters"] };
  totals: Totals;
  previous: Totals;
  series: { at: string; visitors: number; pageviews: number }[];
  pages: PageRow[];
  entryPages: Row[];
  exitPages: Row[];
  areas: Row[];
  sources: Row[];
  utmSources: Row[];
  utmMediums: Row[];
  utmCampaigns: Row[];
  countries: Row[];
  regions: Row[];
  cities: Row[];
  devices: Row[];
  browsers: Row[];
  systems: Row[];
  languages: Row[];
  screens: Row[];
  events: EventRow[];
  vitals: VitalRow[];
  slowPages: { path: string; name: Vital; p75: number; samples: number }[];
}

/** People by whether they were signed in; `unknown` opened the app before that was counted. */
export interface PeopleCount {
  total: number;
  signedIn: number;
  guests: number;
  unknown: number;
}

/** How many people use the app (docs/product/analytics.md#people), for the console's Overview. */
export interface PeopleReport {
  query: { range: RangeId; bucket: Bucket };
  /** In the app in the last 5 minutes. */
  live: number;
  now: PeopleCount;
  /** People in the range before (for today: yesterday up to this time). */
  before: number;
  series: ({ at: string } & PeopleCount)[];
  /** People per area opened (`site`, `docs`, `app`) and per app event. */
  did: { id: string; people: number }[];
  sources: Row[];
  countries: Row[];
}

export type { Area };
