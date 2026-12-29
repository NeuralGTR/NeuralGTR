import { estimateTokens, messageText } from "@/lib/chat/attachment-content";
import { checkpointBlock, checkpointPrompt, formatCheckpoint, parseCheckpoint } from "@/lib/chat/checkpoint";
import type { ChatMessage, ChatSummary } from "@/types/chat";

/**
 * What GTR knows beyond the chat itself (docs/product/web.md#context): the user's date, time, time
 * zone and locale from the browser, the location they set, and, for chats longer than the
 * model's context, a running summary (a structured checkpoint) of the turns that no longer fit. Pure, so it is tested.
 */

/** The facts lines start with these, so the search layer can pass them to the query writer. */
export const NOW_PREFIX = "Today's date for the user:";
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
 * "tomorrow" and "this Friday" work), time zone, locale and location. The time of day is not here but on the
 * newest message (`timeNote`): a system prompt that changes every minute would make every turn miss the
 * provider's prompt cache (docs/product/providers.md#prompt-caching), and this one changes once a day.
 */
export function localityBlock(l: Locality): string {
  const date = new Intl.DateTimeFormat("en-US", { timeZone: l.timeZone, weekday: "long", year: "numeric", month: "long", day: "numeric" }).format(l.now);
  const iso = new Intl.DateTimeFormat("en-CA", { timeZone: l.timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(l.now);
  const region = l.timeZone.includes("/") ? l.timeZone.split("/").slice(1).join(", ").replace(/_/g, " ") : "";
  const place = l.location.trim()
    ? `${PLACE_PREFIX} ${l.location.trim().slice(0, 120)}.`
    : region
      ? `${PLACE_PREFIX} not set; their time zone suggests somewhere near ${region} (approximate).`
      : "";
  return [
    `${NOW_PREFIX} ${date} (${iso}), time zone ${l.timeZone} (UTC${utcOffset(l.now, l.timeZone)}). Their language setting is ${l.locale}.`,
    place,
    "Use these and the local time noted on the newest message for anything about today, dates, times or places near the user. Your training data ends earlier, so for recent events say what you know may be out of date, or search.",
    // Without this, models asked "what's my IP" made one up or claimed a tool that finds it (probed 2026-11-27).
    // A lookup through web tools wouldn't help: they fetch from our server, so they'd see its address, not the user's.
    "Beyond these you can't see the user's device or connection (their IP address, network, browser or hardware): when asked, say so plainly and tell them how to find it themselves, never guess.",
  ]
    .filter(Boolean)
    .join("\n");
}

/** The local time, added to the newest user message only (so the earlier turns stay as they were sent, and cached). */
export function timeNote(l: Locality): string {
  const time = new Intl.DateTimeFormat("en-US", { timeZone: l.timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(l.now);
  return `\n\n(Added by the app: the user's local time is ${time}.)`;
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

/**
 * `fitHistory`, using a summary written ahead of time (`summaryAhead`) when there is one: turns the summary already
 * covers go as the summary rather than as they are, so the message doesn't wait for a new one. Only when some
 * turns don't fit anyway; a chat that fits goes whole.
 */
export function splitHistory(messages: ChatMessage[], budget: number, summary: ChatSummary | undefined): { older: ChatMessage[]; recent: ChatMessage[] } {
  const fit = fitHistory(messages, budget);
  if (!fit.older.length || !summary) return fit;
  const at = fit.recent.findIndex((m) => m.id === summary.upTo);
  const next = fit.recent[at + 1];
  // The kept part still starts at a real user turn, and the latest message always goes as it is.
  if (at < 0 || !next || next.role !== "user" || next.codeRun) return fit;
  return { older: [...fit.older, ...fit.recent.slice(0, at + 1)], recent: fit.recent.slice(at + 1) };
}

/** Share of the history budget past which the summary is written ahead, after a reply. */
export const AHEAD_SHARE = 0.75;

/**
 * After a reply: the turns to fold into the summary now, in the background, so the next message never waits on it
 * (docs/product/web.md#context). Null when the chat is still under `AHEAD_SHARE` of `budget` or the summary is current.
 */
export function summaryAhead(
  messages: ChatMessage[],
  budget: number,
  summary: ChatSummary | undefined,
): { previous: string; turns: ChatMessage[]; upTo: string } | null {
  const { older } = fitHistory(messages, Math.floor(budget * AHEAD_SHARE));
  if (!older.length) return null;
  // Already summarized further than this (a bigger model's budget earlier): nothing to add.
  if (summary && messages.findIndex((m) => m.id === summary.upTo) >= older.length) return null;
  const fresh = unsummarized(older, summary);
  if (fresh !== null && !fresh.length) return null;
  return { previous: fresh === null ? "" : (summary?.text ?? ""), turns: fresh ?? older, upTo: older[older.length - 1].id };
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

/**
 * The prompt that folds new older turns into the running summary: a structured checkpoint (objective,
 * requirements, decisions, files and sources, done, open; lib/chat/checkpoint.ts), shared with Code's compaction.
 */
export function summaryPrompt(previous: string, turns: ChatMessage[], speakers = false, maxChars = SUMMARY_CHARS): string {
  const lines = turns
    .filter((m) => m.content || m.codeRun)
    .map((m) => {
      const who = m.role === "user" ? (m.codeRun ? "Tool" : speakers && m.author ? m.author.name : "User") : "Assistant";
      return `${who}: ${messageText(m).slice(0, 4000)}`;
    });
  // The newest turns that fit: the prompt has to fit the model's own window too.
  let used = 0;
  let from = lines.length;
  while (from > 0 && (from === lines.length || used + lines[from - 1].length <= maxChars - previous.length)) used += lines[--from].length + 2;
  return checkpointPrompt(previous, lines.slice(from).join("\n\n"), "chat");
}

/** The most of the older turns one summary reads (the summary route takes 60,000 characters in all). */
const SUMMARY_CHARS = 55_000;
/** The same for a model whose window is `context` tokens: about half of it. */
export const summaryChars = (context: number) => Math.min(SUMMARY_CHARS, Math.floor(context * 3 * 0.5));

const brief = (text: string, n: number) => {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

/**
 * The summary the app writes itself when the model couldn't (it failed, or answered with nothing): what was asked and
 * the start of each answer, after what the last summary held. Without it the older turns would be gone without a word.
 */
export function plainSummary(previous: string, turns: ChatMessage[]): string {
  const before = (previous && parseCheckpoint(previous)) || {};
  const asked = turns.filter((m) => m.role === "user" && !m.codeRun && m.content.trim()).map((m) => `Asked: ${brief(m.content, 300)}`);
  const answered = turns.filter((m) => m.role === "assistant" && m.content.trim()).map((m) => `Answered: ${brief(m.content, 200)}`);
  const notes = previous && !Object.keys(before).length ? `${previous.slice(0, 4000)}\n\n` : "";
  return notes + formatCheckpoint({ ...before, requirements: [...(before.requirements ?? []), ...asked].slice(-16), done: [...(before.done ?? []), ...answered].slice(-12) });
}

/** How the summary is given to the model. */
export const summaryBlock = (s: string) => checkpointBlock(s, "chat");
