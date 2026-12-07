import type { ModelPricing } from "@/lib/models/catalog";
import type { ChatMessage, Conversation, ReplyStats, SpendLimits } from "@/types/chat";
import { translator } from "@/lib/i18n/core";

/**
 * Usage and cost per reply and per chat (docs/product/web.md#usage-and-cost): the tokens each reply read and
 * wrote, as the server reported them, and for the user's own keys the price at the provider's list price
 * from the model catalog. Our hosted models have no per-token price, so they show tokens only.
 */

/**
 * US dollars for `input` tokens read and `output` written at `pricing` (per million tokens). `cached` of the input
 * came from the provider's prompt cache, at its cache-read price when the catalog has one.
 */
export function replyCost(input: number, output: number, pricing: ModelPricing, cached = 0): number {
  const hit = Math.min(cached, input);
  return ((input - hit) * pricing.input + hit * (pricing.cache_read ?? pricing.input) + output * pricing.output) / 1_000_000;
}

/**
 * A finished request's stats added to the part of the same reply before it (a continued reply), with the cost
 * when the model has a price. `usage` is null when the server sent none: `chunks` stands in for the output.
 */
export function addReplyStats(
  prev: ReplyStats | undefined,
  usage: { prompt_tokens: number; completion_tokens: number; prompt_tokens_details?: { cached_tokens?: number } } | null,
  part: { chunks: number; ms: number; model: string; pricing?: ModelPricing },
): ReplyStats | undefined {
  const tokens = usage?.completion_tokens ?? part.chunks;
  if (!tokens) return prev;
  const estimated = !usage || !!prev?.estimated;
  const input = (usage?.prompt_tokens ?? 0) + (prev?.input ?? 0);
  const out: ReplyStats = {
    tokens: tokens + (prev?.tokens ?? 0),
    ms: part.ms + (prev?.ms ?? 0),
    model: part.model,
    // What the model read for this reply, when the server reports it (the context meter).
    ...(usage?.prompt_tokens ? { prompt: usage.prompt_tokens } : {}),
    ...(input ? { input } : {}),
    ...(estimated ? { estimated } : {}),
  };
  // Priced only on reported usage: streamed chunks aren't tokens, and a guessed bill is worse than none.
  if (part.pricing && usage) out.cost = replyCost(usage.prompt_tokens, usage.completion_tokens, part.pricing, usage.prompt_tokens_details?.cached_tokens) + (prev?.cost ?? 0);
  return out;
}

export interface ChatUsage {
  replies: number;
  input: number;
  output: number;
  /** Some replies' counts are estimates (the server reported no usage). */
  estimated: boolean;
  /**
   * Dollars the chat has cost so far; null when no reply was priced. Unlike the token counts it includes the earlier
   * versions of a regenerated reply, since each was paid for (the same total the chat's spending limit sees).
   */
  cost: number | null;
  /** Replies without a price (our hosted models, or a provider the catalog doesn't price). */
  unpriced: number;
}

/** The chat's replies added up: tokens of the versions shown, and the cost of every version (see `cost`). */
export function chatUsage(messages: readonly ChatMessage[]): ChatUsage {
  const u: ChatUsage = { replies: 0, input: 0, output: 0, estimated: false, cost: null, unpriced: 0 };
  for (const m of messages) {
    const s = m.role === "assistant" ? m.stats : undefined;
    if (!s) continue;
    u.replies += 1;
    u.input += s.input ?? 0;
    u.output += s.tokens;
    if (s.estimated) u.estimated = true;
    if (s.cost === undefined) u.unpriced += 1;
    else u.cost = 0;
  }
  const paid = spent(messages);
  if (u.cost !== null || paid > 0) u.cost = paid;
  return u;
}

/**
 * Dollars the replies in `messages` cost, written at or after `since` (Unix ms). Every version counts, including
 * the earlier versions of a regenerated reply: each was paid for, so a spending limit has to see them
 * (docs/product/web.md#spending-limits). A reply without a time counts only when there is no `since`.
 */
export function spent(messages: readonly ChatMessage[], since = 0): number {
  let usd = 0;
  for (const m of messages) {
    if (m.branches) m.branches.tails.forEach((tail, i) => i !== m.branches!.index && (usd += spent(tail, since)));
    const cost = m.role === "assistant" ? m.stats?.cost : undefined;
    if (cost && (!since || (m.createdAt ?? 0) >= since)) usd += cost;
  }
  return usd;
}

/** Local midnight of the day `now` falls on: where "today" starts for the daily limit. */
export const startOfDay = (now: number) => new Date(now).setHours(0, 0, 0, 0);

export interface SpendState {
  /** Dollars spent in this chat, and in every chat since local midnight. */
  chat: number;
  day: number;
  /** The limit that is reached, if any (the chat's first, as it is the narrower one). */
  reached: { kind: "chat" | "day"; limit: number } | null;
}

/** What the user's own keys have spent against their limits; a limit of 0 or none is off. */
export function spendState(conversations: readonly Conversation[], convId: string, limits: SpendLimits | undefined, now: number): SpendState {
  const conv = conversations.find((c) => c.id === convId);
  const chat = conv ? spent(conv.messages) : 0;
  const since = startOfDay(now);
  const day = conversations.reduce((sum, c) => sum + spent(c.messages, since), 0);
  const chatLimit = limits?.chat ?? 0;
  const dayLimit = limits?.day ?? 0;
  const reached = chatLimit > 0 && chat >= chatLimit ? { kind: "chat" as const, limit: chatLimit } : dayLimit > 0 && day >= dayLimit ? { kind: "day" as const, limit: dayLimit } : null;
  return { chat, day, reached };
}

/** What a reply says instead of being sent when a limit is reached: what happened and what to do. */
export function spendLimitMessage(reached: NonNullable<SpendState["reached"]>, spentUsd: number): string {
  const t = translator("chat");
  return t("spend.limitReached", { kind: reached.kind, limit: formatCost(reached.limit), spent: formatCost(spentUsd) });
}

/** A limit as typed in Settings: dollars, or undefined for none (empty, zero, negative or not a number). */
export function parseLimit(text: string): number | undefined {
  const n = Number(text.trim().replace(/^\$/, ""));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : undefined;
}

/** "$0.42", "$0.0031", "<$0.0001": enough digits that a cheap reply doesn't read as $0.00. */
export function formatCost(usd: number): string {
  if (usd <= 0) return "$0";
  if (usd < 0.0001) return "<$0.0001";
  if (usd < 0.01) return `$${usd.toFixed(4)}`;
  if (usd < 1) return `$${usd.toFixed(3)}`;
  return `$${usd.toFixed(2)}`;
}

/** The reply footer's hover text: what it read and wrote, and where the price comes from. */
export function replyUsageNote(s: ReplyStats, when?: string): string {
  const t = translator("chat");
  const parts = [s.input ? t("spend.readWrote", { input: s.input, tokens: s.tokens }) : t("spend.wrote", { about: String(!!s.estimated), tokens: s.tokens })];
  if (s.estimated) parts.push(t("spend.estimated"));
  if (s.cost !== undefined) parts.push(t("spend.listPrice", { cost: formatCost(s.cost) }));
  if (when) parts.push(when);
  return parts.join(" · ");
}
