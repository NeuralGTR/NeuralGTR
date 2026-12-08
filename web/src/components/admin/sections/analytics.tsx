"use client";

import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useState, type ReactNode } from "react";

import { Notice } from "@/components/account/ui";
import { CloseIcon } from "@/components/ui/icons";
import { useAdminData } from "@/hooks/use-admin-data";
import { VITAL_THRESHOLDS, type Vital } from "@/lib/analytics/events";
import { RANGES, type AnalyticsReport, type Dimension, type LiveReport, type RangeId, type Row, type Totals } from "@/lib/analytics/report";

import { Loading, selectClass } from "../shared";
import { TimeChart } from "./analytics-chart";

type Filters = Partial<Record<Dimension, string>>;

/** One tab of a breakdown card: its rows, and the filter a click on a row adds (none for composite keys). */
interface Tab {
  id: string;
  rows: (Row & { timeOnPage?: number | null })[];
  dim: Dimension | null;
  kind: "path" | "source" | "plain" | "country" | "place" | "device" | "screen" | "language";
  time?: boolean;
}

const LIVE_EVERY_MS = 30_000;
const SHOWN = 10;

/**
 * Site and app analytics (docs/product/analytics.md#the-console): visitors, visits and pages over a range, where they
 * came from, where they are, what they use, app events and web vitals. Every number is a count; a row is never one
 * person. Clicking a row filters the whole report by it.
 */
