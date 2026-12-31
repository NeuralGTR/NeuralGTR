import "server-only";

import { INSTALL_RANGES, NEW_COPY, activeCopies, dayOf, dayText, type EverInstalled, type InstallPing, type InstallRange, type InstallRow, type InstallsReport } from "@/lib/analytics/installs";
import { all, get, run } from "@/lib/server/accounts/db";

import { KEEP_MS } from "./store";

/**
 * The daily totals of installed copies (docs/product/analytics.md#app-installs): one report adds one to a total, and
 * the console's numbers are worked out from the totals. Nothing here could tell one copy from another.
 */

const SERIES_DAYS = 30;
/** Totals go after 13 months, like every usage statistic (store.ts KEEP_MS). */
const KEEP_DAYS = Math.floor(KEEP_MS / 86_400_000);
let prunedOn = 0;

export async function countInstall(ping: InstallPing, platform: string, arch: string, now = Date.now()): Promise<void> {
  await run(
    `INSERT INTO install_counts (day, platform, arch, version, from_version, gap, copies) VALUES (?, ?, ?, ?, ?, ?, 1)
     ON CONFLICT (day, platform, arch, version, from_version, gap) DO UPDATE SET copies = install_counts.copies + 1`,
    dayOf(now),
    platform,
    arch,
    ping.version,
    ping.from ?? "",
    ping.gap,
  );
  if (prunedOn !== dayOf(now)) {
    prunedOn = dayOf(now);
    await run("DELETE FROM install_counts WHERE day < ?", dayOf(now) - KEEP_DAYS);
  }
}

/** Every new install still counted, by system. Bots that fetch a file, second downloads and updates aren't in it. */
export async function everInstalled(): Promise<EverInstalled> {
  const r = await get<Record<"since" | "mac" | "windows" | "linux", unknown>>(
    `SELECT MIN(day) AS since, SUM(copies) FILTER (WHERE gap = ? AND platform = 'darwin') AS mac,
       SUM(copies) FILTER (WHERE gap = ? AND platform = 'win32') AS windows, SUM(copies) FILTER (WHERE gap = ? AND platform = 'linux') AS linux
     FROM install_counts`,
    NEW_COPY,
    NEW_COPY,
    NEW_COPY,
  );
  const [mac, windows, linux] = [Number(r?.mac ?? 0), Number(r?.windows ?? 0), Number(r?.linux ?? 0)];
  return { mac, windows, linux, total: mac + windows + linux, since: r?.since === null || r?.since === undefined ? null : dayText(Number(r.since)) };
}

export async function installsReport(range: InstallRange, now = Date.now()): Promise<Omit<InstallsReport, "latest" | "downloads" | "ngtr">> {
  const today = dayOf(now);
  const days = INSTALL_RANGES[range];
  const [rows, ever, devices] = await Promise.all([
    all<InstallRow>(
      `SELECT day, platform, arch, version, from_version AS "from", gap, SUM(copies) AS copies FROM install_counts
       WHERE day > ? GROUP BY 1, 2, 3, 4, 5, 6`,
      today - 2 * SERIES_DAYS,
    ),
    get<{ since: unknown; installed: unknown }>("SELECT MIN(day) AS since, SUM(copies) FILTER (WHERE gap = ?) AS installed FROM install_counts", NEW_COPY),
    all<{ app: string; version: string; devices: unknown }>(
      `SELECT m[1] AS app, m[2] AS version, COUNT(*) AS devices
       FROM (SELECT regexp_match(user_agent, '^NeuralGTR-(Desktop|ngtr)/([0-9]+\\.[0-9]+\\.[0-9]+[0-9A-Za-z.-]*)') AS m
             FROM sessions WHERE kind = 'session' AND surface <> 'admin' AND expires_at > ? AND last_seen_at > ?) s
       WHERE m IS NOT NULL GROUP BY 1, 2 ORDER BY devices DESC, version DESC`,
      now,
      now - 30 * 86_400_000,
    ),
  ]);
  const counted = rows.map((r) => ({ ...r, day: Number(r.day), gap: Number(r.gap), copies: Number(r.copies) }));
  return {
    range,
    now: activeCopies(counted, today, days),
    before: activeCopies(counted, today - days, days).total,
    series: Array.from({ length: SERIES_DAYS }, (_, i) => {
      const day = today - SERIES_DAYS + 1 + i;
      return { at: `${dayText(day)}T00:00:00`, copies: activeCopies(counted, day, 1).total };
    }),
    since: ever?.since === null || ever?.since === undefined ? null : dayText(Number(ever.since)),
    installedEver: Number(ever?.installed ?? 0),
    devices: devices.map((d) => ({ app: d.app === "ngtr" ? "ngtr" : "desktop", version: d.version, devices: Number(d.devices) })),
  };
}
