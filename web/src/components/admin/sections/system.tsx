"use client";

import { Badge, Button, Notice, Stat } from "@/components/account/ui";
import { useAdminData } from "@/hooks/use-admin-data";
import { ago } from "@/lib/accounts/client";
import { SERVICE_LABELS, type HealthReport, type ServiceHealth, type ServiceStatus } from "@/lib/health";

import { Loading, bytes, duration, ms } from "../shared";

const STATUS: Record<ServiceStatus, { label: string; tone: "plain" | "strong" | "danger" }> = {
  ok: { label: "OK", tone: "strong" },
  degraded: { label: "Degraded", tone: "danger" },
  down: { label: "Down", tone: "danger" },
  idle: { label: "No calls", tone: "plain" },
};

const pct = (r: number) => (r === 0 ? "0%" : r < 0.001 ? "<0.1%" : `${(r * 100).toFixed(r < 0.1 ? 1 : 0)}%`);

/**
 * System health (docs/product/admin.md#system-health): what the web app saw calling our model, search and
 * embedding servers, from counts it keeps in the database. The console never calls those servers.
 */
export function System() {
  const { data, error, reload } = useAdminData<HealthReport>("/api/admin/health");
  if (error) return <Notice>{error}</Notice>;
  if (!data) return <Loading />;
  const db = data.database;
  return (
    <div className="flex flex-col gap-8">
      <div className="flex items-center gap-3">
        <p className="flex-1 text-sm leading-6 text-muted">
          Calls the web app made in the last 24 hours, counted as it made them. Your users&apos; own providers are never recorded.
        </p>
        <Button variant="ghost" onClick={() => void reload()}>
          Refresh
        </Button>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        {data.services.map((s) => (
          <ServiceCard key={s.service} s={s} />
        ))}
      </div>

      <section>
        <h3 className="mb-3 text-sm font-medium">Database</h3>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Size" value={bytes(db.sizeBytes)} hint={db.kind === "pglite" ? "built-in PGlite" : "Postgres"} />
          <Stat
            label="Schema version"
            value={db.schemaVersion}
            hint={db.schemaVersion === db.latestVersion ? "up to date" : `this code expects ${db.latestVersion}`}
          />
          <Stat label="Query time" value={ms(db.pingMs)} hint="one small query" />
        </div>
      </section>

      <section>
        <h3 className="mb-3 text-sm font-medium">Web processes</h3>
        {data.processes.length === 0 ? (
          <p className="text-sm text-muted">None reported in the last 10 minutes.</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {data.processes.map((p) => (
              <div key={p.id} className="rounded-2xl border border-border p-4">
                <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                  {p.surface === "admin" ? "Admin console" : p.surface === "app" ? "Product" : "Product + console"}
                  {p.current && <Badge>this one</Badge>}
                </p>
                <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                  <dt className="text-muted">Uptime</dt>
                  <dd className="tabular-nums">{duration(data.now - p.startedAt)}</dd>
                  <dt className="text-muted">Memory</dt>
                  <dd className="tabular-nums">{bytes(p.rss)}</dd>
                  <dt className="text-muted">JS heap</dt>
                  <dd className="tabular-nums">{bytes(p.heapUsed)}</dd>
                  <dt className="text-muted">Reported</dt>
                  <dd>{ago(p.seenAt, data.now)}</dd>
                  <dt className="text-muted">Node</dt>
                  <dd className="font-mono text-xs leading-5">{p.node}</dd>
                </dl>
              </div>
            ))}
          </div>
        )}
      </section>

      <section>
        <h3 className="mb-2 text-sm font-medium">Recent errors</h3>
        {data.errors.length === 0 ? (
          <p className="text-sm text-muted">None.</p>
        ) : (
          <ul className="divide-y divide-border">
            {data.errors.map((e, i) => (
              <li key={i} className="flex flex-col gap-0.5 py-2 text-sm sm:flex-row sm:items-baseline sm:gap-4">
                <time className="w-28 shrink-0 text-xs text-muted tabular-nums" title={new Date(e.at).toLocaleString()}>
                  {ago(e.at, data.now)}
                </time>
                <span className="min-w-0 break-words">
                  <span className="font-medium">{SERVICE_LABELS[e.service as keyof typeof SERVICE_LABELS] ?? e.service}</span>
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
  const st = STATUS[s.status];
  const peak = Math.max(1, ...s.hourly.map((h) => h.calls));
  return (
    <div className="rounded-2xl border border-border p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">{SERVICE_LABELS[s.service]}</h3>
        <Badge tone={st.tone}>{st.label}</Badge>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted">Calls</dt>
        <dd className="tabular-nums">{s.calls}</dd>
        <dt className="text-muted">Error rate</dt>
        <dd className={`tabular-nums ${s.errorRate > 0.05 ? "text-[var(--danger)]" : ""}`}>
          {pct(s.errorRate)}
          {s.errors > 0 && <span className="text-muted"> ({s.errors})</span>}
        </dd>
        <dt className="text-muted">Median</dt>
        <dd className="tabular-nums">{ms(s.p50Ms)}</dd>
        <dt className="text-muted">95th pct.</dt>
        <dd className="tabular-nums">{ms(s.p95Ms)}</dd>
        <dt className="text-muted">Slowest</dt>
        <dd className="tabular-nums">{ms(s.maxMs)}</dd>
        <dt className="text-muted">Last hour</dt>
        <dd className="tabular-nums">
          {s.lastHour.calls} calls · {pct(s.lastHour.errorRate)}
        </dd>
      </dl>
      <div className="mt-3 flex h-10 items-end gap-px" role="img" aria-label={`${SERVICE_LABELS[s.service]}: calls per hour, last 24 hours`}>
        {s.hourly.map((h) => (
          <div
            key={h.hour}
            title={`${new Date(h.hour).toLocaleString([], { hour: "numeric", day: "numeric", month: "short" })}: ${h.calls} calls, ${h.errors} errors`}
            className={`flex-1 rounded-sm ${h.errors ? "bg-[var(--danger)]" : "bg-foreground/60"}`}
            style={{ height: `${h.calls ? Math.max(8, (h.calls / peak) * 100) : 4}%`, opacity: h.calls ? 1 : 0.25 }}
          />
        ))}
      </div>
      {s.lastErrorAt && <p className="mt-2 text-xs text-muted">Last error {ago(s.lastErrorAt)}</p>}
    </div>
  );
}
