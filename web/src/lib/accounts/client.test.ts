import { describe, expect, it } from "vitest";

import { ago, deviceName, nudgeAfterSend, safeNext } from "./client";

describe("account client helpers", () => {
  it("only follows same-site next paths, else lands in the chat", () => {
    expect(safeNext("/admin")).toBe("/admin");
    expect(safeNext("//evil.example")).toBe("/app");
    expect(safeNext("/\\evil.example")).toBe("/app");
    expect(safeNext("https://evil.example")).toBe("/app");
    expect(safeNext(null)).toBe("/app");
  });

  it("prompts guests every N messages, never when N is 0", () => {
    let n = 0;
    const shown: number[] = [];
    for (let i = 1; i <= 10; i++) {
      const r = nudgeAfterSend(n, 5);
      n = r.show ? 0 : r.sinceLast; // "Not now" starts the count again.
      if (r.show) shown.push(i);
    }
    expect(shown).toEqual([5, 10]);
    expect(nudgeAfterSend(100, 0).show).toBe(false);
  });

  it("names devices and times", () => {
    expect(deviceName("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/140 Safari/537.36")).toBe("Chrome on macOS");
    expect(deviceName("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile Safari/604.1")).toBe("Safari on iOS");
    expect(ago(1000, 1000 + 5 * 60_000)).toBe("5 min ago");
    expect(ago(null)).toBe("never");
  });
});
