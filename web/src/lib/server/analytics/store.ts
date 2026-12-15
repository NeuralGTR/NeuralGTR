import "server-only";

import { randomBytes } from "node:crypto";

import { VITALS, VITAL_THRESHOLDS, type Area, type Beacon, type Vital } from "@/lib/analytics/events";
import type { AnalyticsReport, Dimension, EventRow, PageRow, PeopleCount, PeopleReport, ReportQuery, Row, Totals, VitalRow } from "@/lib/analytics/report";
import { all, get, run } from "@/lib/server/accounts/db";
import { keyedHash } from "@/lib/server/sharing/crypto";

/**
 * The analytics table (docs/product/analytics.md#what-is-stored): writes from the collect route, the console's report,
 * and the rules that keep it small: a visit ends after 30 minutes without a page, rows go after 13 months (the
 * cookie's own limit), and a visitor who turns analytics off has their rows deleted.
 */

/** A visit (session) ends after this long without anything from the visitor, as Google Analytics and Plausible count. */
export const SESSION_GAP_MS = 30 * 60_000;
/** How long rows are kept: 13 months, the longest an audience-measurement cookie may last (CNIL). */
export const KEEP_MS = 395 * 86_400_000;
/** Someone with a page in the app within this long counts as there now. */
const LIVE_MS = 5 * 60_000;

/** The stored form of a visitor's cookie id: keyed, so the table alone can't be matched to a browser. */
export const visitorKey = (cookieId: string) => keyedHash("analytics-visitor", cookieId).slice(0, 32);

export interface Context {
  /** The analytics cookie's id (raw; stored only as `visitorKey`). */
  visitor: string;
  now: number;
  area: Area;
  referrerHost: string;
  referrer: string;
  country: string;
  region: string;
  city: string;
  device: string;
  browser: string;
  os: string;
  /** On the app's pageviews, whether the person was signed in (never who); null where that isn't asked. */
  signedIn: boolean | null;
}

let prunedAt = 0;

/**
 * Stores one beacon. A pageview more than 30 minutes after the visitor's last row, or one that arrives from another
 * site or a campaign link, starts a new visit (its entry page);
 * a leave, event or vital with no visit open is dropped, since it belongs to a page that wasn't counted.
 */
