/**
 * The hosting budget (docs/operations/hosting.md#the-hosting-budget): what the hosted models' GPUs and cloud
 * computers cost per month, worked out on our side so the app stops using them before the provider's free credits
 * run out. A GPU that scales to zero is billed for the time it is awake, not for model time: it starts on a request
 * (about a minute while the model loads) and stops SCALEDOWN_MS after the last one. So the meter keeps, per server,
 * until when it is known to be awake, and charges only time that wasn't already counted. Pure, so it is tested; the
 * database side is lib/server/hosting-budget.ts.
 */

/** A GPU waking from zero is billed while it starts and loads the model. */
export const BOOT_MS = 60_000;
/** How long a GPU stays awake after its last request (`SCALEDOWN` in deploy/modal/gtr_gpu.py). */
export const SCALEDOWN_MS = 120_000;

/**
 * The billed time of keeping a server awake from `from` to `to`, when it was already known to be awake until
 * `awakeUntil` (undefined: not known, so it may be asleep). Overlapping requests are counted once; a request after
 * the server went to sleep pays its start again.
 */
export function cover(awakeUntil: number | undefined, from: number, to: number): { ms: number; awakeUntil: number } {
  if (!(to > from)) return { ms: 0, awakeUntil: awakeUntil ?? 0 };
  if (awakeUntil === undefined || from > awakeUntil) return { ms: BOOT_MS + (to - from), awakeUntil: to };
  return { ms: Math.max(0, to - awakeUntil), awakeUntil: Math.max(awakeUntil, to) };
}

/** Our servers billed by awake time: Modal's scale-to-zero web endpoints. Anything else (a server of your own) is free here. */
export function billedByTime(url: string): boolean {
  try {
    return new URL(url).hostname.endsWith(".modal.run");
  } catch {
    return false;
  }
}

/** Millionths of a dollar for `ms` of GPU time at `hourMicros` an hour. */
export const gpuMicros = (ms: number, hourMicros: number) => Math.ceil((Math.max(0, ms) / 3_600_000) * hourMicros);

/**
 * A dollar amount from a setting, in millionths: `fallback` when unset, null for `off`, and the fallback for anything
 * that isn't a number of dollars (a typo must not lift the cap).
 */
export function dollars(raw: string | undefined, fallback: number): number | null {
  const v = raw?.trim().toLowerCase();
  if (!v) return Math.round(fallback * 1_000_000);
  if (v === "off") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 1_000_000) : Math.round(fallback * 1_000_000);
}
