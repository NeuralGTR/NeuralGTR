import { describe, expect, it } from "vitest";

import type { ChatMessage } from "@/types/chat";

import { lastText } from "./publish";

const chat = (...said: string[]) => ({ messages: said.map((content, i): ChatMessage => ({ id: `m${i}`, role: "user", content })) });

describe("lastText", () => {
  it("is the last thing said, on one line", () => {
    expect(lastText(chat("First", "  Low\n\ntide  at nine ", " "))).toBe("Low tide at nine");
    expect(lastText(chat())).toBe("");
  });

  // The native app refuses half an emoji, and with it the whole list of chats.
  it("never ends in half an emoji", () => {
    const text = lastText(chat(`${"a".repeat(199)}🌊`));
    expect(text).toBe("a".repeat(199));
    expect(lastText(chat(`${"a".repeat(198)}🌊`))).toMatch(/🌊$/);
  });
});
