import { describe, expect, it } from "vitest";

import { checkSchedule, describeSchedule, nextRun } from "./automations";

const at = (d: number, h: number, m = 0) => new Date(2026, 10, d, h, m).getTime(); // November 2026; the 26th is a Thursday

describe("automation schedules", () => {
  it.each([
    ["later today", { kind: "daily", time: "09:00", days: [] }, at(26, 8), at(26, 9)],
    ["tomorrow once today's time has passed", { kind: "daily", time: "09:00", days: [] }, at(26, 9), at(27, 9)],
    ["the next weekday on, over a weekend", { kind: "daily", time: "09:00", days: [1, 2, 3, 4, 5] }, at(27, 10), at(30, 9)],
    ["every 15 minutes", { kind: "every", minutes: 15 }, at(26, 9), at(26, 9, 15)],
    ["never more often than every 15 minutes", { kind: "every", minutes: 1 }, at(26, 9), at(26, 9, 15)],
  ] as const)("runs next %s", (_name, schedule, from, want) => {
    expect(nextRun({ ...schedule, days: "days" in schedule ? [...schedule.days] : [] } as never, from)).toBe(want);
  });

  it.each([
    [{ kind: "every", minutes: 5 }, /every 15 minutes/],
    [{ kind: "daily", time: "25:00" }, /HH:MM/],
    [{ kind: "cron", expr: "* * * * *" }, /Pick when/],
    [null, /Pick when/],
  ])("refuses %j", (raw, error) => {
    expect(() => checkSchedule(raw)).toThrow(error);
  });

  it("keeps only real weekdays and describes schedules in words", () => {
    expect(checkSchedule({ kind: "daily", time: "07:30", days: [5, 1, 1, 9, "x", 3] })).toEqual({ kind: "daily", time: "07:30", days: [1, 3, 5] });
    expect(describeSchedule({ kind: "daily", time: "09:00", days: [1, 2, 3, 4, 5] })).toBe("Weekdays at 09:00");
    expect(describeSchedule({ kind: "every", minutes: 120 })).toBe("Every 2 hours");
  });
});
