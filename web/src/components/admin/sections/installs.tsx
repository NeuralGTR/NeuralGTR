"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { Notice } from "@/components/account/ui";
import { useAdminData } from "@/hooks/use-admin-data";
import { INSTALL_RANGES, type InstallRange, type InstallsReport } from "@/lib/analytics/installs";

import { Block, Choice, Figures, Loading, Table, Top } from "../shared";
import { ColumnChart } from "./column-chart";

const REFRESH_MS = 60_000;

/**
 * App installs (docs/product/admin.md#app-installs): how many copies of the desktop app are in use, the version each
 * is on, then what is known without counting copies (signed-in devices, downloads).
 */
export function Installs() {
  const t = useTranslations("admin.installs");
  const format = useFormatter();
  const [range, setRange] = useState<InstallRange>("7d");
  const { data, error, reload } = useAdminData<{ enabled: boolean; report: InstallsReport }>(`/api/admin/installs?range=${range}`);
  useEffect(() => {
    const id = setInterval(() => void reload(), REFRESH_MS);
    return () => clearInterval(id);
  }, [reload]);

  const r = data?.report;
  if (!r) return error ? <Notice>{error}</Notice> : <Loading />;
  const change = r.before ? (r.now.total - r.before) / r.before : null;
  const date = (day: string) => format.dateTime(new Date(`${day}T00:00:00Z`), { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });

  return (
    <>
      {error && <Notice>{error}</Notice>}
      {!data.enabled && <Notice kind="info">{t("off")}</Notice>}
      {r.since === null ? (
        <section className="pb-10">
          <h2 className="text-lg font-semibold">{t("waiting")}</h2>
          <p className="mt-1 max-w-2xl text-[15px] leading-7 text-muted">{t("waitingHint")}</p>
        </section>
      ) : (
        <>
          <Choice label={t("range")} value={range} onChange={setRange} options={(Object.keys(INSTALL_RANGES) as InstallRange[]).map((id) => ({ id, label: t("ranges", { id }) }))} />
          <section className="pt-8 pb-10">
            <p className="text-6xl font-semibold tracking-tight">{format.number(r.now.total)}</p>
            <h2 className="mt-2 text-lg">{t("inUse", { count: r.now.total, range: r.range })}</h2>
            {change !== null && (
              <p className="mt-1 text-sm text-muted">
                {t("change", {
                  direction: change > 0 ? "more" : change < 0 ? "fewer" : "same",
                  value: format.number(Math.abs(change), { style: "percent", maximumFractionDigits: 0 }),
                  range: r.range,
                })}
              </p>
            )}
            <div className="mt-8">
              <Figures
                items={[
                  { label: t("installed"), value: format.number(r.now.installed) },
                  { label: t("updated"), value: format.number(r.now.updated) },
                  { label: t("installedEver", { date: date(r.since) }), value: format.number(r.installedEver) },
                ]}
              />
            </div>
          </section>
          <div className="grid gap-x-12 md:grid-cols-2">
            <Top
              title={t("versions")}
              rows={r.now.versions.map((v) => ({
                key: v.version,
                label: (
                  <>
                    {v.version}
                    {v.version === r.latest && <span className="ml-2 text-sm text-muted">{t("newest")}</span>}
                  </>
                ),
                value: v.copies,
              }))}
            />
            <Top title={t("systems")} rows={r.now.systems.map((s) => ({ key: `${s.platform}-${s.arch}`, label: t("system", { platform: s.platform, arch: s.arch }), value: s.copies }))} />
          </div>
          <Block title={t("chartTitle")} hint={t("howCounted")}>
            <ColumnChart bucket="day" label={t("chart")} series={[{ label: t("copies"), color: "var(--chart)" }]} points={r.series.map((p) => ({ at: p.at, values: [p.copies] }))} />
          </Block>
        </>
      )}
      <Top title={t("devices")} hint={t("devicesHint")} rows={r.devices.map((d) => ({ key: `${d.app} ${d.version}`, label: t("device", { app: d.app, version: d.version }), value: d.devices }))} />
      <Block title={t("downloads")} hint={t("downloadsHint")}>
        {r.downloads === null ? (
          <p className="text-sm text-muted">{t("downloadsFailed")}</p>
        ) : (
          <Table head={[t("release"), t("mac"), t("windows"), t("linux"), t("total")]}>
            {r.downloads.map((d) => (
              <tr key={d.version}>
                <td className="py-2.5 pr-3">
                  {d.version}
                  <span className="ml-2 text-muted max-sm:ml-0 max-sm:block">{date(d.date)}</span>
                </td>
                {[d.mac, d.windows, d.linux, d.mac + d.windows + d.linux].map((n, i) => (
                  <td key={i} className={`py-2.5 pr-3 tabular-nums ${i === 3 ? "font-medium" : ""}`}>
                    {format.number(n)}
                  </td>
                ))}
              </tr>
            ))}
          </Table>
        )}
      </Block>
      {r.ngtr === null ? (
        <Block title={t("ngtr")} hint={t("ngtrHint")}>
          <p className="text-sm text-muted">{t("ngtrFailed")}</p>
        </Block>
      ) : (
        <Top title={t("ngtr")} hint={t("ngtrHint")} rows={r.ngtr.map((v) => ({ key: v.version, label: v.version, value: v.downloads }))} />
      )}
    </>
  );
}
