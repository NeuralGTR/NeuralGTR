import { chatWindow, type ModelInfo } from "@/lib/chat/api-client";
import { chatUsage, formatCost, spendState, type ChatUsage } from "@/lib/chat/chat-usage";
import type { ContextUsage } from "@/lib/chat/context-usage";
import { formatter, translator } from "@/lib/i18n/core";
import { isAnywhereModel } from "@/lib/models/anywhere";
import { modelTitle } from "@/lib/models/model-strengths";
import type { ChatSettings, Conversation, SpendLimits } from "@/types/chat";

/** The context meter's figures and words (docs/product/web.md#context-meter), for the page and the native app. */
export interface ContextInfo {
  /** Tokens the chat takes now (lib/chat/context-usage.ts). */
  used: number;
  /** `used` is the server's own count, not an estimate. */
  exact: boolean;
  contextLength?: number;
  /** The model's display name. */
  model: string;
  /** Where the chat goes: "NeuralGTR servers" or the provider's name. */
  where: string;
  messages: number;
  /** Older turns are folded into a summary (lib/chat/context.ts). */
  summarized: boolean;
  /** The last reply: its length and speed. */
  lastReply?: { tokens: number; perSecond: number };
  /** Longest reply allowed (Settings → Responses or the model's own option). */
  maxReply: number;
  /** Every reply in this chat added up (docs/product/web.md#usage-and-cost). */
  chat?: ChatUsage;
  /** Spending limits set for your own keys, with what is spent against each (docs/product/web.md#spending-limits). */
  limits?: { kind: "chat" | "day"; spent: number; limit: number }[];
}

/** Of a chat with the model that answers next. */
export function chatContextInfo(chat: Conversation | null, model: ModelInfo, usage: ContextUsage, settings: ChatSettings, all: Conversation[]): ContextInfo {
  const messages = chat?.messages ?? [];
  const last = messages.findLast((m) => m.role === "assistant" && m.stats)?.stats;
  const options = settings.modelOptions[model.id];
  return {
    ...usage,
    contextLength: chatWindow(model),
    model: modelTitle(model, options?.alias),
    where: isAnywhereModel(model) ? model.provider!.label : model.provider ? `${model.provider.label}, your key` : "NeuralGTR servers",
    messages: messages.length,
    summarized: !!chat?.summary,
    lastReply: last ? { tokens: last.tokens, perSecond: last.ms > 0 ? (last.tokens / last.ms) * 1000 : 0 } : undefined,
    maxReply: options?.maxTokens ?? settings.maxTokens,
    chat: chatUsage(messages),
    limits: model.pricing && chat ? spendRows(all, chat.id, settings.spendLimits) : undefined,
  };
}

/** The chat's running total beside the ring: its cost on your own keys, else its tokens (hosted models have no price). */
export function chatTotal(spent: ChatUsage | undefined): string | null {
  if (spent?.cost != null) return formatCost(spent.cost);
  if (!spent?.replies) return null;
  const t = translator("chat");
  return t("contextMeter.rows.tokensShort", { count: formatter().number(spent.input + spent.output, { notation: "compact" }) });
}

/** The card's lines: what each is, and its value. */
export function contextRows(info: ContextInfo, draft: number): [string, string][] {
  const t = translator("chat");
  const spent = info.chat;
  const rows: [string, string][] = [
    [t("contextMeter.rows.model"), info.model],
    [t("contextMeter.rows.runsOn"), info.where],
    [t("contextMeter.rows.messages"), formatter().number(info.messages)],
    [t("contextMeter.rows.longestReply"), t("contextMeter.rows.tokens", { count: info.maxReply, about: "false" })],
  ];
  if (info.lastReply)
    rows.push([
      t("contextMeter.rows.lastReply"),
      t("contextMeter.rows.lastReplyValue", { count: info.lastReply.tokens, perSecond: info.lastReply.perSecond ? Math.round(info.lastReply.perSecond) : 0 }),
    ]);
  if (draft) rows.push([t("contextMeter.rows.draft"), t("contextMeter.rows.tokens", { count: draft, about: String(!info.exact) })]);
  if (spent?.replies) {
    rows.push([t("contextMeter.rows.thisChat"), t("contextMeter.rows.thisChatValue", { input: spent.input, output: spent.output, about: String(!!spent.estimated) })]);
    if (spent.cost !== null) rows.push([t("contextMeter.rows.cost"), t("contextMeter.rows.costValue", { cost: formatCost(spent.cost), unpriced: spent.unpriced ?? 0 })]);
  }
  for (const l of info.limits ?? [])
    rows.push([
      l.kind === "chat" ? t("contextMeter.rows.chatLimit") : t("contextMeter.rows.dayLimit"),
      t("contextMeter.rows.limitValue", { spent: formatCost(l.spent), limit: formatCost(l.limit) }),
    ]);
  return rows;
}

/** The context card's spending-limit rows: each limit set, with what is spent against it. */
function spendRows(conversations: Conversation[], convId: string, limits: SpendLimits | undefined) {
  if (!limits?.chat && !limits?.day) return undefined;
  const s = spendState(conversations, convId, limits, Date.now());
  return [
    ...(limits.chat ? [{ kind: "chat" as const, spent: s.chat, limit: limits.chat }] : []),
    ...(limits.day ? [{ kind: "day" as const, spent: s.day, limit: limits.day }] : []),
  ];
}
