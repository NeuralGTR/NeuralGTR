/**
 * Cache warming (docs/product/desktop.md#cache-warming), off by default in Settings → Code: while a session waits for
 * your next message, a keep-alive request goes to the provider just before its prompt cache runs out (at 90% of the
 * cache's lifetime), so the next real request reads the cached prompt instead of paying to write it again.
 *
 * The keep-alive is the session's last request sent again as it was, with a one-token reply: the same prefix, so it
 * reads (and refreshes) the cached entry. Its reply is thrown away and nothing is added to the session.
 *
 * Rules: at most 30 minutes after the last real request, never while a real request runs, stopped after a cache miss
 * or a failure, only for providers whose cache lifetime is known, and never past the session's usage caps.
 *
 * This file is the pure state machine; `cacheWarmer` in cache-warm.ts is the thin driver that owns the timers and requests.
 */

import type { ModelInfo } from "@/lib/chat/api-client";
import type { ProviderKind } from "@/lib/models/providers";

/**
 * Providers whose prompt cache has a lifetime we know, in milliseconds. Anthropic's default cache lives 5 minutes from
 * its last use; OpenAI keeps cached prefixes 5–10 minutes after the last use, so 5 is the safe end. Others either keep
 * theirs for hours (DeepSeek's disk cache), don't say, or need no warming (our own llama.cpp servers).
 */
export const CACHE_LIFETIME_MS: Partial<Record<ProviderKind, number>> = { anthropic: 5 * 60_000, openai: 5 * 60_000 };
/** A keep-alive goes at this share of the cache's lifetime after it was last used. */
export const WARM_AT = 0.9;
/** No keep-alive later than this after the last real request. */
export const WARM_WINDOW_MS = 30 * 60_000;
/** Keep-alives after one real request, whatever the lifetime (the window allows 6 at 5 minutes). */
export const MAX_WARMS = 8;
/** A keep-alive that read less than this share of its prompt from the cache was a miss: warming stops. */
export const MIN_CACHED_SHARE = 0.5;

/** The cache lifetime of a model's provider, or undefined when it isn't warmed. */
export const cacheLifetime = (info: ModelInfo | undefined): number | undefined => (info?.provider ? CACHE_LIFETIME_MS[info.provider.kind] : undefined);

type Body = Record<string, unknown>;

/** What a keep-alive sends again, and when the cache was last used. */
export interface WarmTarget {
  body: Body;
  ttl: number;
  /** The end of the last real request. */
  lastReal: number;
  /** The last time the cache was read or written (a real request or a keep-alive). */
  used: number;
  warms: number;
}

export type WarmState =
  | { status: "off" }
  /** Real requests in flight; `target` is the newest one that ended. */
  | { status: "busy"; requests: number; target?: WarmTarget }
  | { status: "waiting"; target: WarmTarget; due: number }
  | { status: "warming"; target: WarmTarget; attempt: number }
  | { status: "stopped"; why: "miss" | "failed" | "window" | "cap" | "limit" };

export type WarmEvent =
  | { type: "request-start" }
  /** `target` is set when this request's body may be warmed (warming on, a known lifetime, the main agent's request). */
  | { type: "request-end"; at: number; target?: { body: Body; ttl: number } }
  | { type: "due"; at: number; allowed: boolean }
  | { type: "warm-done"; attempt: number; at: number; input: number; cached: number }
  | { type: "warm-failed"; attempt: number }
  | { type: "forget" };

export type WarmEffect = { type: "schedule"; at: number } | { type: "cancel" } | { type: "send"; body: Body; attempt: number } | { type: "abort" };

export const INITIAL: WarmState = { status: "off" };

const dueOf = (t: WarmTarget) => t.used + Math.floor(t.ttl * WARM_AT);

const idle = (target: WarmTarget | undefined): { state: WarmState; effects: WarmEffect[] } =>
  target ? { state: { status: "waiting", target, due: dueOf(target) }, effects: [{ type: "schedule", at: dueOf(target) }] } : { state: INITIAL, effects: [] };

export function transition(s: WarmState, e: WarmEvent): { state: WarmState; effects: WarmEffect[] } {
  switch (e.type) {
    case "forget":
      return { state: INITIAL, effects: s.status === "warming" ? [{ type: "abort" }, { type: "cancel" }] : [{ type: "cancel" }] };
    case "request-start":
      // A real request always wins: no keep-alive while it runs, and one in flight is dropped.
      if (s.status === "busy") return { state: { ...s, requests: s.requests + 1 }, effects: [] };
      return { state: { status: "busy", requests: 1 }, effects: s.status === "warming" ? [{ type: "abort" }, { type: "cancel" }] : [{ type: "cancel" }] };
    case "request-end": {
      if (s.status !== "busy") return { state: s, effects: [] };
      const target: WarmTarget | undefined = e.target ? { ...e.target, lastReal: e.at, used: e.at, warms: 0 } : s.target;
      // A request that can't be warmed (a subagent's, a helper call) leaves the newest warmable one as the target.
      if (s.requests > 1) return { state: { status: "busy", requests: s.requests - 1, target }, effects: [] };
      return idle(target);
    }
    case "due": {
      if (s.status !== "waiting") return { state: s, effects: [] };
      const t = s.target;
      if (!e.allowed) return { state: { status: "stopped", why: "limit" }, effects: [] };
      // The cache would outlive the window anyway once this one is sent: stop when the window is over.
      if (e.at >= t.lastReal + WARM_WINDOW_MS) return { state: { status: "stopped", why: "window" }, effects: [] };
      if (t.warms >= MAX_WARMS) return { state: { status: "stopped", why: "cap" }, effects: [] };
      const attempt = t.warms + 1;
      return { state: { status: "warming", target: t, attempt }, effects: [{ type: "send", body: t.body, attempt }] };
    }
    case "warm-done": {
      if (s.status !== "warming" || e.attempt !== s.attempt) return { state: s, effects: [] };
      if (e.input <= 0 || e.cached / e.input < MIN_CACHED_SHARE) return { state: { status: "stopped", why: "miss" }, effects: [] };
      return idle({ ...s.target, used: e.at, warms: s.attempt });
    }
    case "warm-failed":
      if (s.status !== "warming" || e.attempt !== s.attempt) return { state: s, effects: [] };
      return { state: { status: "stopped", why: "failed" }, effects: [] };
  }
}

