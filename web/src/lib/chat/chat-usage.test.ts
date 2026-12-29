import { describe, expect, it } from "vitest";

import type { ChatMessage, Conversation } from "@/types/chat";

import { addReplyStats, chatUsage, formatCost, parseLimit, replyCost, spendLimitMessage, spendState, spent } from "./chat-usage";

const price = { input: 3, output: 15 }; // dollars per million tokens
const usage = (prompt_tokens: number, completion_tokens: number) => ({ prompt_tokens, completion_tokens });

describe("addReplyStats", () => {
  it("prices a reply on an own key from the reported usage", () => {
    const s = addReplyStats(undefined, usage(10_000, 2_000), { chunks: 500, ms: 4000, model: "ext:c1:gpt-x", pricing: price });
    expect(s).toEqual({ tokens: 2000, ms: 4000, model: "ext:c1:gpt-x", prompt: 10_000, input: 10_000, cost: 0.06 });
  });

  it("adds a continued reply's part to the part before it: tokens, input and cost", () => {
    const first = addReplyStats(undefined, usage(1000, 100), { chunks: 0, ms: 10, model: "m", pricing: price });
    const both = addReplyStats(first, usage(1200, 50), { chunks: 0, ms: 5, model: "m", pricing: price });
    expect(both).toMatchObject({ tokens: 150, ms: 15, input: 2200, prompt: 1200 });
    expect(both?.cost).toBeCloseTo(replyCost(2200, 150, price));
  });

  it("prices prompt-cache reads at the cache-read price, and at the input price when the catalog has none", () => {
    const cached = { prompt_tokens: 10_000, completion_tokens: 0, prompt_tokens_details: { cached_tokens: 8_000 } };
    const s = addReplyStats(undefined, { ...cached, completion_tokens: 1 }, { chunks: 0, ms: 1, model: "m", pricing: { input: 3, output: 15, cache_read: 0.3 } });
    expect(s?.cost).toBeCloseTo((2_000 * 3 + 8_000 * 0.3 + 15) / 1_000_000);
    expect(replyCost(10_000, 0, { input: 3, output: 15 }, 8_000)).toBeCloseTo(replyCost(10_000, 0, { input: 3, output: 15 }));
  });

  it("hosted models get tokens and no cost", () => {
    const s = addReplyStats(undefined, usage(800, 40), { chunks: 40, ms: 1, model: "gtr-1-9b-ft-chat" });
    expect(s?.cost).toBeUndefined();
    expect(s?.input).toBe(800);
  });

  it("without reported usage: counts streamed chunks, marks it estimated, and never guesses a price", () => {
    const s = addReplyStats(undefined, null, { chunks: 37, ms: 1, model: "ext:c1:m", pricing: price });
    expect(s).toMatchObject({ tokens: 37, estimated: true });
    expect(s?.cost).toBeUndefined();
    expect(s?.input).toBeUndefined();
    // Once one part is estimated, the whole reply is.
    expect(addReplyStats(s, usage(10, 5), { chunks: 0, ms: 1, model: "ext:c1:m", pricing: price })?.estimated).toBe(true);
  });

  it("a stopped request that wrote nothing keeps the stats from before", () => {
    const first = addReplyStats(undefined, usage(10, 5), { chunks: 0, ms: 1, model: "m" });
    expect(addReplyStats(first, null, { chunks: 0, ms: 0, model: "m" })).toBe(first);
  });
});

const reply = (id: string, stats: ChatMessage["stats"]): ChatMessage => ({ id, role: "assistant", content: "x", stats });

