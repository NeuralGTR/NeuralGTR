import assert from "node:assert/strict";
import { test } from "node:test";

import { formatDuration } from "./duration.js";

test("under an hour", () => {
  assert.equal(formatDuration(59_000), "0:59");
  assert.equal(formatDuration(61_000), "1:01");
});

test("an hour and more", () => {
  assert.equal(formatDuration(3_725_000), "1:02:05");
  assert.equal(formatDuration(7_200_000), "2:00:00");
});
