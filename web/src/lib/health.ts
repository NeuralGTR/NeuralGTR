/**
 * Service health (docs/product/admin.md#system-health): what the web app saw when it called our own
 * model, search and embedding servers. The web app counts calls per minute (lib/server/health.ts)
 * and the admin console reads the counts from the database, so the console never needs network
 * access to those servers. The user's own providers (docs/product/providers.md) are never counted.
 *
 * This module is the shared part: types and the math that turns minute rows into a report.
 */

export const SERVICES = ["model", "search", "embedding"] as const;
export type ServiceName = (typeof SERVICES)[number];

export const SERVICE_LABELS: Record<ServiceName, string> = {
  model: "Model servers",
  search: "Web search (SearXNG)",
  embedding: "Embedding server",
};

/** Upper bounds (ms) of the latency buckets; one more bucket holds everything slower. */
export const LATENCY_BUCKETS = [100, 250, 500, 1000, 2500, 5000, 10_000, 30_000, 60_000] as const;

export const bucketOf = (ms: number) => {
  const i = LATENCY_BUCKETS.findIndex((b) => ms <= b);
  return i === -1 ? LATENCY_BUCKETS.length : i;
};

/** One process's calls to one service in one minute. */
export interface CallRow {
  service: string;
  minute: number;
  calls: number;
  errors: number;
  totalMs: number;
  maxMs: number;
  buckets: number[];
}

export type ServiceStatus = "ok" | "degraded" | "down" | "idle";

export interface ServiceHealth {
  service: ServiceName;
  status: ServiceStatus;
  /** The last 24 hours. */
  calls: number;
  errors: number;
  errorRate: number;
  avgMs: number | null;
  p50Ms: number | null;
  p95Ms: number | null;
  maxMs: number | null;
  /** The last hour, which decides the status. */
  lastHour: { calls: number; errors: number; errorRate: number; p95Ms: number | null };
  /** 24 hourly points, oldest first. */
  hourly: { hour: number; calls: number; errors: number; p95Ms: number | null }[];
  lastErrorAt: number | null;
}

export interface RecentError {
  at: number;
  service: string;
  server: string;
  status: number | null;
  message: string;
}

export interface ProcessInfo {
  id: string;
  surface: string;
  startedAt: number;
  seenAt: number;
  rss: number;
  heapUsed: number;
  node: string;
  current: boolean;
}

export interface HealthReport {
  now: number;
  services: ServiceHealth[];
  errors: RecentError[];
  database: { kind: string; sizeBytes: number | null; schemaVersion: number; latestVersion: number; pingMs: number };
  /** Web processes (product and console) that reported in the last 10 minutes. */
  processes: ProcessInfo[];
}

const HOUR_MS = 60 * 60_000;

/** A latency percentile from bucket counts: the bucket's upper bound (the slowest call for the last bucket). */
export function percentile(buckets: number[], q: number, maxMs: number): number | null {
  const total = buckets.reduce((a, b) => a + b, 0);
  if (!total) return null;
  let seen = 0;
  for (const [i, n] of buckets.entries()) {
    seen += n;
    if (seen >= q * total) return i < LATENCY_BUCKETS.length ? Math.min(LATENCY_BUCKETS[i], maxMs) : maxMs;
  }
  return maxMs;
}

/**
 * The status from the last hour: idle without calls, down when most calls failed (at least 3),
 * degraded above 5% errors or a p95 over 30 seconds, ok otherwise.
 */
export function statusOf(calls: number, errors: number, p95Ms: number | null): ServiceStatus {
  if (!calls) return "idle";
  const rate = errors / calls;
  if (calls >= 3 && rate >= 0.5) return "down";
  if (rate > 0.05 || (p95Ms ?? 0) > 30_000) return "degraded";
  return "ok";
}

function merge(rows: CallRow[]) {
  const buckets = new Array<number>(LATENCY_BUCKETS.length + 1).fill(0);
  let calls = 0;
  let errors = 0;
  let totalMs = 0;
  let maxMs = 0;
  for (const r of rows) {
    calls += r.calls;
    errors += r.errors;
    totalMs += r.totalMs;
    maxMs = Math.max(maxMs, r.maxMs);
    r.buckets.forEach((n, i) => (buckets[i] += n));
  }
  return { calls, errors, totalMs, maxMs, buckets };
}

/** One service's last 24 hours from its minute rows. */
export function summarize(service: ServiceName, rows: CallRow[], now: number, lastErrorAt: number | null = null): ServiceHealth {
  const mine = rows.filter((r) => r.service === service && r.minute > now - 24 * HOUR_MS);
  const day = merge(mine);
  const hour = merge(mine.filter((r) => r.minute > now - HOUR_MS));
  const p = (m: ReturnType<typeof merge>, q: number) => percentile(m.buckets, q, m.maxMs);
  const lastP95 = p(hour, 0.95);
  const firstHour = Math.floor(now / HOUR_MS) * HOUR_MS - 23 * HOUR_MS;
  const hourly = Array.from({ length: 24 }, (_, i) => {
    const start = firstHour + i * HOUR_MS;
    const m = merge(mine.filter((r) => r.minute >= start && r.minute < start + HOUR_MS));
    return { hour: start, calls: m.calls, errors: m.errors, p95Ms: p(m, 0.95) };
  });
  return {
    service,
    status: statusOf(hour.calls, hour.errors, lastP95),
    calls: day.calls,
    errors: day.errors,
    errorRate: day.calls ? day.errors / day.calls : 0,
    avgMs: day.calls ? Math.round(day.totalMs / day.calls) : null,
    p50Ms: p(day, 0.5),
    p95Ms: p(day, 0.95),
    maxMs: day.calls ? day.maxMs : null,
    lastHour: { calls: hour.calls, errors: hour.errors, errorRate: hour.calls ? hour.errors / hour.calls : 0, p95Ms: lastP95 },
    hourly,
    lastErrorAt,
  };
}

/**
 * A short, private description of a failed call: the HTTP status or the network error's code
 * (ECONNREFUSED, timed out). Never the error's own message, which can hold the URL and so a
 * search query.
 */
export function describeFailure(status: number | null, error?: unknown): string {
  if (status !== null) return `HTTP ${status}`;
  const e = error as { name?: string; code?: string; cause?: { code?: string; name?: string } } | undefined;
  if (e?.name === "TimeoutError" || e?.cause?.name === "TimeoutError") return "timed out";
  const code = e?.cause?.code ?? e?.code;
  if (typeof code === "string" && /^[A-Z0-9_]{2,40}$/.test(code)) return code;
  return typeof e?.name === "string" && /^\w{1,40}$/.test(e.name) ? e.name : "network error";
}

/** The host of one of our own server URLs (never its path, query or credentials). */
export function serverLabel(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
}
