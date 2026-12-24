import { describe, expect, it } from "vitest";

import { ago, consoleUrl, deviceName, NUDGE_NEVER, nudgeAfterSend, nudgeLater, safeNext } from "./client";

describe("account client helpers", () => {
  it("only follows same-site next paths, else lands in the chat", () => {
    expect(safeNext("/admin")).toBe("/admin");
    expect(safeNext("//evil.example")).toBe("/app");
    expect(safeNext("/\\evil.example")).toBe("/app");
    expect(safeNext("https://evil.example")).toBe("/app");
    expect(safeNext(null)).toBe("/app");
  });

  // The guest's answer to each prompt, and the messages at which it showed.
  function prompts(answer: "later" | "never", messages: number, every = 5): number[] {
    let stored: string | null = null;
    const shown: number[] = [];
    for (let i = 1; i <= messages; i++) {
      const r = nudgeAfterSend(stored, every);
      stored = r.stored;
      if (!r.show) continue;
      shown.push(i);
      stored = answer === "later" ? nudgeLater(every) : NUDGE_NEVER;
    }
    return shown;
  }

  it("asks guests after N messages, then four times as rarely after Maybe later", () => {
    expect(prompts("later", 45)).toEqual([5, 25, 45]);
  });

  it("never asks again after No thanks, and never when N is 0", () => {
    expect(prompts("never", 100)).toEqual([5]);
    expect(nudgeAfterSend("100", 0).show).toBe(false);
    expect(nudgeAfterSend(null, 1).show).toBe(true);
  });

  it("finds the console on the service the desktop app is signed in to", () => {
    expect(consoleUrl("/admin")).toBe("/admin");
    expect(consoleUrl("/admin", "https://chat.example")).toBe("https://chat.example/admin");
    expect(consoleUrl("https://admin.example/", "https://chat.example")).toBe("https://admin.example/");
    expect(consoleUrl(null, "https://chat.example")).toBeNull();
    expect(consoleUrl("https://", "https://chat.example")).toBeNull();
  });

  it("names devices and times", () => {
    expect(deviceName("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/140 Safari/537.36")).toBe("Chrome on macOS");
    expect(deviceName("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile Safari/604.1")).toBe("Safari on iOS");
    expect(ago(1000, 1000 + 5 * 60_000)).toBe("5 min ago");
    expect(ago(null)).toBe("never");
  });
});
