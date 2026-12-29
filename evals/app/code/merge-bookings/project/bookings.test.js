import assert from "node:assert/strict";
import { test } from "node:test";

import { mergeBookings } from "./bookings.js";

test("overlapping bookings become one block", () => {
  assert.deepEqual(mergeBookings([{ start: 540, end: 600 }, { start: 570, end: 660 }]), [{ start: 540, end: 660 }]);
});
