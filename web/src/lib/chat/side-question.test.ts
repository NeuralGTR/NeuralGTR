import { describe, expect, it } from "vitest";

import type { ChatMessage } from "@/types/chat";

import { autoDecision } from "@/lib/search/decide";

import { BARE_QUOTE_ASK, isLongMessage, MAX_QUOTE_CHARS, ownWords, quoteBlock, quoteParts, SIDE_QUESTION_PROMPT, sideQuestionMessages, withQuestion } from "./side-question";
import { closedSide, sideBusy, sideComposing, sideTransition, type SideEvent, type SideQuestion } from "./side-question-machine";

describe("quoteBlock", () => {
  it("quotes every line of a selection and leaves room to write under it", () => {
    expect(quoteBlock("  First line\r\nSecond line\n\n\n\nAfter a gap ")).toBe("> First line\n> Second line\n>\n> After a gap\n\n");
  });

  it("cuts a very long selection and says so", () => {
    const q = quoteBlock("a".repeat(MAX_QUOTE_CHARS + 50));
    expect(q.endsWith("…\n\n")).toBe(true);
    expect(q.length).toBeLessThan(MAX_QUOTE_CHARS + 10);
  });

  it("an empty selection quotes nothing", () => {
    expect(quoteBlock(" \n ")).toBe("");
  });
});

describe("quoteParts and ownWords", () => {
  const reply = "I'm doing well, thank you! It's lovely to see you're starting your day.\nHow can I assist you today?";
  it("splits a quoted reply from the user's own words, in order", () => {
    const message = `Before\n\n${quoteBlock(reply)}what did you mean?`;
    expect(quoteParts(message)).toEqual([
      { quote: false, text: "Before" },
      { quote: true, text: reply },
      { quote: false, text: "what did you mean?" },
    ]);
    expect(ownWords(message)).toBe("Before\n\nwhat did you mean?");
  });
  it("leaves a message without quotes as it is, and a bare quote with no own words", () => {
    expect(quoteParts("a > b")).toEqual([{ quote: false, text: "a > b" }]);
    expect(ownWords(quoteBlock(reply))).toBe("");
  });
  // The bug: a quoted greeting with "today" in it made Auto search the web before answering.
  it("keeps quoted words out of the search decision", () => {
    expect(autoDecision(quoteBlock(reply), "2026-11-27")).toBe("search");
    expect(autoDecision(ownWords(quoteBlock(reply)), "2026-11-27")).toBe("skip");
    expect(autoDecision(ownWords(`${quoteBlock(reply)}what's the latest news?`), "2026-11-27")).toBe("search");
  });
});

describe("withQuestion", () => {
  // The bug: a message that was only a quote had no question, and the model answered something beside the point.
  it("asks to explain a message that is only a quote", () => {
    const bare = quoteBlock("Your IP address is assigned by your connection.");
    expect(withQuestion(bare)).toBe(`> Your IP address is assigned by your connection.\n\n${BARE_QUOTE_ASK}`);
    expect(ownWords(withQuestion(bare))).toBe(BARE_QUOTE_ASK);
  });
  it("sends anything with words of its own as typed", () => {
    for (const text of [`${quoteBlock("a reply")}why?`, "plain question", "", "a > b"]) expect(withQuestion(text)).toBe(text);
  });
});

describe("isLongMessage", () => {
  it("folds a long paste by length or by lines, not a normal message", () => {
    expect(isLongMessage("What's the capital of Australia?")).toBe(false);
    expect(isLongMessage("x".repeat(1300))).toBe(true);
    expect(isLongMessage(Array.from({ length: 20 }, (_, i) => `line ${i}`).join("\n"))).toBe(true);
  });
});

const msg = (role: ChatMessage["role"], content: string): ChatMessage => ({ id: content, role, content });

