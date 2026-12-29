import { describe, expect, it } from "vitest";

import { cleanTitle, titlePrompt } from "./chat-title";

describe("chat titles", () => {
  it("cleans quotes, prefixes and trailing punctuation", () => {
    expect(cleanTitle('"Bitcoin Price Today."')).toBe("Bitcoin Price Today");
    expect(cleanTitle("Title: **Transformer basics**\nextra line")).toBe("Transformer basics");
    expect(cleanTitle("<think>hmm</think>\n\nParis travel tips!")).toBe("Paris travel tips");
    expect(cleanTitle("比特币价格。")).toBe("比特币价格");
  });
  it("rejects small talk and replies posing as titles", () => {
    expect(cleanTitle("Hello! How can I help you today", "Hello! How can I help you today?")).toBeNull();
    expect(cleanTitle("Greetings and introductions")).toBeNull();
    expect(cleanTitle("Greeting conversation")).toBeNull();
    expect(cleanTitle("The B35 train has a top speed of 120 km/h.")).toBeNull();
    expect(cleanTitle("Here is the code:\n\n```python")).toBeNull();
    expect(cleanTitle("```python\ndef f(): pass")).toBeNull();
    expect(cleanTitle("Label: Python string reverse")).toBe("Python string reverse");
    expect(cleanTitle("Sourdough Bread Recipe", "Start with a starter...")).toBe("Sourdough Bread Recipe");
  });
  it("rejects empty or rambling output", () => {
    expect(cleanTitle("")).toBeNull();
    expect(cleanTitle("   \n ")).toBeNull();
    expect(cleanTitle("This conversation is about many different things that the user asked the assistant")).toBeNull();
  });
  it("clips long messages in the prompt", () => {
    const p = titlePrompt("x".repeat(5000), "reply");
    expect(p.length).toBeLessThan(2000);
    expect(p).toContain("Assistant: reply");
    expect(p).toContain("Do NOT reply to the user");
  });
});
