import type { ModelPricing } from "@/lib/models/catalog";
import type { ChatMessage, ReplyStats } from "@/types/chat";

/**
 * Usage and cost per reply and per chat (docs/product/web.md#usage-and-cost): the tokens each reply read and
 * wrote, as the server reported them, and for the user's own keys the price at the provider's list price
 * from the model catalog. Our hosted models have no per-token price, so they show tokens only.
 */

/** US dollars for `input` tokens read and `output` written at `pricing` (per million tokens). */
export function replyCost(input: number, output: number, pricing: ModelPricing): number {
  return (input * pricing.input + output * pricing.output) / 1_000_000;
}

/**
 * A finished request's stats added to the part of the same reply before it (a continued reply), with the cost
 * when the model has a price. `usage` is null when the server sent none: `chunks` stands in for the output.
 */
export function addReplyStats(
  prev: ReplyStats | undefined,
  usage: { prompt_tokens: number; completion_tokens: number } | null,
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
  if (part.pricing && usage) out.cost = replyCost(usage.prompt_tokens, usage.completion_tokens, part.pricing) + (prev?.cost ?? 0);
  return out;
}

export interface ChatUsage {
  replies: number;
  input: number;
  output: number;
  /** Some replies' counts are estimates (the server reported no usage). */
  estimated: boolean;
  /** Dollars of the priced replies; null when none was priced. */
  cost: number | null;
  /** Replies without a price (our hosted models, or a provider the catalog doesn't price). */
  unpriced: number;
}

/** The chat's replies added up (the versions shown; earlier versions of a regenerated reply aren't counted). */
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
    else u.cost = (u.cost ?? 0) + s.cost;
  }
  return u;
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
  const parts = [
    s.input ? `Read ${s.input.toLocaleString()} tokens, wrote ${s.tokens.toLocaleString()}` : `Wrote ${s.estimated ? "about " : ""}${s.tokens.toLocaleString()} tokens`,
  ];
  if (s.estimated) parts.push("the server reported no usage, so this is counted from the stream");
  if (s.cost !== undefined) parts.push(`${formatCost(s.cost)} at your provider's list price (models.dev)`);
  if (when) parts.push(when);
  return parts.join(" · ");
}
