import { describe, expect, it } from "vitest";

import { endText, newSplit, pushText } from "./thinking";

/** Streams `text` in pieces of `size` characters, as a model server does, and returns what went where. */
function route(text: string, toolCalls = false, size = 7): { text: string; reasoning: string } {
  let state = newSplit();
  let out = "";
  let thought = "";
  for (let i = 0; i < text.length; i += size) {
    const r = pushText(state, text.slice(i, i + size));
    state = r.state;
    out += r.text;
    thought += r.reasoning;
  }
  const end = endText(state, toolCalls);
  return { text: out + end.text, reasoning: thought + end.reasoning };
}

// The reply from the bug report (2026-12-07): planning out loud before writing a file.
const SNAKE = `The user wants Snake. Let me build a nice small Snake game. I should make it as an HTML file (playable in browser) or a Python pygame game? A single-file HTML/JS game is the most portable — they can just open it in a browser. Let me write a polished Snake game with:

- Canvas rendering
- Arrow keys + WASD controls
- Score, high score (localStorage)

Let me create the file on their computer. Where? Maybe ~/Desktop/snake.html or a games folder. Actually, I can just write it to ~/Desktop/snake.html and then open it.

Let me write the file, then open it in their browser so they can play right away.

I'll write the game code carefully:`;

describe("thinking written into the reply", () => {
  it("moves planning out loud before a tool call into the reasoning", () => {
    const r = route(SNAKE, true);
    expect(r.text).toBe("");
    expect(r.reasoning).toContain("The user wants Snake.");
    expect(r.reasoning).toContain("I'll write the game code carefully:");
  });

  it("keeps the answer that follows the planning", () => {
    const r = route(`${SNAKE}\n\nHere's your Snake game: open snake.html on your Desktop to play.`);
    expect(r.text).toBe("Here's your Snake game: open snake.html on your Desktop to play.");
    expect(r.reasoning).toContain("Let me create the file");
  });

  it("finds gpt-oss's and other families' openings", () => {
    expect(route("We need to answer the question about Rome. Let me recall the dates.\n\nRome was founded in 753 BC.").text).toBe("Rome was founded in 753 BC.");
    expect(route("Okay, so the user is asking about tides. I should explain the moon's pull.\n\nTides come from the moon's gravity.").text).toBe("Tides come from the moon's gravity.");
  });

  it("leaves answers alone, including ones about a user or that start with Let me", () => {
    for (const answer of [
      "The user wants to reset a password so that they can sign in again. Acceptance: a link by email, valid for an hour.",
      "Let me know if you want a bigger board.\n\nHere's the game.",
      "I'll build it as one HTML file.",
      "Snake is a classic game.\n\nThe user steers a snake that grows as it eats.",
    ])
      expect(route(answer)).toEqual({ text: answer, reasoning: "" });
  });

  it("streams an answer from its first word, holding only what could still be self-talk", () => {
    expect(pushText(newSplit(), "Working on").text).toBe("Working on");
    expect(pushText(newSplit(), "Sorry").text).toBe("Sorry");
    expect(pushText(newSplit(), "The us").text).toBe("");
    expect(pushText(newSplit(), "Okay, here").text).toBe("");
  });

  it("keeps a continued reply's leading space", () => {
    expect(route(" the config.\n2. Fix it.")).toEqual({ text: " the config.\n2. Fix it.", reasoning: "" });
  });

  it("never leaves a reply empty: the last paragraph of a reply without tool calls is the answer", () => {
    const r = route("The user asks what 2 + 2 is. Let me add them.\n\nIt's 4.");
    expect(r.text).toBe("It's 4.");
    expect(route("The user asks for the capital. I should say Paris.").text).toBe("The user asks for the capital. I should say Paris.");
  });

  it("moves think tags from a provider that doesn't separate reasoning, also cut across pieces", () => {
    for (const size of [1, 3, 50]) {
      expect(route("<think>Short question, short answer.</think>\n\nParis.", false, size)).toEqual({ text: "Paris.", reasoning: "Short question, short answer." });
      expect(route("\n<think>\nThe user asks for a capital. I'll say Paris.\n</think>\n\nThe user asked: Paris.", false, size).text).toBe("The user asked: Paris.");
    }
  });
});
