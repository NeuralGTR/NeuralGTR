"use client";

import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useState } from "react";

import { Notice } from "@/components/account/ui";
import { useAdminData } from "@/hooks/use-admin-data";
import type { AdminStats } from "@/lib/accounts/types";
import type { EverInstalled, SystemTotals } from "@/lib/analytics/installs";
import type { PeopleReport, RangeId } from "@/lib/analytics/report";

import { ConsoleLink, useConsole } from "../console-context";
import { Block, Choice, Figures, Loading, Top, countryName } from "../shared";
import { ColumnChart, Dot } from "./column-chart";
import { ModelUse } from "./model-use";

const RANGES = ["today", "7d", "30d", "12m"] as const satisfies readonly RangeId[];
const SYSTEMS = ["total", "mac", "windows", "linux"] as const;
const REFRESH_MS = 30_000;

/**
 * The console's first page (docs/product/admin.md#overview): how many people use the app, guests included, then what
 * they did and where they came from, then accounts. Roles without analytics see accounts and their model use.
 */
export function Overview() {
  const t = useTranslations("admin.overview");
  const format = useFormatter();
  const { can } = useConsole();
  const { data: s, error } = useAdminData<AdminStats>("/api/admin/stats");
  const analytics = can("analytics.view");
  return (
    <>
      {s && s.shared.openReports > 0 && can("reports.view") && (
        <p className="mb-8 text-[15px]">
          {t("openReports", { count: s.shared.openReports })}{" "}
          <ConsoleLink to={{ section: "reports" }} className="font-medium underline underline-offset-4">
            {t("review")}
          </ConsoleLink>
        </p>
      )}
      {analytics && <People />}
      {error && <Notice>{error}</Notice>}
      {!s && !error && !analytics && <Loading />}
      {s && (
        <Block
          title={t("accounts")}
          hint={t("accountsHint")}
          action={
            can("users.view") && (
              <ConsoleLink to={{ section: "users" }} className="text-sm text-muted underline-offset-4 hover:text-foreground hover:underline">
                {t("seeAccounts")}
              </ConsoleLink>
            )
          }
        >
          <Figures
            items={[
              { label: t("accountsTotal"), value: format.number(s.users.total) },
              { label: t("accountsNew"), value: format.number(s.users.new7d) },
              { label: t("activeDay"), value: format.number(s.active.day) },
              { label: t("activeWeek"), value: format.number(s.active.week) },
              { label: t("activeMonth"), value: format.number(s.active.month) },
            ]}
          />
        </Block>
      )}
      {s && !analytics && <ModelUse stats={s} />}
    </>
  );
}

