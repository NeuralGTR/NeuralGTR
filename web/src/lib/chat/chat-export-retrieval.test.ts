import { describe, expect, it } from "vitest";

import { MAX_EXCERPT_CHARS, fitDocuments } from "@/lib/chat/attachments";
import type { ChatMessage } from "@/types/chat";

/** A WhatsApp-style export: a name and timestamp on every short line, "idea" all over it. */
function chatExport(lines: number): string {
  const filler = [
    "ok sounds good",
    "lol no way",
    "i had an idea for dinner",
    "that's a good idea honestly",
    "did you see the match",
    "wait what idea",
    "send me the notes later",
  ];
  const out: string[] = [];
  for (let i = 0; i < lines; i++) {
    const day = 1 + (i % 28);
    const who = i % 2 ? "Sam" : "Alex";
    let text = filler[i % filler.length];
    if (i === 40_000) text = "ok hear me out: Cougny, an app that plans trips with friends. thats the idea";
    if (i === 40_001) text = "cougny?? love the name";
    if (i > 40_001 && i % 9_000 === 0) text = "any update on cougny";
    out.push(`[${day}/${1 + Math.floor(i / 20_000)}/24, 21:${String(i % 60).padStart(2, "0")}] ${who}: ${text}`);
  }
  return out.join("\n");
}

describe("questions about a huge chat export", () => {
  const text = chatExport(160_000);
  const history: ChatMessage[] = [
    {
      id: "u1",
      role: "user",
      content: "when was the idea of cougny floated",
      attachments: [{ id: "a1", name: "_chat.txt", size: text.length, kind: "text", text, truncated: false }],
    },
  ];

  it("sends the matching parts, not the whole budget of loosely matching chat", () => {
    expect(text.length).toBeGreaterThan(5_000_000);
    const [m] = fitDocuments(history, "when was the idea of cougny floated", 600_000);
    const sent = m.attachments![0].text;
    expect(sent.length).toBeLessThanOrEqual(MAX_EXCERPT_CHARS + 400);
    // The first mention is there, and the model is told it reads excerpts.
    expect(sent).toContain("ok hear me out: Cougny");
    expect(sent).toMatch(/^\[This file is too long to read whole/);
    // "idea" alone (dinner ideas) doesn't fill the request: only the Cougny passages and the lines around them.
    expect(sent.length).toBeLessThan(20_000);
  });

  it("says nothing matches instead of sending noise", () => {
    const [m] = fitDocuments(history, "what did we say about quantum chromodynamics", 600_000);
    expect(m.attachments![0].text).toMatch(/no part of it matches the question/);
  });
});
