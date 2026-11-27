/**
 * Usage limits for NeuralGTR Code (docs/product/desktop.md#usage-limits): a cap on the tokens a turn may use, and on
 * the tokens and dollars a session may use, set in Settings → Code. Counted from the providers' own token counts on
 * each step (subagents' steps included) and the price kept on each step; a step without a count isn't guessed. The
 * loop checks before every model call, so a turn stops between steps, never in the middle of a tool call; past 80% the
 * workspace says so above the message box, before the cap is reached.
 */

import type { AgentItem } from "./loop";

export interface UsageLimits {
  /** Tokens (read + written) one turn may use; 0 is no cap. */
  turnTokens: number;
  /** Tokens the whole session may use; 0 is no cap. */
  sessionTokens: number;
  /** US dollars the whole session may cost, from the catalog's list prices; 0 is no cap. */
  sessionCost: number;
}

export interface Usage {
  tokens: number;
  cost: number;
}

/** From this share of a cap on, the workspace warns. */
export const NEAR = 0.8;

/** Tokens and dollars of the steps in `items` (and of the subagents under their `task` calls). */
export function usageOf(items: readonly AgentItem[]): Usage {
  const u: Usage = { tokens: 0, cost: 0 };
  for (const it of items) {
    if (it.kind === "assistant" && it.usage) {
      u.tokens += it.usage.input + it.usage.output;
      u.cost += it.cost ?? 0;
    } else if (it.kind === "tool" && it.sub) {
      const s = usageOf(it.sub);
      u.tokens += s.tokens;
      u.cost += s.cost;
    }
  }
  return u;
}

/** Where the current turn starts: after the last message the user typed. */
export const turnStart = (items: readonly AgentItem[]): number => items.findLastIndex((it) => it.kind === "user" && !it.auto);

const tokens = (n: number) => (n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(1)}M` : n >= 100_000 ? `${Math.round(n / 1000)}K` : n >= 1000 ? `${+(n / 1000).toFixed(1)}K` : String(n));
const usd = (n: number) => `$${n < 10 ? n.toFixed(2) : Math.round(n)}`;

export interface LimitState {
  /** A cap is reached: the turn stops before its next model call, and this says why and what to do. */
  over: string | null;
  /** A cap is close (NEAR): said above the message box. */
  near: string | null;
}

/** How the session stands against the caps. */
export function limitState(items: readonly AgentItem[], limits: UsageLimits): LimitState {
  const session = usageOf(items);
  const turn = usageOf(items.slice(Math.max(0, turnStart(items))));
  const checks = [
    { cap: limits.turnTokens, used: turn.tokens, what: "this turn", show: tokens, unit: " tokens" },
    { cap: limits.sessionTokens, used: session.tokens, what: "this session", show: tokens, unit: " tokens" },
    { cap: limits.sessionCost, used: session.cost, what: "this session", show: usd, unit: "" },
  ].filter((c) => c.cap > 0);
  const over = checks.find((c) => c.used >= c.cap);
  if (over)
    return {
      over: `Stopped: ${over.what} used ${over.show(over.used)}${over.unit}, past its cap of ${over.show(over.cap)}${over.unit}. ${
        over.what === "this turn" ? "Send a message to go on with a new turn" : "Start a new session"
      }, or raise the cap in Settings → Code → Usage limits.`,
      near: null,
    };
  const near = checks.filter((c) => c.used >= c.cap * NEAR).sort((a, b) => b.used / b.cap - a.used / a.cap)[0];
  return {
    over: null,
    near: near ? `${near.what[0].toUpperCase()}${near.what.slice(1)} has used ${Math.round((near.used / near.cap) * 100)}% of its cap (${near.show(near.used)} of ${near.show(near.cap)}${near.unit}).` : null,
  };
}