function People() {
  const t = useTranslations("admin.overview");
  const format = useFormatter();
  const locale = useLocale();
  const { can } = useConsole();
  const [range, setRange] = useState<(typeof RANGES)[number]>("7d");
  const tz = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", []);
  const { data, error, reload } = useAdminData<{ enabled: boolean; report: PeopleReport; installs: EverInstalled; downloads: SystemTotals | null }>(`/api/admin/people?${new URLSearchParams({ range, tz })}`);
  // The page stays current while it's open.
  useEffect(() => {
    const id = setInterval(() => void reload(), REFRESH_MS);
    return () => clearInterval(id);
  }, [reload]);

  const r = data?.report;
  // The words follow the numbers on screen, not the range just clicked whose numbers are still on their way.
  const shown = r?.query.range ?? range;
  const change = r && r.before ? (r.now.total - r.before) / r.before : null;
  const guests = { label: t("guests"), color: "var(--people-guest)" };
  const members = { label: t("signedIn"), color: "var(--people-member)" };
  const unknown = { label: t("notKnown"), color: "var(--people-unknown)" };
  const series = r && r.now.unknown > 0 ? [guests, members, unknown] : [guests, members];
  const did = new Map(r?.did.map((d) => [d.id, d.people]));

  return (
    <>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <Choice label={t("range")} value={range} onChange={setRange} options={RANGES.map((id) => ({ id, label: t("ranges", { id }) }))} />
        {r && (
          <p className="flex items-center gap-2 text-sm sm:ml-auto" role="status">
            <Dot color={r.live ? "var(--good)" : "var(--border)"} />
            {t("live", { count: r.live })}
          </p>
        )}
      </div>
      {data && !data.enabled && (
        <div className="mt-6">
          <Notice kind="info">{t("off")}</Notice>
        </div>
      )}
      {error && (
        <div className="mt-6">
          <Notice>{error}</Notice>
        </div>
      )}
      {!r && !error && (
        <div className="mt-8">
          <Loading />
        </div>
      )}
      {r && (
        <>
          <section className="pt-8 pb-10">
            <p className="text-6xl font-semibold tracking-tight">{format.number(r.now.total)}</p>
            <h2 className="mt-2 text-lg">{t("peopleUsed", { count: r.now.total, range: shown })}</h2>
            {change !== null && (
              <p className="mt-1 text-sm text-muted">
                {t("change", { direction: change > 0 ? "more" : change < 0 ? "fewer" : "same", value: format.number(Math.abs(change), { style: "percent", maximumFractionDigits: 0 }), range: shown })}
              </p>
            )}
            <ul className="mt-6 mb-5 flex flex-wrap gap-x-8 gap-y-2 text-[15px]">
              {(["guests", "signedIn", "unknown"] as const).slice(0, series.length).map((id, i) => (
                <li key={id} className="flex items-center gap-2">
                  <Dot color={series[i].color} />
                  <span className="font-semibold tabular-nums">{format.number(r.now[id])}</span>
                  <span className="text-muted">{t("split", { id })}</span>
                </li>
              ))}
            </ul>
            <ColumnChart bucket={r.query.bucket} label={t("chart")} series={series} points={r.series.map((p) => ({ at: p.at, values: [p.guests, p.signedIn, p.unknown].slice(0, series.length) }))} />
            <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">
              {t("howCounted")}{" "}
              <ConsoleLink to={{ section: "installs" }} className="text-foreground underline underline-offset-4">
                {t("seeInstalls")}
              </ConsoleLink>
            </p>
          </section>
          <Block
            title={t("installs")}
            hint={t("installsHint", { since: data.installs.since ? format.dateTime(new Date(`${data.installs.since}T00:00:00Z`), { timeZone: "UTC", dateStyle: "medium" }) : "none" })}
            action={
              <ConsoleLink to={{ section: "installs" }} className="text-sm text-muted underline-offset-4 hover:text-foreground hover:underline">
                {t("installsMore")}
              </ConsoleLink>
            }
          >
            <Figures items={SYSTEMS.map((id) => ({ label: t("installsOf", { id }), value: format.number(data.installs[id]) }))} />
            <p className="mt-6 max-w-2xl text-sm leading-6 text-muted">
              {data.downloads ? t("downloads", { total: data.downloads.total, mac: data.downloads.mac, windows: data.downloads.windows, linux: data.downloads.linux }) : t("downloadsFailed")}
            </p>
          </Block>
          <div className="grid gap-x-12 md:grid-cols-3">
            <Top
              title={t("whatTheyDid")}
              rows={[
                // The path everyone can take is always shown; the rest once someone has.
                ...(["site", "app", "chat_started"] as const).map((id) => ({ key: id, label: t("did", { id }), value: did.get(id) ?? 0 })),
                ...(["web_search", "code_session_started", "voice_started", "download", "signup"] as const)
                  .filter((id) => did.get(id))
                  .map((id) => ({ key: id, label: t("did", { id }), value: did.get(id)! })),
              ]}
            />
            <Top title={t("cameFrom")} rows={r.sources.map((x) => ({ key: x.key, label: x.key || t("direct"), value: x.visitors }))} />
            <Top title={t("countries")} rows={r.countries.map((x) => ({ key: x.key, label: x.key ? countryName(x.key, locale) : t("unknownCountry"), value: x.visitors }))} />
          </div>
          {can("analytics.view") && (
            <p className="pb-10 text-sm text-muted">
              {t("placesNote")}{" "}
              <ConsoleLink to={{ section: "analytics" }} className="text-foreground underline underline-offset-4">
                {t("moreInAnalytics")}
              </ConsoleLink>
            </p>
          )}
        </>
      )}
    </>
  );
}
