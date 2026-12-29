import assert from "node:assert/strict";
import { test } from "node:test";

import { pitch } from "./sound.mjs";

const RATE = 48_000;
/** Seconds of quiet, then of a tone, on both sides. */
const played = (quiet, long, waves, loud = 0.25) =>
  Buffer.from(Float32Array.from({ length: (quiet + long) * RATE * 2 }, (_, i) => (i < quiet * RATE * 2 ? 0 : loud * Math.sin((2 * Math.PI * waves * (i >> 1)) / RATE))).buffer);

test("the trial of a package's sound hears the tone after quiet, and nothing in quiet, noise too low to hear or too short a piece", () => {
  assert.ok(Math.abs(pitch(played(1.5, 2, 440)) - 440) <= 2);
  assert.ok(Math.abs(pitch(played(0, 1, 100)) - 100) <= 2);
  assert.equal(pitch(played(3, 0, 440)), 0);
  assert.equal(pitch(played(0, 2, 440, 0.001)), 0);
  assert.equal(pitch(played(0, 0.5, 440)), 0);
  // Cut in the middle of a number, as a stream may be.
  assert.ok(Math.abs(pitch(played(1, 2, 440).subarray(0, -3)) - 440) <= 2);
});