export function Analytics() {
  const t = useTranslations("admin.analytics");
  const [range, setRange] = useState<RangeId>("7d");
  const [filters, setFilters] = useState<Filters>({});
  const [metric, setMetric] = useState<"visitors" | "pageviews">("visitors");
  const [asTable, setAsTable] = useState(false);
  const tz = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", []);

  const path = useMemo(() => {
    const q = new URLSearchParams({ range, tz });
    for (const [k, v] of Object.entries(filters)) q.set(`f.${k}`, v ?? "");
    return `/api/admin/analytics?${q}`;
  }, [range, tz, filters]);
  const { data, error } = useAdminData<{ enabled: boolean; report: AnalyticsReport }>(path);
  const live = useAdminData<LiveReport>("/api/admin/analytics/live");
  const reloadLive = live.reload;
  useEffect(() => {
    const id = setInterval(() => void reloadLive(), LIVE_EVERY_MS);
    return () => clearInterval(id);
  }, [reloadLive]);

  const addFilter = (dim: Dimension, value: string) => setFilters((f) => ({ ...f, [dim]: value }));
  const removeFilter = (dim: Dimension) =>
    setFilters((f) => {
      const next = { ...f };
      delete next[dim];
      return next;
    });

  const r = data?.report;
  return (
    <div className="flex flex-col gap-6">
      {/* Filters in one row above everything they change. */}
      <div className="flex flex-wrap items-center gap-2">
        <div role="radiogroup" aria-label={t("range")} className="flex rounded-lg border border-border p-0.5">
          {RANGES.map((id) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={range === id}
              onClick={() => setRange(id)}
              className={`min-h-9 shrink-0 whitespace-nowrap rounded-md px-2.5 text-sm transition-colors max-sm:min-h-11 max-sm:px-2 ${range === id ? "bg-hover font-medium" : "text-muted hover:text-foreground"}`}
            >
              <span className="max-sm:hidden">{t("ranges", { id })}</span>
              <span className="sm:hidden">{t("rangesShort", { id })}</span>
            </button>
          ))}
        </div>
        <select
          aria-label={t("area")}
          value={filters.area ?? ""}
          onChange={(e) => (e.target.value ? addFilter("area", e.target.value) : removeFilter("area"))}
          className={`${selectClass} max-sm:h-11`}
        >
          <option value="">{t("allAreas")}</option>
          {(["site", "docs", "app"] as const).map((a) => (
            <option key={a} value={a}>
              {t("areas", { id: a })}
            </option>
          ))}
        </select>
        <p className="ml-auto flex items-center gap-2 text-sm" role="status">
          <span className="relative flex size-2.5" aria-hidden>
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-[var(--good)] opacity-60" />
            <span className="relative inline-flex size-2.5 rounded-full bg-[var(--good)]" />
          </span>
          {live.data ? t("liveNow", { count: live.data.visitors }) : t("liveLoading")}
        </p>
      </div>

      {Object.keys(filters).some((k) => k !== "area") && (
        <div className="flex flex-wrap gap-2">
          {(Object.entries(filters) as [Dimension, string][])
            .filter(([d]) => d !== "area")
            .map(([d, v]) => (
              <button
                key={d}
                type="button"
                onClick={() => removeFilter(d)}
                className="flex min-h-9 items-center gap-1.5 rounded-full border border-border px-3 text-sm hover:bg-hover"
                aria-label={t("removeFilter", { dimension: t("dimensions", { id: d }), value: v || t("none") })}
              >
                <span className="text-muted">{t("dimensions", { id: d })}</span>
                <span className="max-w-48 truncate">{v || t("none")}</span>
                <CloseIcon size={13} />
              </button>
            ))}
          <button type="button" onClick={() => setFilters(filters.area ? { area: filters.area } : {})} className="min-h-9 px-2 text-sm text-muted hover:text-foreground">
            {t("clearFilters")}
          </button>
        </div>
      )}

      {data && !data.enabled && <Notice kind="info">{t("off")}</Notice>}
      {error && <Notice>{error}</Notice>}
      {!r && !error && <Loading />}
      {r && (
        <>
          <Kpis totals={r.totals} previous={r.previous} />
          <section className="rounded-xl border border-border p-4 sm:p-5">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <div role="tablist" aria-label={t("chartMetric")} className="flex gap-1">
                {(["visitors", "pageviews"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    role="tab"
                    aria-selected={metric === m}
                    onClick={() => setMetric(m)}
                    className={`min-h-9 rounded-md px-3 text-sm ${metric === m ? "bg-hover font-medium" : "text-muted hover:text-foreground"}`}
                  >
                    {t("kpi", { id: m })}
                  </button>
                ))}
              </div>
              <button type="button" onClick={() => setAsTable((v) => !v)} className="ml-auto min-h-9 px-2 text-sm text-muted hover:text-foreground">
                {asTable ? t("showChart") : t("showTable")}
              </button>
            </div>
            {r.totals.pageviews === 0 && r.previous.pageviews === 0 ? (
              <p className="py-16 text-center text-sm text-muted">{t("empty")}</p>
            ) : (
              <TimeChart points={r.series.map((p) => ({ at: p.at, value: p[metric] }))} bucket={r.query.bucket} label={t("kpi", { id: metric })} table={asTable} />
            )}
          </section>

          <div className="grid gap-4 lg:grid-cols-2">
            <Breakdown
              title={t("cards", { id: "pages" })}
              onPick={addFilter}
              tabs={[
                { id: "top", rows: r.pages, dim: "path", kind: "path", time: true },
                { id: "entry", rows: r.entryPages, dim: "path", kind: "path" },
                { id: "exit", rows: r.exitPages, dim: "path", kind: "path" },
              ]}
            />
            <Breakdown
              title={t("cards", { id: "sources" })}
              onPick={addFilter}
              tabs={[
                { id: "referrers", rows: r.sources, dim: "referrer_host", kind: "source" },
                { id: "utmSource", rows: r.utmSources, dim: "utm_source", kind: "plain" },
                { id: "utmMedium", rows: r.utmMediums, dim: "utm_medium", kind: "plain" },
                { id: "utmCampaign", rows: r.utmCampaigns, dim: "utm_campaign", kind: "plain" },
              ]}
            />
            <Breakdown
              title={t("cards", { id: "locations" })}
              onPick={addFilter}
              tabs={[
                { id: "countries", rows: r.countries, dim: "country", kind: "country" },
                { id: "regions", rows: r.regions, dim: null, kind: "place" },
                { id: "cities", rows: r.cities, dim: null, kind: "place" },
              ]}
            />
            <Breakdown
              title={t("cards", { id: "devices" })}
              onPick={addFilter}
              tabs={[
                { id: "devices", rows: r.devices, dim: "device", kind: "device" },
                { id: "browsers", rows: r.browsers, dim: "browser", kind: "plain" },
                { id: "systems", rows: r.systems, dim: "os", kind: "plain" },
                { id: "screens", rows: r.screens, dim: null, kind: "screen" },
                { id: "languages", rows: r.languages, dim: "language", kind: "language" },
              ]}
            />
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Events events={r.events} visitors={r.totals.visitors} />
            <Vitals report={r} />
          </div>
        </>
      )}
    </div>
  );
}

