/**
 * Cache warming's driver (docs/product/desktop.md#cache-warming): turns the machine's effects (cache-warm-machine.ts)
 * into timers and keep-alive requests, one per agent host.
 */

import type { RunOptions } from "./loop";
import { INITIAL, transition, type WarmEvent, type WarmState } from "./cache-warm-machine";

type Body = Record<string, unknown>;

/** A keep-alive that hasn't answered in this long is given up, and warming stops. */
export const WARM_TIMEOUT_MS = 60_000;

/** The keep-alive request: the same body, so the same cached prefix, with a one-token reply. */
export function warmBody(body: Body): Body | null {
  // Anthropic needs room for thinking (lib/server/providers/anthropic.ts raises small replies), and turning thinking
  // off would change the cached prefix: a request with thinking on isn't warmed.
  const kwargs = body.chat_template_kwargs as { enable_thinking?: unknown } | undefined;
  if (kwargs?.enable_thinking === true) return null;
  return { ...body, max_tokens: 1 };
}

export interface WarmOptions {
  /** Read when a request ends: warming on in Settings → Code. */
  enabled: () => boolean;
  /** The provider's cache lifetime (`cacheLifetime`); undefined: not warmed. */
  ttl: number | undefined;
  /** The main agent's system prompt: only requests that start with it are warmed (not a subagent's or a helper's). */
  system: () => string;
  /** Read before each keep-alive: false when the session is past a usage cap (lib/agent/limits.ts). */
  allowed: () => boolean;
}

export interface CacheWarmer {
  /** The session's `complete`, watched: real requests pause warming, and the last one of a turn is kept to warm. */
  wrap(session: string, complete: RunOptions["complete"], o: WarmOptions): RunOptions["complete"];
  /** Drops a session's warming (it was deleted). */
  forget(session: string): void;
  /** For the Inspector and tests: a session's state. */
  state(session: string): WarmState;
  /** Stops every timer (the host is closing). */
  dispose(): void;
}

/** One per agent host: the driver that turns the machine's effects into timers and requests. */
export function cacheWarmer(): CacheWarmer {
  const states = new Map<string, WarmState>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const aborts = new Map<string, AbortController>();
  const inner = new Map<string, { complete: RunOptions["complete"]; o: WarmOptions }>();

  const cancel = (id: string) => {
    clearTimeout(timers.get(id));
    timers.delete(id);
  };
  const dispatch = (id: string, e: WarmEvent) => {
    const { state, effects } = transition(states.get(id) ?? INITIAL, e);
    if (state.status === "off") states.delete(id);
    else states.set(id, state);
    for (const fx of effects) {
      if (fx.type === "cancel") cancel(id);
      else if (fx.type === "abort") {
        aborts.get(id)?.abort();
        aborts.delete(id);
      } else if (fx.type === "schedule") {
        cancel(id);
        const t = setTimeout(() => dispatch(id, { type: "due", at: Date.now(), allowed: inner.get(id)?.o.allowed() ?? false }), Math.max(0, fx.at - Date.now()));
        (t as { unref?: () => void }).unref?.();
        timers.set(id, t);
      } else if (fx.type === "send") void send(id, fx.body, fx.attempt);
    }
  };
  const send = async (id: string, body: Body, attempt: number) => {
    const w = inner.get(id);
    const ab = new AbortController();
    aborts.set(id, ab);
    let timedOut = false;
    const timer = setTimeout(() => ((timedOut = true), ab.abort()), WARM_TIMEOUT_MS);
    (timer as { unref?: () => void }).unref?.();
    let usage: { input: number; cached: number } | null = null;
    try {
      await w!.complete(
        body,
        {
          onDelta: () => undefined,
          onFinish: (_reason, u) => {
            if (u) usage = { input: u.prompt_tokens, cached: u.prompt_tokens_details?.cached_tokens ?? 0 };
          },
        },
        ab.signal,
      );
      if (ab.signal.aborted && !timedOut) return;
      const u = usage as { input: number; cached: number } | null;
      // No token count back: a miss can't be told apart, so it stops rather than paying blind.
      dispatch(id, u && !timedOut ? { type: "warm-done", attempt, at: Date.now(), ...u } : { type: "warm-failed", attempt });
    } catch {
      // Aborted by a real request starting (or the session going): the machine has already moved on.
      if (timedOut || !ab.signal.aborted) dispatch(id, { type: "warm-failed", attempt });
    } finally {
      clearTimeout(timer);
      if (aborts.get(id) === ab) aborts.delete(id);
    }
  };

  return {
    wrap(id, complete, o) {
      inner.set(id, { complete, o });
      return async (body, handlers, signal) => {
        dispatch(id, { type: "request-start" });
        let finished = false;
        try {
          await complete(body, { ...handlers, onFinish: (...a) => ((finished = true), handlers.onFinish(...a)) }, signal);
        } finally {
          const messages = body.messages as { role?: string; content?: unknown }[] | undefined;
          const main = messages?.[0]?.role === "system" && messages[0].content === o.system();
          const warm = finished && !signal.aborted && main && o.ttl && o.enabled() ? warmBody(body) : null;
          dispatch(id, { type: "request-end", at: Date.now(), ...(warm && o.ttl ? { target: { body: warm, ttl: o.ttl } } : {}) });
        }
      };
    },
    forget(id) {
      dispatch(id, { type: "forget" });
      inner.delete(id);
    },
    state: (id) => states.get(id) ?? INITIAL,
    dispose() {
      for (const id of [...states.keys()]) dispatch(id, { type: "forget" });
      inner.clear();
    },
  };
}
