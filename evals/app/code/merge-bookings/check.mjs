// Hidden cases for mergeBookings: touching, unordered, contained, empty, single, and the input left as it was.
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";

const { mergeBookings } = await import(pathToFileURL(path.resolve("bookings.js")).href);
const b = (start, end) => ({ start, end });
const cases = [
  [[b(540, 600), b(600, 660)], [b(540, 660)]],
  [[b(700, 760), b(540, 600), b(590, 620)], [b(540, 620), b(700, 760)]],
  [[b(540, 720), b(600, 630)], [b(540, 720)]],
  [[], []],
  [[b(60, 90)], [b(60, 90)]],
  [[b(900, 960), b(480, 540), b(540, 545), b(960, 1000)], [b(480, 545), b(900, 1000)]],
];
for (const [input, want] of cases) {
  const copy = structuredClone(input);
  assert.deepEqual(mergeBookings(input), want, `mergeBookings(${JSON.stringify(copy)})`);
  assert.deepEqual(input, copy, "the bookings given were changed");
}
