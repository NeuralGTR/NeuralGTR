import { estimateTokens, messageText } from "@/lib/chat/attachments";
import type { ChatMessage, ChatSummary } from "@/types/chat";

/**
 * What GTR knows beyond the chat itself (docs/product/web.md#context): the user's date, time, time
 * zone and locale from the browser, the location they set, and, for chats longer than the
 * model's context, a running summary of the turns that no longer fit. Pure, so it is tested.
 */

/** The facts lines start with these, so the search layer can pass them to the query writer. */
export const NOW_PREFIX = "Current date and time for the user:";
export const PLACE_PREFIX = "The user's location:";

export interface Locality {
  now: Date;
  /** IANA time zone, e.g. "Europe/Istanbul". */
  timeZone: string;
  /** BCP 47 language tag of the browser, e.g. "en-US". */
  locale: string;
  /** What the user typed or detected in Settings ("" when unset). */
  location: string;
}

/** The browser's view of where and when the user is. */
export function browserLocality(location: string): Locality {
  const o = Intl.DateTimeFormat().resolvedOptions();
  return { now: new Date(), timeZone: o.timeZone || "UTC", locale: navigator.language || o.locale || "en-US", location };
}

/** "+03:00" for a time zone at a moment. */
export function utcOffset(now: Date, timeZone: string): string {
  const part = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longOffset" })
    .formatToParts(now)
    .find((p) => p.type === "timeZoneName")?.value;
  const m = part?.match(/GMT([+-]\d{2}:\d{2})?/);
  return m ? (m[1] ?? "+00:00") : "+00:00";
}

/**
 * The lines added to every system prompt: today's date (with weekday and ISO date, so
 * "tomorrow" and "this Friday" work), the local time, time zone, locale and location.
 */
export function localityBlock(l: Locality): string {
  const date = new Intl.DateTimeFormat("en-US", { timeZone: l.timeZone, weekday: "long", year: "numeric", month: "long", day: "numeric" }).format(l.now);
  const time = new Intl.DateTimeFormat("en-US", { timeZone: l.timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(l.now);
  const iso = new Intl.DateTimeFormat("en-CA", { timeZone: l.timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(l.now);
  const region = l.timeZone.includes("/") ? l.timeZone.split("/").slice(1).join(", ").replace(/_/g, " ") : "";
  const place = l.location.trim()
    ? `${PLACE_PREFIX} ${l.location.trim().slice(0, 120)}.`
    : region
      ? `${PLACE_PREFIX} not set; their time zone suggests somewhere near ${region} (approximate).`
      : "";
  return [
    `${NOW_PREFIX} ${date} (${iso}), ${time}, time zone ${l.timeZone} (UTC${utcOffset(l.now, l.timeZone)}). Their language setting is ${l.locale}.`,
    place,
    "Use these for anything about today, dates, times or places near the user. Your training data ends earlier, so for recent events say what you know may be out of date, or search.",
  ]
    .filter(Boolean)
    .join("\n");
}

/** The date and location lines of a system prompt (for the search query writer). */
export function localityFacts(system: string): string {
  return system
    .split("\n")
    .filter((l) => l.startsWith(NOW_PREFIX) || l.startsWith(PLACE_PREFIX))
    .join("\n");
}

const tokensOf = (m: ChatMessage) => estimateTokens(messageText(m)) + 4;

/**
 * Splits a chat into the older turns that don't fit `budget` tokens and the recent ones that
 * do. The latest message is always kept, and the kept part starts at a user message (never at
 * a reply or a tool result without the request before it).
 */
export function fitHistory(messages: ChatMessage[], budget: number): { older: ChatMessage[]; recent: ChatMessage[] } {
  let used = 0;
  let start = messages.length;
  while (start > 0) {
    const t = tokensOf(messages[start - 1]);
    if (start < messages.length && used + t > budget) break;
    used += t;
    start -= 1;
  }
  // Start the kept part at a real user turn.
  while (start > 0 && start < messages.length - 1 && !(messages[start].role === "user" && !messages[start].codeRun)) start += 1;
  return { older: messages.slice(0, start), recent: messages.slice(start) };
}

/** The older turns not yet in `summary` (all of them without one, or when they changed). */
export function unsummarized(older: ChatMessage[], summary: ChatSummary | undefined): ChatMessage[] | null {
  if (!older.length) return [];
  if (!summary) return older;
  const at = older.findIndex((m) => m.id === summary.upTo);
  // The summary covers messages that are no longer there (edited, removed): start over.
  if (at < 0) return null;
  return older.slice(at + 1);
}

/** The prompt that folds new older turns into the running summary. */
export function summaryPrompt(previous: string, turns: ChatMessage[], speakers = false): string {
  const text = turns
    .filter((m) => m.content || m.codeRun)
    .map((m) => {
      const who = m.role === "user" ? (m.codeRun ? "Tool" : speakers && m.author ? m.author.name : "User") : "Assistant";
      return `${who}: ${messageText(m).slice(0, 4000)}`;
    })
    .join("\n\n");
  return [
    "You keep a running summary of an earlier part of a conversation, so the assistant can continue it without the full text.",
    "Keep every fact, name, number, decision, preference, open question and instruction the user gave; drop small talk. Write plain notes, at most about 250 words.",
    previous ? `Summary so far:\n${previous}` : "",
    `New part of the conversation:\n${text}`,
    "Updated summary:",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** How the summary is given to the model. */
export const summaryBlock = (s: string) =>
  `Summary of the earlier part of this conversation (the full text no longer fits):\n${s.trim()}`;
