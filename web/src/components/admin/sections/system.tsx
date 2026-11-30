"use client";

import { useFormatter, useTranslations } from "next-intl";
import { Badge, Button, Notice, Stat } from "@/components/account/ui";
import { useAdminData } from "@/hooks/use-admin-data";
import { ago } from "@/lib/accounts/client";
import { type HealthReport, type ServiceName, type ServiceHealth, type ServiceStatus } from "@/lib/health";

import { Loading, bytes, duration, ms } from "../shared";

const TONE: Record<ServiceStatus, "plain" | "strong" | "danger"> = { ok: "strong", degraded: "danger", down: "danger", idle: "plain" };

function useLabels() {
  const t = useTranslations("admin.system");
  const status: Record<ServiceStatus, string> = { ok: t("status.ok"), degraded: t("status.degraded"), down: t("status.down"), idle: t("status.idle") };
  const service: Record<ServiceName, string> = { model: t("services.model"), search: t("services.search"), embedding: t("services.embedding") };
  return { status, service };
}

const pct = (r: number) => (r === 0 ? "0%" : r < 0.001 ? "<0.1%" : `${(r * 100).toFixed(r < 0.1 ? 1 : 0)}%`);

/**
 * System health (docs/product/admin.md#system-health): what the web app saw calling our model, search and
 * embedding servers, from counts it keeps in the database. The console never calls those servers.
 */
export function System() {
  const t = useTranslations("admin.system");
  const format = useFormatter();
  const labels = useLabels();
  const { data, error, reload } = useAdminData<HealthReport>("/api/admin/health");
  if (error) return <Notice>{error}</Notice>;
  if (!data) return <Loading />;
  const db = data.database;
  return (
    <div className="flex flex-col gap-8">
      <div className="flex items-center gap-3">
        <p className="flex-1 text-sm leading-6 text-muted">
          {t("callsTheWebApp")}
        </p>
        <Button variant="ghost" onClick={() => void reload()}>
          {t("refresh")}
        </Button>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        {data.services.map((s) => (
          <ServiceCard key={s.service} s={s} />
        ))}
      </div>

      <section>
        <h3 className="mb-3 text-sm font-medium">{t("database")}</h3>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label={t("size")} value={bytes(db.sizeBytes)} hint={db.kind === "pglite" ? t("builtInPglite") : t("postgres")} />
          <Stat
            label={t("schemaVersion")}
            value={db.schemaVersion}
            hint={db.schemaVersion === db.latestVersion ? t("upToDate") : t("thisCodeExpects", { latestVersion: db.latestVersion })}
          />
          <Stat label={t("queryTime")} value={ms(db.pingMs)} hint={t("oneSmallQuery")} />
        </div>
      </section>

      <section>
        <h3 className="mb-3 text-sm font-medium">{t("webProcesses")}</h3>
        {data.processes.length === 0 ? (
          <p className="text-sm text-muted">{t("noneReportedInThe")}</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {data.processes.map((p) => (
              <div key={p.id} className="rounded-2xl border border-border p-4">
                <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                  {p.surface === "admin" ? t("adminConsole") : p.surface === "app" ? t("product") : t("productConsole")}
                  {p.current && <Badge>{t("thisOne")}</Badge>}
                </p>
                <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                  <dt className="text-muted">{t("uptime")}</dt>
                  <dd className="tabular-nums">{duration(data.now - p.startedAt)}</dd>
                  <dt className="text-muted">{t("memory")}</dt>
                  <dd className="tabular-nums">{bytes(p.rss)}</dd>
                  <dt className="text-muted">{t("jsHeap")}</dt>
                  <dd className="tabular-nums">{bytes(p.heapUsed)}</dd>
                  <dt className="text-muted">{t("reported")}</dt>
                  <dd>{ago(p.seenAt, data.now)}</dd>
                  <dt className="text-muted">{t("node")}</dt>
                  <dd className="font-mono text-xs leading-5">{p.node}</dd>
                </dl>
              </div>
            ))}
          </div>
        )}
      </section>

      <section>
        <h3 className="mb-2 text-sm font-medium">{t("recentErrors")}</h3>
        {data.errors.length === 0 ? (
          <p className="text-sm text-muted">{t("none")}</p>
        ) : (
          <ul className="divide-y divide-border">
            {data.errors.map((e, i) => (
              <li key={i} className="flex flex-col gap-0.5 py-2 text-sm sm:flex-row sm:items-baseline sm:gap-4">
                <time className="w-28 shrink-0 text-xs text-muted tabular-nums" title={format.dateTime(new Date(e.at), "full")}>
                  {ago(e.at, data.now)}
                </time>
                <span className="min-w-0 break-words">
                  <span className="font-medium">{labels.service[e.service as ServiceName] ?? e.service}</span>
                  <span className="text-muted">
                    {" "}
                    · {e.message}
                    {e.server && ` · ${e.server}`}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function ServiceCard({ s }: { s: ServiceHealth }) {
  const t = useTranslations("admin.system");
  const labels = useLabels();
  const peak = Math.max(1, ...s.hourly.map((h) => h.calls));
  return (
    <div className="rounded-2xl border border-border p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">{labels.service[s.service]}</h3>
        <Badge tone={TONE[s.status]}>{labels.status[s.status]}</Badge>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted">{t("calls")}</dt>
        <dd className="tabular-nums">{s.calls}</dd>
        <dt className="text-muted">{t("errorRate")}</dt>
        <dd className={`tabular-nums ${s.errorRate > 0.05 ? "text-[var(--danger)]" : ""}`}>
          {pct(s.errorRate)}
          {s.errors > 0 && <span className="text-muted"> ({s.errors})</span>}
        </dd>
        <dt className="text-muted">{t("median")}</dt>
        <dd className="tabular-nums">{ms(s.p50Ms)}</dd>
        <dt className="text-muted">{t("n95thPct")}</dt>
        <dd className="tabular-nums">{ms(s.p95Ms)}</dd>
        <dt className="text-muted">{t("slowest")}</dt>
        <dd className="tabular-nums">{ms(s.maxMs)}</dd>
        <dt className="text-muted">{t("lastHour")}</dt>
        <dd className="tabular-nums">
          {t("calls2", { calls: s.lastHour.calls, pct: pct(s.lastHour.errorRate) })}
        </dd>
      </dl>
      <div className="mt-3 flex h-10 items-end gap-px" role="img" aria-label={t("callsPerHourLast", { value: labels.service[s.service] })}>
        {s.hourly.map((h) => (
          <div
            key={h.hour}
            title={t("callsErrors", { hour: new Date(h.hour), calls: h.calls, errors: h.errors })}
            className={`flex-1 rounded-sm ${h.errors ? "bg-[var(--danger)]" : "bg-foreground/60"}`}
            style={{ height: `${h.calls ? Math.max(8, (h.calls / peak) * 100) : 4}%`, opacity: h.calls ? 1 : 0.25 }}
          />
        ))}
      </div>
      {s.lastErrorAt && <p className="mt-2 text-xs text-muted">{t("lastError", { ago: ago(s.lastErrorAt) })}</p>}
    </div>
  );
}
