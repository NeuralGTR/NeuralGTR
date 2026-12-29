import "server-only";

import { randomUUID } from "node:crypto";

import {
  LATENCY_BUCKETS,
  SERVICES,
  bucketOf,
  describeFailure,
  serverLabel,
  summarize,
  type CallRow,
  type HealthReport,
  type ServiceName,
} from "@/lib/health";
import { surface } from "@/lib/surface";

import { all, count, databaseKind, get, run } from "./accounts/db";
import { MIGRATIONS } from "./accounts/schema";

/**
 * Records the web app's calls to our own model, search and embedding servers (docs/product/admin.md#system-health).
 * Calls are counted in memory per service and minute and written to the database about every 30
 * seconds, one row per process and minute, with the recent failures (status or error code only).
 * The admin console reads them back (`healthReport`), so it never calls those servers itself.
 *
 * Never recorded: the user's own providers (their calls don't come here), what was asked, URLs
 * beyond our server's host.
 */

const FLUSH_MS = 30_000;
const KEEP_MS = 7 * 24 * 60 * 60_000;
const KEEP_ERRORS = 500;

interface Pending {
  service: ServiceName;
  minute: number;
  calls: number;
  errors: number;
  totalMs: number;
  maxMs: number;
  buckets: number[];
}

interface State {
  id: string;
  startedAt: number;
  pending: Map<string, Pending>;
  errors: { at: number; service: ServiceName; server: string; status: number | null; message: string }[];
  timer?: ReturnType<typeof setInterval>;
  lastPrune: number;
}

const g = globalThis as unknown as { __neuralgtrHealth?: State };
const state = (): State =>
  (g.__neuralgtrHealth ??= { id: randomUUID(), startedAt: Math.round(Date.now() - process.uptime() * 1000), pending: new Map(), errors: [], lastPrune: 0 });

/** With accounts off there is no database, so nothing is kept. */
const enabled = () => process.env.NEURALGTR_ACCOUNTS?.trim().toLowerCase() !== "off";

function ensureTimer() {
  const s = state();
  if (s.timer || process.env.NODE_ENV === "test") return;
  s.timer = setInterval(() => void flushHealth().catch((e) => console.error("health:", e instanceof Error ? e.message : e)), FLUSH_MS);
  s.timer.unref?.();
}

export interface CallOutcome {
  /** How long until the server answered (headers, for a stream). */
  ms: number;
  /** The HTTP status, or null when the call never got one (refused, timed out). */
  status: number | null;
  /** The thrown error when there was no status; only its code is kept. */
  error?: unknown;
  /** Our server's URL; only its host is kept. */
  url?: string;
}

/** Counts one call. A 5xx, a 429 or no answer is an error; a call the user cancelled is not counted at all. */
export function recordCall(service: ServiceName, o: CallOutcome) {
  if (!enabled()) return;
  const s = state();
  const now = Date.now();
  const minute = Math.floor(now / 60_000) * 60_000;
  const key = `${service}:${minute}`;
  const p = s.pending.get(key) ?? { service, minute, calls: 0, errors: 0, totalMs: 0, maxMs: 0, buckets: new Array(LATENCY_BUCKETS.length + 1).fill(0) };
  const ms = Math.max(0, Math.round(o.ms));
  const failed = o.status === null || o.status >= 500 || o.status === 429;
  p.calls++;
  p.totalMs += ms;
  p.maxMs = Math.max(p.maxMs, ms);
  p.buckets[bucketOf(ms)]++;
  if (failed) {
    p.errors++;
    if (s.errors.length < 100) s.errors.push({ at: now, service, server: o.url ? serverLabel(o.url) : "", status: o.status, message: describeFailure(o.status, o.error) });
  }
  s.pending.set(key, p);
  ensureTimer();
}

/**
 * Times `call` (a fetch to one of our servers) and records it. Cancelled calls (the user's own
 * `signal`) are not counted; the error is rethrown either way.
 */
export async function timed(service: ServiceName, url: string, call: () => Promise<Response>, signal?: AbortSignal): Promise<Response> {
  const start = performance.now();
  try {
    const res = await call();
    recordCall(service, { ms: performance.now() - start, status: res.status, url });
    return res;
  } catch (e) {
    if (!signal?.aborted) recordCall(service, { ms: performance.now() - start, status: null, error: e, url });
    throw e;
  }
}

