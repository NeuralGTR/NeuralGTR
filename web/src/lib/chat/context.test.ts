import { describe, expect, it } from "vitest";

import type { ChatMessage } from "@/types/chat";

import { fitHistory, localityBlock, timeNote, localityFacts, plainSummary, splitHistory, summaryChars, summaryAhead, summaryPrompt, unsummarized, utcOffset } from "./context";
import { placeName, roundCoords } from "./geo";

const now = new Date("2026-11-24T11:05:00Z");

describe("localityBlock", () => {
  it("gives the local date, weekday, time, zone and offset", () => {
    const text = localityBlock({ now, timeZone: "Europe/Istanbul", locale: "tr-TR", location: "" });
    expect(text).toContain("Tuesday, November 24, 2026 (2026-11-24), time zone");
    // The time of day changes every minute, so it isn't in the system prompt (the provider's cache would miss).
    expect(text).not.toContain("14:05");
    expect(timeNote({ now, timeZone: "Europe/Istanbul", locale: "tr-TR", location: "" })).toBe("\n\n(Added by the app: the user's local time is 14:05.)");
    expect(text).toContain("Europe/Istanbul (UTC+03:00)");
    expect(text).toContain("tr-TR");
    expect(text).toContain("near Istanbul (approximate)");
    // Models asked for the user's IP guessed one; the prompt says it can't be seen.
    expect(text).toContain("can't see the user's device or connection (their IP address");
  });

  it("uses the location the user set, and the local date across midnight", () => {
    const text = localityBlock({ now, timeZone: "Pacific/Kiritimati", locale: "en", location: " Kiritimati, Kiribati " });
    expect(text).toContain("Wednesday, November 25, 2026 (2026-11-25)");
    expect(timeNote({ now, timeZone: "Pacific/Kiritimati", locale: "en", location: "" })).toContain("01:05");
    expect(text).toContain("The user's location: Kiritimati, Kiribati.");
    expect(utcOffset(now, "UTC")).toBe("+00:00");
    expect(utcOffset(now, "America/St_Johns")).toBe("-03:30");
  });

  it("hands the date and place lines to the search layer", () => {
    const system = `Be brief.\n\n${localityBlock({ now, timeZone: "UTC", locale: "en", location: "Paris" })}`;
    const facts = localityFacts(system).split("\n");
    expect(facts).toHaveLength(2);
    expect(facts[1]).toBe("The user's location: Paris.");
  });
});

const msg = (id: string, role: "user" | "assistant", words: number, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id,
  role,
  content: "word ".repeat(words),
  ...extra,
});

describe("fitHistory", () => {
  const chat = [msg("1", "user", 400), msg("2", "assistant", 400), msg("3", "user", 400), msg("4", "assistant", 400), msg("5", "user", 40)];

  it("keeps everything that fits", () => {
    expect(fitHistory(chat, 100_000).older).toEqual([]);
  });

  it("drops the oldest turns and starts the rest at a user message", () => {
    const { older, recent } = fitHistory(chat, 700);
    expect(recent.map((m) => m.id)).toEqual(["5"]);
    expect(older.map((m) => m.id)).toEqual(["1", "2", "3", "4"]);
    const wider = fitHistory(chat, 1100);
    expect(wider.recent[0].role).toBe("user");
    expect(wider.recent.map((m) => m.id)).toEqual(["3", "4", "5"]);
  });

  it("always keeps the latest message, even when it alone is too long", () => {
    expect(fitHistory(chat, 0).recent.map((m) => m.id)).toEqual(["5"]);
  });

  it("never starts at a tool result", () => {
    const withTool = [msg("1", "user", 300), msg("2", "assistant", 10), msg("3", "user", 100, { codeRun: { code: "1", output: "1", ok: true } }), msg("4", "assistant", 10), msg("5", "user", 10)];
    expect(fitHistory(withTool, 200).recent[0].id).toBe("5");
  });
});