describe("sideQuestionMessages", () => {
  it("sends the chat as context and the question with its quote last, without changing the chat", () => {
    const history = [msg("user", "Plan a trip to Lisbon"), msg("assistant", "Day 1: Alfama. Day 2: Belém.")];
    const out = sideQuestionMessages("About you: test.", history, "Day 2: Belém.", "What's Belém known for?");
    expect(out[0]).toEqual({ role: "system", content: `About you: test.\n\n${SIDE_QUESTION_PROMPT}` });
    expect(out.slice(1, 3)).toEqual([
      { role: "user", content: "Plan a trip to Lisbon" },
      { role: "assistant", content: "Day 1: Alfama. Day 2: Belém." },
    ]);
    expect(out[3]).toEqual({ role: "user", content: "> Day 2: Belém.\n\nWhat's Belém known for?" });
    expect(history).toHaveLength(2);
  });

  it("joins the question to a last user message, since strict templates refuse two user turns", () => {
    const out = sideQuestionMessages("S", [msg("assistant", "Hi"), msg("user", "Tell me more")], "", "Wait, what is X?");
    expect(out.map((m) => m.role)).toEqual(["system", "assistant", "user"]);
    expect(out[2].content).toBe("Tell me more\n\nSide question: Wait, what is X?");
  });

  it("keeps the newest messages when the chat is long", () => {
    const history = Array.from({ length: 20 }, (_, i) => msg(i % 2 ? "assistant" : "user", `${i} ${"w".repeat(5000)}`));
    const out = sideQuestionMessages("S", history, "", "Q");
    const kept = out.slice(1, -1).map((m) => Number(String(m.content).split(" ")[0]));
    expect(kept.at(-1)).toBe(19);
    expect(kept.length).toBeLessThan(20);
    expect(kept).toEqual([...kept].sort((a, b) => a - b));
  });
});

describe("side question machine", () => {
  const run = (events: SideEvent[], from: SideQuestion = closedSide) => events.reduce(sideTransition, from);

  it("opens with a quote, asks, streams and ends answered", () => {
    const s = run([
      { type: "open", quote: "Day 2" },
      { type: "ask", attempt: 1, question: " Why? " },
      { type: "delta", attempt: 1, text: "Because " },
      { type: "delta", attempt: 1, text: "of history." },
      { type: "done", attempt: 1 },
    ]);
    expect(s).toEqual({ status: "answered", quote: "Day 2", question: "Why?", answer: "Because of history.", stopped: false });
    expect(sideComposing(run([{ type: "again" }], s))).toBe(true);
  });

  it("a second click on Ask while asking does nothing (claimed before the request)", () => {
    const asking = run([{ type: "open", quote: "" }, { type: "ask", attempt: 1, question: "Q" }]);
    expect(sideBusy(asking)).toBe(true);
    expect(sideTransition(asking, { type: "ask", attempt: 2, question: "Q" })).toBe(asking);
  });

  it("drops a late answer from an earlier question, or after the panel closed or reopened", () => {
    const first = run([{ type: "open", quote: "" }, { type: "ask", attempt: 1, question: "Q1" }]);
    const reopened = sideTransition(first, { type: "open", quote: "other part" });
    expect(sideTransition(reopened, { type: "delta", attempt: 1, text: "late" })).toBe(reopened);
    const closed = sideTransition(first, { type: "close" });
    expect(sideTransition(closed, { type: "done", attempt: 1 })).toBe(closed);
    const second = run([{ type: "stop" }, { type: "ask", attempt: 2, question: "Q2" }], first);
    expect(sideTransition(second, { type: "fail", attempt: 1, error: "x" })).toBe(second);
  });

  it("every exit ends in a state: failure, an empty answer, and stop with or without text", () => {
    const asking = run([{ type: "open", quote: "" }, { type: "ask", attempt: 1, question: "Q" }]);
    expect(sideTransition(asking, { type: "fail", attempt: 1, error: "offline" })).toMatchObject({ status: "failed", error: "offline" });
    expect(sideTransition(asking, { type: "done", attempt: 1 }).status).toBe("failed");
    expect(sideTransition(asking, { type: "stop" })).toEqual({ status: "open", quote: "" });
    const part = sideTransition(asking, { type: "delta", attempt: 1, text: "Half" });
    expect(sideTransition(part, { type: "stop" })).toMatchObject({ status: "answered", answer: "Half", stopped: true });
  });

  it("an empty question isn't asked", () => {
    const open = run([{ type: "open", quote: "" }]);
    expect(sideTransition(open, { type: "ask", attempt: 1, question: "  " })).toBe(open);
  });
});