/** Writes what this process counted, and its heartbeat, to the database. */
export async function flushHealth(): Promise<void> {
  if (!enabled()) return;
  const s = state();
  const rows = [...s.pending.values()];
  const errors = s.errors.splice(0);
  s.pending.clear();
  for (const r of rows) {
    await run(
      "INSERT INTO service_calls (service, minute, calls, errors, total_ms, max_ms, buckets) VALUES (?, ?, ?, ?, ?, ?, ?)",
      r.service,
      r.minute,
      r.calls,
      r.errors,
      r.totalMs,
      r.maxMs,
      JSON.stringify(r.buckets),
    );
  }
  for (const e of errors) {
    await run("INSERT INTO service_errors (at, service, server, status, message) VALUES (?, ?, ?, ?, ?)", e.at, e.service, e.server, e.status, e.message);
  }
  const mem = process.memoryUsage();
  const now = Date.now();
  await run(
    `INSERT INTO processes (id, surface, started_at, seen_at, rss, heap_used, node) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET seen_at = EXCLUDED.seen_at, rss = EXCLUDED.rss, heap_used = EXCLUDED.heap_used`,
    s.id,
    surface(),
    s.startedAt,
    now,
    mem.rss,
    mem.heapUsed,
    process.version,
  );
  if (now - s.lastPrune > 10 * 60_000) {
    s.lastPrune = now;
    await run("DELETE FROM service_calls WHERE minute < ?", now - KEEP_MS);
    await run("DELETE FROM service_errors WHERE at < ? OR id <= (SELECT id FROM service_errors ORDER BY id DESC OFFSET ? LIMIT 1)", now - KEEP_MS, KEEP_ERRORS);
    await run("DELETE FROM processes WHERE seen_at < ?", now - 24 * 60 * 60_000);
  }
}

/** Everything the System page shows. Flushes this process first, so its own numbers are current. */
export async function healthReport(): Promise<HealthReport> {
  ensureTimer();
  await flushHealth();
  const now = Date.now();
  const raw = await all<{ service: string; minute: number; calls: number; errors: number; total_ms: number; max_ms: number; buckets: string }>(
    "SELECT service, minute, calls, errors, total_ms, max_ms, buckets FROM service_calls WHERE minute > ?",
    now - 24 * 60 * 60_000,
  );
  const rows: CallRow[] = raw.map((r) => ({
    service: r.service,
    minute: r.minute,
    calls: r.calls,
    errors: r.errors,
    totalMs: r.total_ms,
    maxMs: r.max_ms,
    buckets: JSON.parse(r.buckets) as number[],
  }));
  const errors = await all<{ at: number; service: string; server: string; status: number | null; message: string }>(
    "SELECT at, service, server, status, message FROM service_errors ORDER BY id DESC LIMIT 50",
  );
  const lastError = new Map<string, number>();
  for (const e of await all<{ service: string; at: number }>("SELECT service, MAX(at) AS at FROM service_errors GROUP BY service")) {
    lastError.set(e.service, e.at);
  }

  const t0 = performance.now();
  const schemaVersion = await count("SELECT version AS n FROM schema_version");
  const pingMs = Math.round((performance.now() - t0) * 10) / 10;
  const sizeBytes = await get<{ n: number }>("SELECT pg_database_size(current_database()) AS n")
    .then((r) => (r ? Number(r.n) : null))
    .catch(() => null);
  const procs = await all<{ id: string; surface: string; started_at: number; seen_at: number; rss: number; heap_used: number; node: string }>(
    "SELECT * FROM processes WHERE seen_at > ? ORDER BY surface, started_at",
    now - 10 * 60_000,
  );
  const me = state().id;

  return {
    now,
    services: SERVICES.map((s) => summarize(s, rows, now, lastError.get(s) ?? null)),
    errors,
    database: { kind: await databaseKind(), sizeBytes, schemaVersion, latestVersion: MIGRATIONS.length, pingMs },
    processes: procs.map((p) => ({
      id: p.id,
      surface: p.surface,
      startedAt: p.started_at,
      seenAt: p.seen_at,
      rss: p.rss,
      heapUsed: p.heap_used,
      node: p.node,
      current: p.id === me,
    })),
  };
}

/** Tests: forget what this process counted. */
export function resetHealthForTests() {
  const s = state();
  s.pending.clear();
  s.errors.length = 0;
  s.lastPrune = 0;
}