export async function record(b: Beacon, c: Context): Promise<void> {
  const visitor = visitorKey(c.visitor);
  const last = await get<{ session: string; ts: number }>(
    "SELECT session, ts FROM analytics_events WHERE visitor = ? ORDER BY ts DESC, id DESC LIMIT 1",
    visitor,
  );
  // Arriving again from another site or a tagged campaign link starts a new visit, as Google Analytics counts, so the
  // visit is credited to where it really came from.
  const arrived = b.kind === "pageview" && (!!c.referrerHost || Object.values(b.utm).some(Boolean));
  const open = last && !arrived && c.now - Number(last.ts) < SESSION_GAP_MS ? last.session : null;
  if (!open && b.kind !== "pageview") return;
  const session = open ?? randomBytes(12).toString("base64url");
  const entry = !open && b.kind === "pageview" ? 1 : 0;
  // Where the visit came from belongs to its first page; later pages in it are links inside the site.
  const firstPage = entry === 1;
  await run(
    `INSERT INTO analytics_events (ts, kind, area, path, name, value, props, visitor, session, entry, referrer_host, referrer,
       utm_source, utm_medium, utm_campaign, country, region, city, device, browser, os, language, screen, signed_in)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    c.now,
    b.kind,
    c.area,
    b.path,
    b.name,
    b.value,
    Object.keys(b.props).length ? JSON.stringify(b.props) : "",
    visitor,
    session,
    entry,
    firstPage ? c.referrerHost : "",
    firstPage ? c.referrer : "",
    firstPage ? (b.utm.source ?? "") : "",
    firstPage ? (b.utm.medium ?? "") : "",
    firstPage ? (b.utm.campaign ?? "") : "",
    c.country,
    c.region,
    c.city,
    c.device,
    c.browser,
    c.os,
    b.language,
    b.width,
    c.signedIn === null ? null : c.signedIn ? 1 : 0,
  );
  if (c.now - prunedAt > 60 * 60_000) {
    prunedAt = c.now;
    await run("DELETE FROM analytics_events WHERE ts < ?", c.now - KEEP_MS);
  }
}

/** Deletes everything stored for one visitor (they turned analytics off). Returns how many rows went. */
export const forgetVisitor = (cookieId: string) => run("DELETE FROM analytics_events WHERE visitor = ?", visitorKey(cookieId));

// ---- The report -------------------------------------------------------------------------------------------------

/** Columns a filter or breakdown may name: the dimension ids are the column names, checked against this list. */
const COLUMNS: Record<Dimension, string> = {
  area: "area",
  path: "path",
  referrer_host: "referrer_host",
  utm_source: "utm_source",
  utm_medium: "utm_medium",
  utm_campaign: "utm_campaign",
  country: "country",
  region: "region",
  city: "city",
  device: "device",
  browser: "browser",
  os: "os",
  language: "language",
};

/** Filters on where a visit came from match the visit's first page, where they're stored. */
const VISIT_DIMENSIONS = new Set<Dimension>(["referrer_host", "utm_source", "utm_medium", "utm_campaign"]);

type Sql = { sql: string; args: unknown[] };
const sql = (text: string, ...args: unknown[]): Sql => ({ sql: text, args });
const join = (parts: Sql[], sep = " AND "): Sql => ({ sql: parts.map((p) => p.sql).join(sep), args: parts.flatMap((p) => p.args) });

/** The rows a report counts: in the time range and matching every filter. */
function scope(q: Pick<ReportQuery, "from" | "to" | "filters">): Sql {
  const parts: Sql[] = [sql("ts >= ? AND ts < ?", q.from, q.to)];
  for (const [d, v] of Object.entries(q.filters) as [Dimension, string][]) {
    const col = COLUMNS[d];
    if (!col) continue;
    parts.push(
      VISIT_DIMENSIONS.has(d)
        ? sql(`session IN (SELECT session FROM analytics_events WHERE entry = 1 AND ${col} = ? AND ts >= ? AND ts < ?)`, v, q.from - SESSION_GAP_MS, q.to)
        : sql(`${col} = ?`, v),
    );
  }
  return join(parts);
}

const n = (v: unknown) => Number(v ?? 0) || 0;

async function totals(q: Pick<ReportQuery, "from" | "to" | "filters">): Promise<Totals> {
  const w = scope(q);
  const r = await get<Record<string, unknown>>(
    `WITH matched AS (SELECT DISTINCT session FROM analytics_events WHERE kind = 'pageview' AND ${w.sql}),
          visits AS (
            SELECT e.session, COUNT(*) FILTER (WHERE e.kind = 'pageview') AS pv, MAX(e.ts) - MIN(e.ts) AS dur
            FROM analytics_events e JOIN matched m ON m.session = e.session WHERE e.ts >= ? AND e.ts < ? GROUP BY e.session)
     SELECT (SELECT COUNT(DISTINCT visitor) FROM analytics_events WHERE kind = 'pageview' AND ${w.sql}) AS visitors,
            (SELECT COUNT(*) FROM analytics_events WHERE kind = 'pageview' AND ${w.sql}) AS pageviews,
            COUNT(*) AS visits,
            COALESCE(AVG(CASE WHEN pv <= 1 THEN 1.0 ELSE 0.0 END), 0) AS bounce,
            COALESCE(AVG(dur), 0) AS duration
     FROM visits`,
    ...w.args,
    q.from,
    q.to,
    ...w.args,
    ...w.args,
  );
  const visits = n(r?.visits);
  const pageviews = n(r?.pageviews);
  return {
    visitors: n(r?.visitors),
    visits,
    pageviews,
    bounceRate: n(r?.bounce),
    visitDuration: Math.round(n(r?.duration)),
    viewsPerVisit: visits ? pageviews / visits : 0,
  };
}

const INTERVAL: Record<ReportQuery["bucket"], string> = { hour: "1 hour", day: "1 day", week: "1 week", month: "1 month" };

/** Visitors and pageviews per hour, day, week or month in the console's time zone, with empty buckets as zero. */
async function series(q: ReportQuery): Promise<AnalyticsReport["series"]> {
  const w = scope(q);
  const b = q.bucket; // one of four fixed words (ReportQuery), safe to put in the SQL
  const local = (ms: string) => `date_trunc('${b}', to_timestamp(${ms} / 1000.0) AT TIME ZONE ?)`;
  const rows = await all<{ at: string; visitors: unknown; pageviews: unknown }>(
    `WITH buckets AS (SELECT generate_series(${local("?::bigint")}, ${local("?::bigint")}, interval '${INTERVAL[b]}') AS at),
          counts AS (
            SELECT ${local("ts")} AS at, COUNT(DISTINCT visitor) AS visitors, COUNT(*) AS pageviews
            FROM analytics_events WHERE kind = 'pageview' AND ${w.sql} GROUP BY 1)
     SELECT to_char(buckets.at, 'YYYY-MM-DD"T"HH24:MI:SS') AS at, COALESCE(counts.visitors, 0) AS visitors, COALESCE(counts.pageviews, 0) AS pageviews
     FROM buckets LEFT JOIN counts ON counts.at = buckets.at ORDER BY buckets.at`,
    q.from,
    q.tz,
    q.to - 1,
    q.tz,
    q.tz,
    ...w.args,
  );
  return rows.map((r) => ({ at: r.at, visitors: n(r.visitors), pageviews: n(r.pageviews) }));
}

/** The top values of one column among pageviews, by visitors. `extra` narrows the rows (entry pages). */
async function top(q: ReportQuery, column: string, extra = "", limit = 50): Promise<Row[]> {
  const w = scope(q);
  const rows = await all<{ key: string; visitors: unknown; views: unknown }>(
    `SELECT ${column} AS key, COUNT(DISTINCT visitor) AS visitors, COUNT(*) AS views
     FROM analytics_events WHERE kind = 'pageview' ${extra} AND ${w.sql}
     GROUP BY 1 ORDER BY visitors DESC, views DESC, key LIMIT ${limit}`,
    ...w.args,
  );
  return rows.map((r) => ({ key: String(r.key ?? ""), visitors: n(r.visitors), views: n(r.views) }));
}

async function pages(q: ReportQuery): Promise<PageRow[]> {
  const rows = await top(q, "path");
  if (!rows.length) return [];
  const w = scope(q);
  const times = await all<{ path: string; ms: unknown }>(
    `SELECT path, AVG(value) AS ms FROM analytics_events WHERE kind = 'leave' AND ${w.sql} GROUP BY path`,
    ...w.args,
  );
  const byPath = new Map(times.map((t) => [t.path, n(t.ms)]));
  return rows.map((r) => ({ ...r, timeOnPage: byPath.has(r.key) ? Math.round(byPath.get(r.key)!) : null }));
}

/** Each visit's last page. */
async function exitPages(q: ReportQuery): Promise<Row[]> {
  const w = scope(q);
  const rows = await all<{ key: string; visitors: unknown; views: unknown }>(
    `WITH last AS (
       SELECT DISTINCT ON (session) session, visitor, path FROM analytics_events
       WHERE kind = 'pageview' AND ${w.sql} ORDER BY session, ts DESC, id DESC)
     SELECT path AS key, COUNT(DISTINCT visitor) AS visitors, COUNT(*) AS views FROM last GROUP BY 1 ORDER BY visitors DESC, key LIMIT 50`,
    ...w.args,
  );
  return rows.map((r) => ({ key: r.key, visitors: n(r.visitors), views: n(r.views) }));
}

async function events(q: ReportQuery): Promise<EventRow[]> {
  const w = scope(q);
  const [names, props] = await Promise.all([
    all<{ name: string; events: unknown; visitors: unknown }>(
      `SELECT name, COUNT(*) AS events, COUNT(DISTINCT visitor) AS visitors FROM analytics_events
       WHERE kind = 'event' AND ${w.sql} GROUP BY name ORDER BY events DESC`,
      ...w.args,
    ),
    all<{ name: string; props: string; events: unknown }>(
      `SELECT name, props, COUNT(*) AS events FROM analytics_events WHERE kind = 'event' AND props <> '' AND ${w.sql} GROUP BY name, props`,
      ...w.args,
    ),
  ]);
  return names.map((e) => {
    const counts = new Map<string, number>();
    for (const p of props.filter((p) => p.name === e.name)) {
      let parsed: Record<string, string> = {};
      try {
        parsed = JSON.parse(p.props) as Record<string, string>;
      } catch {
        continue;
      }
      for (const [k, v] of Object.entries(parsed)) counts.set(`${k}\0${v}`, (counts.get(`${k}\0${v}`) ?? 0) + n(p.events));
    }
    return {
      name: e.name,
      events: n(e.events),
      visitors: n(e.visitors),
      props: [...counts].map(([kv, c]) => ({ key: kv.split("\0")[0], value: kv.split("\0")[1], events: c })).sort((a, b) => b.events - a.events),
    };
  });
}

async function vitals(q: ReportQuery): Promise<{ vitals: VitalRow[]; slowPages: AnalyticsReport["slowPages"] }> {
  const w = scope(q);
  const [overall, byPage] = await Promise.all([
    all<{ name: string; p75: unknown; samples: unknown; good: unknown; poor: unknown }>(
      `SELECT name, percentile_cont(0.75) WITHIN GROUP (ORDER BY value) AS p75, COUNT(*) AS samples,
              COUNT(*) FILTER (WHERE value <= CASE name ${VITALS.map((v) => `WHEN '${v}' THEN ${VITAL_THRESHOLDS[v].good}`).join(" ")} END) AS good,
              COUNT(*) FILTER (WHERE value > CASE name ${VITALS.map((v) => `WHEN '${v}' THEN ${VITAL_THRESHOLDS[v].poor}`).join(" ")} END) AS poor
       FROM analytics_events WHERE kind = 'vital' AND ${w.sql} GROUP BY name`,
      ...w.args,
    ),
    all<{ path: string; name: string; p75: unknown; samples: unknown }>(
      `SELECT path, name, percentile_cont(0.75) WITHIN GROUP (ORDER BY value) AS p75, COUNT(*) AS samples
       FROM analytics_events WHERE kind = 'vital' AND name IN ('LCP', 'INP', 'CLS') AND ${w.sql}
       GROUP BY path, name HAVING COUNT(*) >= 5`,
      ...w.args,
    ),
  ]);
  const vitalRows = VITALS.flatMap((name): VitalRow[] => {
    const r = overall.find((o) => o.name === name);
    return r ? [{ name, p75: n(r.p75), samples: n(r.samples), good: n(r.good), poor: n(r.poor) }] : [];
  });
  // The pages furthest over their metric's "good" line, worst first.
  const slowPages = byPage
    .map((r) => ({ path: r.path, name: r.name as Vital, p75: n(r.p75), samples: n(r.samples) }))
    .filter((r) => r.p75 > VITAL_THRESHOLDS[r.name].good)
    .sort((a, b) => b.p75 / VITAL_THRESHOLDS[b.name].good - a.p75 / VITAL_THRESHOLDS[a.name].good)
    .slice(0, 20);
  return { vitals: vitalRows, slowPages };
}

const SCREEN = `CASE WHEN screen = 0 THEN '' WHEN screen < 640 THEN 'phone' WHEN screen < 1024 THEN 'tablet' WHEN screen < 1440 THEN 'laptop' ELSE 'desktop' END`;

export async function report(q: ReportQuery): Promise<AnalyticsReport> {
  const span = q.to - q.from;
  const [current, previous, seriesRows, pageRows, entryPages, exits, areas, sources, utmSources, utmMediums, utmCampaigns, countries, regions, cities, devices, browsers, systems, languages, screens, eventRows, vitalRows] =
    await Promise.all([
      totals(q),
      totals({ from: q.from - span, to: q.from, filters: q.filters }),
      series(q),
      pages(q),
      top(q, "path", "AND entry = 1"),
      exitPages(q),
      top(q, "area"),
      top(q, "referrer_host", "AND entry = 1"),
      top(q, "utm_source", "AND entry = 1 AND utm_source <> ''"),
      top(q, "utm_medium", "AND entry = 1 AND utm_medium <> ''"),
      top(q, "utm_campaign", "AND entry = 1 AND utm_campaign <> ''"),
      top(q, "country"),
      top(q, "CASE WHEN region = '' THEN '' ELSE country || ' · ' || region END"),
      top(q, "CASE WHEN city = '' THEN '' ELSE country || ' · ' || city END"),
      top(q, "device"),
      top(q, "browser"),
      top(q, "os"),
      top(q, "language"),
      top(q, SCREEN),
      events(q),
      vitals(q),
    ]);
  return {
    query: { range: q.range, bucket: q.bucket, tz: q.tz, filters: q.filters },
    totals: current,
    previous,
    series: seriesRows,
    pages: pageRows,
    entryPages,
    exitPages: exits,
    areas,
    sources,
    utmSources,
    utmMediums,
    utmCampaigns,
    countries,
    regions,
    cities,
    devices,
    browsers,
    systems,
    languages,
    screens,
    events: eventRows,
    vitals: vitalRows.vitals,
    slowPages: vitalRows.slowPages,
  };
}

/** One person once, signed in if they were at any point in the range (so a guest who signs in isn't counted twice). */
const SPLIT = `COUNT(*) AS total, COUNT(*) FILTER (WHERE s = 1) AS signed_in, COUNT(*) FILTER (WHERE s = 0) AS guests`;
const peopleCount = (r: Record<string, unknown> | undefined): PeopleCount => {
  const total = n(r?.total);
  const signedIn = n(r?.signed_in);
  const guests = n(r?.guests);
  return { total, signedIn, guests, unknown: total - signedIn - guests };
};

async function appPeople(from: number, to: number): Promise<PeopleCount> {
  return peopleCount(
    await get<Record<string, unknown>>(
      `WITH p AS (SELECT visitor, MAX(signed_in) AS s FROM analytics_events
                  WHERE kind = 'pageview' AND area = 'app' AND ts >= ? AND ts < ? GROUP BY visitor)
       SELECT ${SPLIT} FROM p`,
      from,
      to,
    ),
  );
}

/**
 * The console's first question, how many people use the app (docs/product/analytics.md#people): everyone who opened it
 * in the range, guests and signed-in, the same over time, what they did and where they came from. A person here is a
 * browser, as everywhere in analytics.
 */
export async function people(q: ReportQuery): Promise<PeopleReport> {
  // Today is compared with the same hours yesterday; a longer range with the one just before it.
  const back = q.range === "today" ? 86_400_000 : q.to - q.from;
  const local = (ms: string) => `date_trunc('${q.bucket}', to_timestamp(${ms} / 1000.0) AT TIME ZONE ?)`;
  const [now, before, rows, did, sources, countries, live] = await Promise.all([
    appPeople(q.from, q.to),
    appPeople(q.from - back, q.to - back),
    all<Record<string, unknown> & { at: string }>(
      `WITH buckets AS (SELECT generate_series(${local("?::bigint")}, ${local("?::bigint")}, interval '${INTERVAL[q.bucket]}') AS at),
            p AS (
              SELECT ${local("ts")} AS at, visitor, MAX(signed_in) AS s FROM analytics_events
              WHERE kind = 'pageview' AND area = 'app' AND ts >= ? AND ts < ? GROUP BY 1, 2),
            counts AS (SELECT at, ${SPLIT} FROM p GROUP BY at)
       SELECT to_char(buckets.at, 'YYYY-MM-DD"T"HH24:MI:SS') AS at, counts.total, counts.signed_in, counts.guests
       FROM buckets LEFT JOIN counts ON counts.at = buckets.at ORDER BY buckets.at`,
      q.from,
      q.tz,
      q.to - 1,
      q.tz,
      q.tz,
      q.from,
      q.to,
    ),
    all<{ id: string; people: unknown }>(
      `SELECT CASE WHEN kind = 'pageview' THEN area ELSE name END AS id, COUNT(DISTINCT visitor) AS people
       FROM analytics_events WHERE kind IN ('pageview', 'event') AND ts >= ? AND ts < ? GROUP BY 1 ORDER BY people DESC`,
      q.from,
      q.to,
    ),
    top(q, "referrer_host", "AND entry = 1", 6),
    top(q, "country", "", 6),
    appPeople(Date.now() - LIVE_MS, Date.now() + 1),
  ]);
  return {
    query: { range: q.range, bucket: q.bucket },
    live: live.total,
    now,
    before: before.total,
    series: rows.map((r) => ({ at: r.at, ...peopleCount(r) })),
    did: did.map((d) => ({ id: d.id, people: n(d.people) })),
    sources,
    countries,
  };
}