/** Six numbers for the range, each with its change from the range before it. */
function Kpis({ totals, previous }: { totals: Totals; previous: Totals }) {
  const t = useTranslations("admin.analytics");
  const format = useFormatter();
  const items: { id: keyof Totals; value: string; lowerIsBetter?: boolean }[] = [
    { id: "visitors", value: format.number(totals.visitors, { notation: "compact" }) },
    { id: "visits", value: format.number(totals.visits, { notation: "compact" }) },
    { id: "pageviews", value: format.number(totals.pageviews, { notation: "compact" }) },
    { id: "viewsPerVisit", value: format.number(totals.viewsPerVisit, { maximumFractionDigits: 1 }) },
    { id: "bounceRate", value: format.number(totals.bounceRate, { style: "percent" }), lowerIsBetter: true },
    { id: "visitDuration", value: spell(totals.visitDuration, format.number) },
  ];
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
      {items.map((k) => {
        const before = previous[k.id];
        const now = totals[k.id];
        const change = before ? (now - before) / before : null;
        const better = change === null || change === 0 ? null : (change > 0) !== !!k.lowerIsBetter;
        return (
          <div key={k.id} className="rounded-xl border border-border px-4 py-3.5">
            <p className="text-xs text-muted">{t("kpi", { id: k.id })}</p>
            <p className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">{k.value}</p>
            <p className="mt-0.5 text-xs text-muted">
              {change === null ? (
                t("noEarlier")
              ) : (
                <span className={better === null ? "" : better ? "text-[var(--good-ink)]" : "text-[var(--danger)]"}>
                  {t("change", { direction: change > 0 ? "up" : change < 0 ? "down" : "flat", value: format.number(Math.abs(change), { style: "percent", maximumFractionDigits: 0 }) })}
                </span>
              )}
            </p>
          </div>
        );
      })}
    </div>
  );
}

/** A length of time in the largest unit that reads well: 42 s, 3.5 min, 1.2 h. */
function spell(ms: number, number: ReturnType<typeof useFormatter>["number"]): string {
  const s = ms / 1000;
  if (s < 60) return number(Math.round(s), { style: "unit", unit: "second", unitDisplay: "narrow" });
  if (s < 3600) return number(s / 60, { style: "unit", unit: "minute", unitDisplay: "narrow", maximumFractionDigits: 1 });
  return number(s / 3600, { style: "unit", unit: "hour", unitDisplay: "narrow", maximumFractionDigits: 1 });
}

const flag = (code: string) => (/^[A-Z]{2}$/.test(code) ? String.fromCodePoint(...[...code].map((c) => 0x1f1a5 + c.charCodeAt(0))) : "");