describe("chatUsage", () => {
  it("adds up the replies, keeping priced and unpriced apart", () => {
    const u = chatUsage([
      { id: "q", role: "user", content: "hi" },
      reply("a", { tokens: 100, ms: 1, input: 1000, cost: 0.01 }),
      reply("b", { tokens: 50, ms: 1, input: 500 }),
      reply("c", { tokens: 20, ms: 1, estimated: true }),
      reply("d", undefined),
    ]);
    expect(u).toEqual({ replies: 3, input: 1500, output: 170, estimated: true, cost: 0.01, unpriced: 2 });
  });

  it("costs every version of a regenerated reply, while counting tokens of the version shown", () => {
    const shown = reply("b2", { tokens: 10, ms: 1, input: 100, cost: 0.02 });
    const old = reply("b1", { tokens: 30, ms: 1, input: 100, cost: 0.05 });
    const u = chatUsage([{ ...shown, branches: { tails: [[old], [shown]], index: 1 } }]);
    expect(u.output).toBe(10);
    expect(u.cost).toBeCloseTo(0.07);
  });

  it("has no cost at all when nothing was priced (hosted models only)", () => {
    expect(chatUsage([reply("a", { tokens: 5, ms: 1, input: 9 })]).cost).toBeNull();
  });
});

describe("formatCost", () => {
  it("shows cheap replies with enough digits", () => {
    expect(formatCost(0.00002)).toBe("<$0.0001");
    expect(formatCost(0.0031)).toBe("$0.0031");
    expect(formatCost(0.42)).toBe("$0.420");
    expect(formatCost(12.5)).toBe("$12.50");
  });
});

describe("spending limits", () => {
  const now = new Date(2026, 10, 26, 15, 0).getTime();
  const yesterday = new Date(2026, 10, 25, 23, 0).getTime();
  const reply = (cost: number | undefined, createdAt: number): ChatMessage => ({
    id: `r${cost}-${createdAt}`,
    role: "assistant",
    content: "x",
    createdAt,
    stats: { tokens: 10, ms: 1, ...(cost === undefined ? {} : { cost }) },
  });
  const conv = (id: string, messages: ChatMessage[]): Conversation => ({ id, title: id, messages, createdAt: 0, updatedAt: 0 }) as Conversation;

  it("counts every version of a regenerated reply, since each one was paid for", () => {
    const shown = reply(0.2, now);
    const old = reply(0.3, now);
    const head: ChatMessage = { ...shown, branches: { tails: [[old], [shown]], index: 1 } };
    expect(spent([head])).toBeCloseTo(0.5);
  });

  it("today's spend starts at local midnight, across every chat; hosted replies cost nothing", () => {
    const list = [conv("a", [reply(1, yesterday), reply(0.25, now)]), conv("b", [reply(0.5, now), reply(undefined, now)])];
    const s = spendState(list, "a", { day: 1 }, now);
    expect(s.chat).toBeCloseTo(1.25);
    expect(s.day).toBeCloseTo(0.75);
    expect(s.reached).toBeNull();
  });

  it("stops at the chat limit first, then the daily one, and says what to do", () => {
    const list = [conv("a", [reply(2, now)]), conv("b", [reply(3, now)])];
    expect(spendState(list, "a", { chat: 2, day: 10 }, now).reached).toEqual({ kind: "chat", limit: 2 });
    const day = spendState(list, "a", { chat: 5, day: 4 }, now);
    expect(day.reached).toEqual({ kind: "day", limit: 4 });
    expect(spendLimitMessage(day.reached!, day.day)).toMatch(/today's spending limit of \$4\.00.*\$5\.00 spent.*midnight/);
    expect(spendState(list, "a", undefined, now).reached).toBeNull();
    expect(spendState(list, "a", { chat: 0 }, now).reached).toBeNull();
  });

  it("reads a typed limit: dollars, an optional $, nothing or zero is no limit", () => {
    expect(parseLimit("$5")).toBe(5);
    expect(parseLimit(" 2.505 ")).toBe(2.51);
    expect(parseLimit("")).toBeUndefined();
    expect(parseLimit("0")).toBeUndefined();
    expect(parseLimit("-3")).toBeUndefined();
    expect(parseLimit("ten")).toBeUndefined();
  });
});
