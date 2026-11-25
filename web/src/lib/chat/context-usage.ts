import { estimateTokens, messageText } from "@/lib/chat/attachments";
import type { ChatMessage } from "@/types/chat";

/**
 * How full the model's context window is (the composer's context meter, docs/product/web.md#context-meter).
 * Exact when the server reported the last reply's prompt tokens: that reply's prompt plus its own
 * tokens is what the window held at its end, and anything after it is estimated. Otherwise every
 * message is estimated (about four characters a token).
 */
export interface ContextUsage {
  /** Tokens the next request would start from, before the draft. */
  used: number;
  /** `used` comes from the server's own count of the last reply. */
  exact: boolean;
}

export function contextUsage(messages: ChatMessage[], summaryTokens = 0): ContextUsage {
  let i = messages.length - 1;
  while (i >= 0 && !(messages[i].role === "assistant" && messages[i].stats?.prompt)) i--;
  const estimate = (list: ChatMessage[]) => list.reduce((n, m) => n + estimateTokens(messageText(m)), 0);
  if (i >= 0) {
    const s = messages[i].stats!;
    return { used: s.prompt! + s.tokens + estimate(messages.slice(i + 1)), exact: true };
  }
  return { used: summaryTokens + estimate(messages), exact: false };
}

/** Share of the window in use, 0-1 (more than 1 when it no longer fits and older turns get summarized). */
export const contextShare = (used: number, contextLength: number | undefined) => (contextLength ? used / contextLength : 0);
