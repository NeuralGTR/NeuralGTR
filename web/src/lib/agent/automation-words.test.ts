import { describe, expect, it } from "vitest";

import { automationWords } from "./automation-words";

describe("automations in words, for the native app", () => {
  it("says a list's schedules, next runs and past runs", () => {
    const at = new Date(2026, 11, 21, 9, 0).getTime();
    const one = { id: "a1", schedule: { kind: "daily", time: "09:00", days: [1] }, nextAt: at, script: "scripts/nightly.sh", runs: [at] };
    const { list, days } = automationWords({ list: [one, { ...one, id: "a2", nextAt: null, script: undefined, runs: [] }] });
    expect(list.a1).toMatchObject({ schedule: expect.stringContaining("Mon"), next: expect.stringMatching(/Mon.*9:00/), script: "bash scripts/nightly.sh" });
    expect(list.a1.runs).toEqual([expect.stringContaining("2026")]);
    expect(list.a2).toMatchObject({ next: null, script: null, runs: [] });
    expect(days).toEqual(["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]);
  });

  it("says what a schedule being made means, or what is wrong with it", () => {
    const now = new Date(2026, 11, 22, 12, 0).getTime();
    const draft = (schedule: object) => automationWords({ draft: schedule }, now).draft;
    expect(draft({ kind: "daily", time: "09:00", days: [] })).toMatchObject({ runs: [expect.stringContaining("Wednesday"), expect.stringContaining("Thursday"), expect.stringContaining("Friday")] });
    expect(draft({ kind: "event", server: "docs", on: "tools" })).toMatchObject({ runs: [] });
    expect(draft({ kind: "every", minutes: 5 })).toEqual({ error: "An automation runs at most every 15 minutes." });
    expect(automationWords({}).draft).toBeNull();
  });

  it("lists the time zones for a cron schedule only", () => {
    const { zones } = automationWords({ draft: { kind: "cron", expression: "0 9 * * *", timeZone: "UTC" } });
    expect(zones).toEqual(expect.arrayContaining(["UTC", "Europe/Berlin"]));
    expect(new Set(zones).size).toBe(zones.length);
    expect(automationWords({ draft: { kind: "every", minutes: 60 } }).zones).toEqual([]);
  });
});
