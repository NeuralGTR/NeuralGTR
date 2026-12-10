import { describe, expect, it } from "vitest";

import { newDashes, plainDashes, pushDashes } from "./dashes";

/** Streams `text` in pieces of `size` characters, as a model server does. */
function stream(text: string, size: number): string {
  let state = newDashes();
  let out = "";
  for (let i = 0; i < text.length; i += size) {
    const r = pushDashes(state, text.slice(i, i + size));
    state = r.state;
    out += r.text;
  }
  return out + state.held;
}

describe("em dashes in a reply", () => {
  // [what, written, shown]
  const cases: [string, string, string][] = [
    ["an aside", "The sea — restless, endless — hums.", "The sea, restless, endless, hums."],
    ["without spaces", "It works—mostly.", "It works, mostly."],
    ["a bold label in a list", "- **Speed** — it loads fast — really\n- **Cost** — free", "- **Speed**: it loads fast, really\n- **Cost**: free"],
    ["a numbered label", "1. Paris — the capital", "1. Paris: the capital"],
    ["a heading", "## Rust — a short tour", "## Rust: a short tour"],
    ["a range", "From 1990—1995.", "From 1990-1995."],
    ["after a full stop", "Really? — Yes.", "Really? Yes."],
    ["accented words", "Le café — très bon", "Le café, très bon"],
    ["a question's JSON", '```choices\n{"question": "Fast — or cheap?"}\n```\nPick — one', '```choices\n{"question": "Fast, or cheap?"}\n```\nPick, one'],
    ["text after a code block", "```js\n// a — b\n```\nDone — run it.", "```js\n// a — b\n```\nDone, run it."],
  ];
  for (const [what, written, shown] of cases)
    it(`rewrites ${what}, however the stream is cut`, () => {
      for (const size of [1, 3, 7, 1000]) expect(stream(written, size), `pieces of ${size}`).toBe(shown);
      expect(plainDashes(written)).toBe(shown);
    });

  it("leaves everything else exactly as it was written", () => {
    for (const text of [
      "~~~text\na — b\n~~~",
      "````md\n```\na — b\n```\n````",
      "Run `git log — x` now",
      "| Plan | — | yes |",
      "The em dash (—) is long.",
      "> Be yourself.\n— Oscar Wilde",
      "But I—\n",
      "Москва — столица России.",
      "Trailing spaces  \nkeep their line break  ",
      "a - b, 2020–2024, state-of-the-art",
    ])
      for (const size of [1, 4, 1000]) expect(stream(text, size)).toBe(text);
  });
});