/** A card of top values with tabs (Pages: top, entry, exit; …). A row's bar is its share of the top row's visitors. */
function Breakdown({ title, tabs, onPick }: { title: string; tabs: Tab[]; onPick: (d: Dimension, v: string) => void }) {
  const t = useTranslations("admin.analytics");
  const format = useFormatter();
  const locale = useLocale();
  const [tabId, setTabId] = useState(tabs[0].id);
  const [all, setAll] = useState(false);
  const tab = tabs.find((x) => x.id === tabId) ?? tabs[0];
  const regions = useMemo(() => new Intl.DisplayNames([locale], { type: "region" }), [locale]);
  const languages = useMemo(() => new Intl.DisplayNames([locale], { type: "language" }), [locale]);
  const top = Math.max(1, ...tab.rows.map((r) => r.visitors));
  const rows = all ? tab.rows : tab.rows.slice(0, SHOWN);

  const name = (key: string): ReactNode => {
    if (!key) return <span className="text-muted">{tab.kind === "source" ? t("direct") : t("unknown")}</span>;
    switch (tab.kind) {
      case "country":
        return (
          <>
            <span aria-hidden>{flag(key)} </span>
            {safe(() => regions.of(key)) ?? key}
          </>
        );
      case "place": {
        const [code, place] = key.split(" · ");
        return (
          <>
            <span aria-hidden>{flag(code)} </span>
            {place}
          </>
        );
      }
      case "device":
        return t("devices", { id: key });
      case "screen":
        return t("screens", { id: key });
      case "language":
        return safe(() => languages.of(key)) ?? key;
      case "path":
        return <span className="font-mono text-[13px]">{key}</span>;
      default:
        return key;
    }
  };

  return (
    <section className="flex flex-col rounded-xl border border-border p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="text-sm font-semibold">{title}</h2>
        <div role="tablist" aria-label={title} className="ml-auto flex flex-wrap gap-0.5">
          {tabs.map((x) => (
            <button
              key={x.id}
              type="button"
              role="tab"
              aria-selected={x.id === tab.id}
              onClick={() => {
                setTabId(x.id);
                setAll(false);
              }}
              className={`min-h-8 rounded-md px-2 text-xs max-sm:min-h-11 ${x.id === tab.id ? "bg-hover font-medium" : "text-muted hover:text-foreground"}`}
            >
              {t("tabs", { id: x.id })}
            </button>
          ))}
        </div>
      </div>
      {tab.rows.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted">{t("nothingYet")}</p>
      ) : (
        <table className="w-full table-fixed text-sm">
          <thead className="text-xs text-muted">
            <tr>
              <th className="pb-2 text-left font-normal">{t("tabs", { id: tab.id })}</th>
              <th className="w-20 pb-2 text-right font-normal">{t("kpi", { id: "visitors" })}</th>
              <th className="w-20 pb-2 text-right font-normal max-sm:hidden">{t("views")}</th>
              {tab.time && <th className="w-24 pb-2 text-right font-normal max-sm:hidden">{t("timeOnPage")}</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const label = name(row.key);
              return (
                <tr key={row.key} className="group">
                  <td className="relative py-0.5 pr-2">
                    <span aria-hidden className="absolute inset-y-0.5 left-0 rounded-[4px] bg-[var(--accent-soft)]" style={{ width: `${(row.visitors / top) * 100}%` }} />
                    {tab.dim ? (
                      <button
                        type="button"
                        onClick={() => onPick(tab.dim!, row.key)}
                        title={t("filterBy")}
                        className="relative block min-h-8 w-full truncate px-2 text-left group-hover:underline max-sm:min-h-10"
                      >
                        {label}
                      </button>
                    ) : (
                      <span className="relative block min-h-8 truncate px-2 leading-8">{label}</span>
                    )}
                  </td>
                  <td className="text-right tabular-nums">{format.number(row.visitors, { notation: "compact" })}</td>
                  <td className="text-right text-muted tabular-nums max-sm:hidden">{format.number(row.views, { notation: "compact" })}</td>
                  {tab.time && (
                    <td className="text-right text-muted tabular-nums max-sm:hidden">{row.timeOnPage == null ? "—" : spell(row.timeOnPage, format.number)}</td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {tab.rows.length > SHOWN && (
        <button type="button" onClick={() => setAll((v) => !v)} className="mt-2 min-h-9 self-start text-sm text-muted hover:text-foreground">
          {all ? t("showFewer") : t("showAll", { count: tab.rows.length })}
        </button>
      )}
    </section>
  );
}

function safe<T>(fn: () => T): T | undefined {
  try {
    return fn();
  } catch {
    return undefined;
  }
}

/** App events: how often each happened, by how many visitors, and its properties. */
function Events({ events, visitors }: { events: AnalyticsReport["events"]; visitors: number }) {
  const t = useTranslations("admin.analytics");
  const format = useFormatter();
  return (
    <section className="rounded-xl border border-border p-4 sm:p-5">
      <h2 className="mb-3 text-sm font-semibold">{t("cards", { id: "events" })}</h2>
      {events.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted">{t("nothingYet")}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-[var(--border)]">
          {events.map((e) => (
            <li key={e.name} className="py-2.5">
              <div className="flex items-baseline gap-3 text-sm">
                <span className="min-w-0 flex-1 truncate font-medium">{t("events", { id: e.name })}</span>
                <span className="tabular-nums">{t("eventCount", { count: e.events })}</span>
                <span className="w-28 text-right text-xs text-muted tabular-nums">
                  {t("eventVisitors", { share: format.number(visitors ? e.visitors / visitors : 0, { style: "percent", maximumFractionDigits: 1 }) })}
                </span>
              </div>
              {e.props.length > 0 && (
                <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted">
                  {e.props.map((p) => (
                    <span key={`${p.key}:${p.value}`}>
                      {t("prop", { key: p.key, value: p.value })} <span className="tabular-nums">{format.number(p.events)}</span>
                    </span>
                  ))}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const STATUS = { good: "#0aac23", improve: "#fbb315", poor: "#dc3c3d" } as const;

/** Web vitals at the 75th percentile (how Google judges a page), each with its status in words, and the slowest pages. */
function Vitals({ report }: { report: AnalyticsReport }) {
  const t = useTranslations("admin.analytics");
  const format = useFormatter();
  const value = (name: Vital, v: number) =>
    name === "CLS" ? format.number(v, { maximumFractionDigits: 2 }) : v < 1000 ? format.number(Math.round(v), { style: "unit", unit: "millisecond", unitDisplay: "narrow" }) : format.number(v / 1000, { style: "unit", unit: "second", unitDisplay: "narrow", maximumFractionDigits: 2 });
  const status = (name: Vital, v: number) => (v <= VITAL_THRESHOLDS[name].good ? "good" : v > VITAL_THRESHOLDS[name].poor ? "poor" : "improve");
  return (
    <section className="rounded-xl border border-border p-4 sm:p-5">
      <h2 className="text-sm font-semibold">{t("cards", { id: "vitals" })}</h2>
      <p className="mb-3 text-xs text-muted">{t("vitalsHint")}</p>
      {report.vitals.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted">{t("nothingYet")}</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {report.vitals.map((v) => {
              const s = status(v.name, v.p75);
              return (
                <div key={v.name} className="rounded-lg border border-border px-3 py-2.5">
                  <p className="text-xs text-muted" title={t("vitalNames", { id: v.name })}>
                    {v.name}
                  </p>
                  <p className="text-lg font-semibold tabular-nums">{value(v.name, v.p75)}</p>
                  <p className="flex items-center gap-1.5 text-xs">
                    <span aria-hidden className="size-2 rounded-full" style={{ background: STATUS[s] }} />
                    {t("status", { id: s })}
                    <span className="ml-auto text-muted tabular-nums">{format.number(v.samples ? v.good / v.samples : 0, { style: "percent" })}</span>
                  </p>
                </div>
              );
            })}
          </div>
          {report.slowPages.length > 0 && (
            <>
              <h3 className="mt-4 mb-1 text-xs font-medium text-muted">{t("slowPages")}</h3>
              <ul className="text-sm">
                {report.slowPages.slice(0, 6).map((p) => (
                  <li key={`${p.path}:${p.name}`} className="flex items-center gap-2 py-1">
                    <span className="min-w-0 flex-1 truncate font-mono text-[13px]">{p.path}</span>
                    <span className="text-xs text-muted">{p.name}</span>
                    <span className="flex w-24 items-center justify-end gap-1.5 tabular-nums">
                      <span aria-hidden className="size-2 rounded-full" style={{ background: STATUS[status(p.name, p.p75)] }} />
                      <span className="sr-only">{t("status", { id: status(p.name, p.p75) })}</span>
                      {value(p.name, p.p75)}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </section>
  );
}
