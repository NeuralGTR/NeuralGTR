/** What the status bar and its menu say for each state of the local models (src/status.ts). */
import { describe, expect, it } from "vitest";

import { statusOf, type State } from "./status";

const ORIGIN = "http://127.0.0.1:11800";

describe("the status bar", () => {
  it.each<[State, string, string, string]>([
    [{ is: "setup" }, "set up", "plain", "key"],
    [{ is: "on", count: 1 }, "1 model", "plain", "chat"],
    [{ is: "on", count: 3 }, "3 models", "plain", "chat"],
    [{ is: "on", count: 0 }, "no models", "warning", "check"],
    [{ is: "down", origin: ORIGIN }, "API off", "warning", "check"],
    [{ is: "key" }, "wrong key", "error", "key"],
    [{ is: "address" }, "wrong address", "error", "address"],
    [{ is: "other", origin: ORIGIN, detail: "HTTP 500" }, "problem", "warning", "check"],
  ])("%o says %s", (state, text, tone, first) => {
    const s = statusOf(state);
    expect(s.text).toContain(text);
    expect([s.tone, s.steps[0]]).toEqual([tone, first]);
  });

  it("says what is wrong and never leaves the guide out", () => {
    expect(statusOf({ is: "down", origin: ORIGIN }).detail).toContain(ORIGIN);
    expect(statusOf({ is: "other", origin: ORIGIN, detail: "HTTP 500" }).detail).toContain("HTTP 500");
    for (const is of ["setup", "checking", "key", "address"] as const) expect(statusOf({ is }).steps).toContain("guide");
  });
});