describe("summary written ahead", () => {
  const chat = [msg("1", "user", 400), msg("2", "assistant", 400), msg("3", "user", 400), msg("4", "assistant", 400), msg("5", "user", 40)];

  it("starts after a reply once the chat passes the ahead share, and not before", () => {
    expect(summaryAhead(chat, 100_000, undefined)).toBeNull();
    // About 2070 tokens: all of it fits 2100, but not 75% of it.
    expect(fitHistory(chat, 2100).older).toEqual([]);
    const work = summaryAhead(chat, 2100, undefined);
    expect(work?.turns.map((m) => m.id)).toEqual(["1", "2"]);
    expect(work?.upTo).toBe("2");
    expect(work?.previous).toBe("");
  });

  it("adds only the new turns to a summary, and skips one that is current or further along", () => {
    expect(summaryAhead(chat, 700, { text: "s", upTo: "2" })).toEqual({ previous: "s", turns: chat.slice(2, 4), upTo: "4" });
    expect(summaryAhead(chat, 700, { text: "s", upTo: "4" })).toBeNull();
    expect(summaryAhead(chat, 2100, { text: "s", upTo: "4" })).toBeNull();
    expect(summaryAhead(chat, 2100, { text: "s", upTo: "gone" })?.previous).toBe("");
  });

  it("sends the turns a summary written ahead covers as that summary, so the message doesn't wait", () => {
    // 1100 tokens keeps 3, 4, 5 as they are; a summary up to 4 (written ahead) covers more than needed.
    expect(splitHistory(chat, 1100, { text: "s", upTo: "2" }).recent.map((m) => m.id)).toEqual(["3", "4", "5"]);
    const ahead = splitHistory(chat, 1100, { text: "s", upTo: "4" });
    expect(ahead.older.map((m) => m.id)).toEqual(["1", "2", "3", "4"]);
    expect(ahead.recent.map((m) => m.id)).toEqual(["5"]);
    expect(unsummarized(ahead.older, { text: "s", upTo: "4" })).toEqual([]);
  });

  it("sends a chat that fits whole, and never starts the kept part at a reply", () => {
    expect(splitHistory(chat, 100_000, { text: "s", upTo: "4" }).older).toEqual([]);
    expect(splitHistory(chat, 1100, { text: "s", upTo: "3" }).recent.map((m) => m.id)).toEqual(["3", "4", "5"]);
  });
});

describe("unsummarized", () => {
  const older = [msg("1", "user", 1), msg("2", "assistant", 1), msg("3", "user", 1)];
  it("returns the turns after the summary, all without one, null when it no longer matches", () => {
    expect(unsummarized(older, undefined)).toHaveLength(3);
    expect(unsummarized(older, { text: "s", upTo: "2" })?.map((m) => m.id)).toEqual(["3"]);
    expect(unsummarized(older, { text: "s", upTo: "3" })).toEqual([]);
    expect(unsummarized(older, { text: "s", upTo: "gone" })).toBeNull();
  });

  it("builds a prompt with the previous summary and names in group chats", () => {
    const p = summaryPrompt("Ada likes tea.", [msg("1", "user", 2, { author: { id: "a", name: "Ada" } })], true);
    expect(p).toContain("Checkpoint so far:\nAda likes tea.");
    expect(p).toContain("## Objective");
    expect(p).toContain("Ada: word word");
  });
});

describe("geo", () => {
  it("rounds positions to about a kilometre and rejects junk", () => {
    expect(roundCoords("41.01234", "28.97891")).toEqual({ lat: 41.01, lon: 28.98 });
    expect(roundCoords("x", 1)).toBeNull();
    expect(roundCoords(91, 0)).toBeNull();
  });

  it("names the place without the street", () => {
    expect(placeName({ city: "Istanbul", state: "Istanbul", country: "Türkiye" })).toBe("Istanbul, Türkiye");
    expect(placeName({ town: "Hallstatt", state: "Upper Austria", country: "Austria" })).toBe("Hallstatt, Upper Austria, Austria");
    expect(placeName(undefined)).toBe("");
  });
});

describe("a summary when the model wrote none", () => {
  const msg = (role: "user" | "assistant", content: string) => ({ id: content, role, content, createdAt: 0 }) as ChatMessage;
  it("keeps what was asked and answered, on top of the last summary", () => {
    const one = plainSummary("", [msg("user", "Plan a trip to Rome"), msg("assistant", "Three days, starting at the Forum.")]);
    const two = plainSummary(one, [msg("user", "Make it four days")]);
    for (const part of ["Plan a trip to Rome", "starting at the Forum", "Make it four days"]) expect(two).toContain(part);
  });
  it("asks for no more than fits a small window", () => {
    expect(summaryChars(4096)).toBeLessThan(4096 * 3);
    expect(summaryChars(4096)).toBeLessThan(summaryChars(65536));
  });
});
