import "server-only";

import { BOOT_MS, SCALEDOWN_MS, billedByTime, cover, dollars, gpuMicros } from "@/lib/accounts/hosting-budget";
import { translator } from "@/lib/i18n/core";
import { untilText } from "@/lib/accounts/allowance";

import { get } from "./accounts/db";
import { gpuMonthMs, monthEnd, monthStart, recordGpu } from "./accounts/allowance";

const errorText = translator("errors");

/**
 * The hosting budget's server side (docs/operations/hosting.md#the-hosting-budget): one monthly amount for
 * everything this server spends at Modal, the hosted models' GPUs (their billed awake time, lib/accounts/hosting-budget.ts)
 * and cloud computers (their runs' charges, lib/server/cloud/broker.ts). Once it's used up the hosted models answer
 * with the site's monthly-capacity message and no cloud computer starts, until the 1st (UTC), so the provider's free
 * credits are never passed. Only servers billed by awake time count (`billedByTime`); with accounts off there is no
 * database to keep the meter in, and nothing is counted.
 *
 * NEURALGTR_HOSTING_BUDGET_USD: the month's amount (default 23, under Modal's $30 of free credits with room for storage,
 * network and the estimate's error; `off` for no cap). NEURALGTR_GPU_HOUR_USD: what one GPU costs an hour awake
 * (default 1.30: an A10G's $0.99, the dearer of the two the GPUs run on, plus the container's memory).
 */

const metering = () => process.env.NEURALGTR_ACCOUNTS?.trim().toLowerCase() !== "off";
export const budgetMicros = () => dollars(process.env.NEURALGTR_HOSTING_BUDGET_USD, 23);
const gpuHourMicros = () => dollars(process.env.NEURALGTR_GPU_HOUR_USD, 1.3) ?? 1_300_000;

const g = globalThis as unknown as { __neuralgtrAwake?: Map<string, number> };
/** Per server, until when it's known to be awake. In memory: after a restart the next request counts as a cold start, which only overcounts. */
const awake = () => (g.__neuralgtrAwake ??= new Map());

/** Counts `server` as awake from `from` to `to` (plus its idle tail is the caller's `to`). */
export function keepAwake(server: string, from: number, to: number): void {
  if (!metering() || !billedByTime(server)) return;
  const c = cover(awake().get(server), from, to);
  awake().set(server, c.awakeUntil);
  recordGpu(c.ms, from).catch((e) => console.error("hosting budget:", e instanceof Error ? e.message : e));
}

/** A request to `server` starting now: it wakes the GPU (if asleep) and keeps it up for its idle tail. */
export const requestStarted = (server: string, at: number) => keepAwake(server, at, at + SCALEDOWN_MS);
/** The request that started at `start` ended now: the GPU was busy until now and stays up for the tail after it. */
export const requestEnded = (server: string, start: number, at: number) => keepAwake(server, start, at + SCALEDOWN_MS);

/** Everything spent at the provider this UTC month, in millionths of a dollar. */
export async function monthSpentMicros(now = Date.now()): Promise<number> {
  const gpu = gpuMicros(await gpuMonthMs(now), gpuHourMicros());
  const cloud = await get<{ n: number }>(
    "SELECT COALESCE(SUM(COALESCE(charged_micros, reserved_micros)), 0) AS n FROM cloud_runs WHERE provider = 'modal' AND created_at >= ?",
    monthStart(now),
  );
  return gpu + Number(cloud?.n ?? 0);
}

/** Whether `extraMicros` more would still fit in this month's budget (always, when there is no cap or no meter). */
export async function budgetAllows(extraMicros: number, now = Date.now()): Promise<boolean> {
  const cap = budgetMicros();
  if (cap === null || !metering()) return true;
  return (await monthSpentMicros(now)) + extraMicros <= cap;
}

/**
 * The answer instead of a request to our hosted models once the month's budget is used: the same words and fields
 * as the site's monthly cap (lib/server/accounts/http.ts), so every client already shows it. Null while there is room,
 * or when none of `servers` is billed by time. A cold start's worth must still fit, so the last request can't pass it.
 */
export async function budgetRefusal(servers: string[], now = Date.now()): Promise<Response | null> {
  if (!servers.some(billedByTime)) return null;
  // Money fails closed: if the meter can't be read, the hosted models wait rather than risk the bill.
  if (await budgetAllows(gpuMicros(BOOT_MS + SCALEDOWN_MS, gpuHourMicros()), now).catch(() => false)) return null;
  return Response.json(
    { error: errorText("limits.siteCapacity", { until: untilText(monthEnd(now), now) }), limit: true, allowance: "site", resetsAt: monthEnd(now) },
    { status: 429 },
  );
}
