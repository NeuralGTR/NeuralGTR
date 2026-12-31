"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { Notice } from "@/components/account/ui";
import { useAdminData } from "@/hooks/use-admin-data";
import { INSTALL_RANGES, allDownloads, type InstallRange, type InstallsReport } from "@/lib/analytics/installs";

import { Block, Choice, Figures, Loading, Table, Top } from "../shared";
import { ColumnChart } from "./column-chart";

const REFRESH_MS = 60_000;

/**
 * App installs (docs/product/admin.md#app-installs). It opens with the answer to "how many people have it?" as three
 * numbers that frame it: copies that reported they were used (the lowest count), installer downloads (the highest),
 * and signed-in devices. Each section after it says what it counts, and what it misses, in a sentence.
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
  const downloads = r.downloads && allDownloads(r.downloads);
  const devices = r.devices.reduce((n, d) => n + d.devices, 0);
  const ngtr = r.ngtr?.reduce((n, v) => n + v.downloads, 0) ?? null;

  return (
    <>
      {error && <Notice>{error}</Notice>}
      {!data.enabled && <Notice kind="info">{t("off")}</Notice>}

      <section className="pb-10">
        <h2 className="text-lg font-semibold">{t("glance")}</h2>
        <p className="mt-1 max-w-2xl text-sm leading-6 text-muted">{t("glanceHint")}</p>
        <dl className="mt-6 grid gap-x-10 gap-y-6 sm:grid-cols-3">
          {[
            { label: t("inUseShort", { range }), value: format.number(r.now.total), hint: t("inUseHint") },
            { label: t("downloadsShort"), value: downloads === null ? "-" : format.number(downloads.total), hint: t("downloadsShortHint") },
            { label: t("devicesShort"), value: format.number(devices), hint: t("devicesShortHint") },
          ].map((f) => (
            <div key={f.label} className="flex flex-col-reverse justify-end">
              <dt className="mt-1 text-sm">
                {f.label}
                <span className="mt-1 block text-[13px] leading-5 text-muted">{f.hint}</span>
              </dt>
              <dd className="text-4xl font-semibold tracking-tight tabular-nums">{f.value}</dd>
            </div>
          ))}
        </dl>
      </section>

      <Block
        title={t("inUseTitle")}
        hint={t("howCounted")}
        action={<Choice label={t("range")} value={range} onChange={setRange} options={(Object.keys(INSTALL_RANGES) as InstallRange[]).map((id) => ({ id, label: t("ranges", { id }) }))} />}
      >
        {r.since === null ? (
          <p className="max-w-2xl text-sm leading-6 text-muted">{t("waitingHint")}</p>
        ) : (
          <>
            <p className="text-[15px]">
              {t("inUse", { count: r.now.total, range: r.range })}
              {change !== null && (
                <span className="text-muted">
                  {" "}
                  {t("change", {
                    direction: change > 0 ? "more" : change < 0 ? "fewer" : "same",
                    value: format.number(Math.abs(change), { style: "percent", maximumFractionDigits: 0 }),
                    range: r.range,
                  })}
                </span>
              )}
            </p>
            <div className="mt-6">
              <Figures
                items={[
                  { label: t("installed"), value: format.number(r.now.installed), hint: t("installedHint") },
                  { label: t("updated"), value: format.number(r.now.updated), hint: t("updatedHint") },
                  { label: t("installedEver", { date: date(r.since) }), value: format.number(r.installedEver) },
                ]}
              />
            </div>
            <div className="mt-2 grid gap-x-12 md:grid-cols-2">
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
            <h3 className="mt-2 mb-4 text-sm font-medium">{t("chartTitle")}</h3>
            <ColumnChart bucket="day" label={t("chart")} series={[{ label: t("copies"), color: "var(--chart)" }]} points={r.series.map((p) => ({ at: p.at, values: [p.copies] }))} />
          </>
        )}
      </Block>

      <Block title={t("downloads")} hint={t("downloadsHint")}>
        {!r.downloads || !downloads ? (
          <p className="text-sm text-muted">{t("downloadsFailed")}</p>
        ) : (
          <Table head={[t("release"), t("mac"), t("windows"), t("linux"), t("total")]}>
            <tr className="font-medium">
              <td className="py-2.5 pr-3">{t("allVersions")}</td>
              {[downloads.mac, downloads.windows, downloads.linux, downloads.total].map((n, i) => (
                <td key={i} className="py-2.5 pr-3 tabular-nums">
                  {format.number(n)}
                </td>
              ))}
            </tr>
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

      <Top title={t("devices")} hint={t("devicesHint")} rows={r.devices.map((d) => ({ key: `${d.app} ${d.version}`, label: t("device", { app: d.app, version: d.version }), value: d.devices }))} />

      {r.ngtr === null ? (
        <Block title={t("ngtr")} hint={t("ngtrHint")}>
          <p className="text-sm text-muted">{t("ngtrFailed")}</p>
        </Block>
      ) : (
        <Top
          title={t("ngtrTotal", { count: ngtr ?? 0 })}
          hint={t("ngtrHint")}
          rows={r.ngtr.map((v) => ({ key: v.version, label: v.version, value: v.downloads }))}
        />
      )}
    </>
  );
}
