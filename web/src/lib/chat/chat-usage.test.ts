import { describe, expect, it } from "vitest";

import type { ChatMessage } from "@/types/chat";

import { addReplyStats, chatUsage, formatCost, replyCost } from "./chat-usage";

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
