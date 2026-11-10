import { describe, expect, it } from "vitest";

import { autoDecision, parsePlan } from "./decide";

const today = "2026-11-10";

describe("auto search decision", () => {
  it("searches for time-sensitive questions", () => {
    for (const q of [
      "What is the current price of Bitcoin?",
      "Who won the most recent Ballon d'Or?",
      "latest news about the election",
      "What's the weather in Paris tomorrow?",
      "What happened in 2026 in Japan?",
      "Who is the CEO of OpenAI?",
    ]) {
      expect(autoDecision(q, today), q).toBe("search");
    }
  });
  it("skips small talk, tasks and attachments", () => {
    for (const q of [
      "hi",
      "Thanks!",
      "Who are you?",
      "Write a poem about the sea",
      "What is the title of my canvas, and which language is its last sentence in?",
      "Is this code correct?",
      "Translate this to French: good morning",
      'Summarize <attachment name="a.txt">text</attachment>',
    ]) {
      expect(autoDecision(q, today), q).toBe("skip");
    }
  });
  it("asks the model when unsure", () => {
    expect(autoDecision("What is the capital of Australia?", today)).toBe("ask");
    expect(autoDecision("Tell me about the Wagner Group", today)).toBe("ask");
  });
  it("reads the model's plan", () => {
    expect(parsePlan("NO_SEARCH", "q")).toBeNull();
    expect(parsePlan("", "q")).toBeNull();
    expect(parsePlan("wagner group 2026\nwagner group africa", "Tell me about Wagner")).toEqual([
      "Tell me about Wagner",
      "wagner group 2026",
      "wagner group africa",
    ]);
  });
});
