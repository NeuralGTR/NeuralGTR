/**
 * The usage allowance (docs/product/accounts.md#usage-allowance): what a reply costs and how much of it each
 * account and guest may use. Cost is **model time**, the seconds a reply holds one of a GPU's reply slots
 * (reading the prompt plus writing the reply), so a long prompt, a slow dense model or a Code turn of many
 * tool steps costs what it really takes from the GPU, and a short "hi" costs almost nothing. Pure, so it is
 * tested; the database side is lib/server/accounts/allowance.ts.
 */

/** Spend is kept in buckets of this length; a window's reset time is exact to one bucket. */
export const BUCKET_MS = 10 * 60_000;
export const WINDOW_MS = 5 * 60 * 60_000;
export const WEEK_MS = 7 * 24 * 60 * 60_000;

/**
 * Without `timings` from the server (anything but llama-server), model time is estimated from the token counts at
 * an L4's rough speed for our hosted models: prompt tokens read per second and reply tokens written per second.
 */
export const ESTIMATE_PROMPT_PER_S = 1000;
export const ESTIMATE_REPLY_PER_S = 30;

/** What the model server reported for one reply (the stream's final `usage` chunk, lib/usage-meter.ts). */
export interface ReplyUsage {
  prompt_tokens: number;
  completion_tokens: number;
  /** Prompt tokens served from the server's cache (OpenAI's `prompt_tokens_details.cached_tokens`). */
  cached_tokens?: number;
  /** llama-server's own timing of the reply, in milliseconds. */
  timings?: { prompt_ms?: number; predicted_ms?: number };
}

/** The model time one reply cost, in milliseconds. Cached prompt tokens cost nothing: the server didn't read them again. */
export function modelMs(u: ReplyUsage): number {
  const t = u.timings;
  if (t && (Number.isFinite(t.prompt_ms) || Number.isFinite(t.predicted_ms))) {
    return Math.max(0, Math.round((Number(t.prompt_ms) || 0) + (Number(t.predicted_ms) || 0)));
  }
  const fresh = Math.max(0, u.prompt_tokens - (u.cached_tokens ?? 0));
  return Math.round((fresh / ESTIMATE_PROMPT_PER_S + Math.max(0, u.completion_tokens) / ESTIMATE_REPLY_PER_S) * 1000);
}

export interface SpendBucket {
  /** Start of the bucket (ms since the epoch, a multiple of BUCKET_MS). */
  bucket: number;
  /** Model time spent in it, ms. */
  ms: number;
}

export const bucketOf = (at: number) => Math.floor(at / BUCKET_MS) * BUCKET_MS;

/** One limit as the user sees it: how much of it is used and when it frees up. */
export interface AllowanceMeter {
  /** The limit, ms of model time. */
  limitMs: number;
  usedMs: number;
  /** When enough of the spend has left the window to be under the limit again (ms), or null when it already is. */
  resetsAt: number | null;
}

/**
 * The meter of one rolling window: spend in buckets that started after `now - windowMs`. When the limit is reached,
 * `resetsAt` is when the oldest buckets have left the window and the rest is under the limit again.
 */
export function meter(buckets: readonly SpendBucket[], now: number, windowMs: number, limitMs: number): AllowanceMeter {
  const inWindow = buckets.filter((b) => b.bucket + BUCKET_MS > now - windowMs).sort((a, b) => a.bucket - b.bucket);
  const usedMs = inWindow.reduce((s, b) => s + b.ms, 0);
  if (usedMs < limitMs) return { limitMs, usedMs, resetsAt: null };
  let left = usedMs;
  for (const b of inWindow) {
    left -= b.ms;
    if (left < limitMs) return { limitMs, usedMs, resetsAt: b.bucket + BUCKET_MS + windowMs };
  }
  return { limitMs, usedMs, resetsAt: now + windowMs };
}

/** The share used, 0-100 (whole percent, capped). */
export const percentUsed = (m: AllowanceMeter) => (m.limitMs > 0 ? Math.min(100, Math.floor((m.usedMs / m.limitMs) * 100)) : 0);

/** The allowance of one account or guest right now: its 5-hour and weekly meters (null = that limit is off). */
export interface AllowanceStatus {
  window: AllowanceMeter | null;
  week: AllowanceMeter | null;
}

/** The limit that stops the next message, or null when there is room. The later reset wins: both must free up. */
export function blockingMeter(s: AllowanceStatus): { which: "window" | "week"; meter: AllowanceMeter } | null {
  const full = (["window", "week"] as const)
    .map((which) => ({ which, meter: s[which] }))
    .filter((x): x is { which: "window" | "week"; meter: AllowanceMeter } => !!x.meter && x.meter.usedMs >= x.meter.limitMs);
  if (!full.length) return null;
  return full.reduce((a, b) => ((b.meter.resetsAt ?? 0) > (a.meter.resetsAt ?? 0) ? b : a));
}

/** "in 2 h 5 min", "in 12 min", "in 3 days": how long until `at`. */
export function untilText(at: number, now: number): string {
  const min = Math.max(1, Math.ceil((at - now) / 60_000));
  if (min < 60) return `in ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 48) return `in ${h} h${min % 60 ? ` ${min % 60} min` : ""}`;
  return `in ${Math.round(h / 24)} days`;
}

/**
 * The `RateLimit-Policy` and `RateLimit` header values (IETF draft-ietf-httpapi-ratelimit-headers): the quota of
 * each window in seconds of model time, what remains and seconds until the window frees up. Only the limits
 * that are on are named.
 */
export function rateLimitHeaders(s: AllowanceStatus, now: number): Record<string, string> {
  const parts: [string, AllowanceMeter, number][] = [];
  if (s.window) parts.push(["5h", s.window, WINDOW_MS]);
  if (s.week) parts.push(["week", s.week, WEEK_MS]);
  if (!parts.length) return {};
  const secs = (ms: number) => Math.max(0, Math.round(ms / 1000));
  return {
    "RateLimit-Policy": parts.map(([name, m, w]) => `"${name}";q=${secs(m.limitMs)};w=${secs(w)}`).join(", "),
    RateLimit: parts
      .map(([name, m, w]) => `"${name}";r=${secs(Math.max(0, m.limitMs - m.usedMs))};t=${secs(m.resetsAt ? m.resetsAt - now : w)}`)
      .join(", "),
  };
}
