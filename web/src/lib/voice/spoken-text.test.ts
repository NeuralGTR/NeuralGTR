import { expect, it } from "vitest";

import { withSpoken } from "./spoken-text";

it.each([
  ["", "hello there", "hello there"],
  ["", " hello ", "hello"],
  ["Fix the bug", "in the parser", "Fix the bug in the parser"],
  ["Fix the bug  \n", " in the parser", "Fix the bug in the parser"],
  ["  \n", "hello", "hello"],
  // Nothing recognized leaves the box as it was, trailing space and all.
  ["Fix the bug ", "  ", "Fix the bug "],
])("%j + %j", (text, spoken, out) => {
  expect(withSpoken(text, spoken)).toBe(out);
});
