import { describe, expect, it } from "vitest";

import { checkSchedule, describeSchedule, nextRun, nextRuns } from "./automations";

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
    [{ kind: "whenever" }, /Pick when/],
    [{ kind: "cron", expression: "* * * *", timeZone: "UTC" }, /five cron fields/],
    [{ kind: "cron", expression: "0 9 * * *", timeZone: "Mars/Base" }, /time zone/],
    [{ kind: "cron", expression: "0,5 * * * *", timeZone: "UTC" }, /more often than every 15 minutes/],
    [{ kind: "cron", expression: "0 0 30 2 *", timeZone: "UTC" }, /never run/],
    [{ kind: "event", server: "", on: "tools" }, /Pick the MCP server/],
    [{ kind: "event", server: "docs", on: "resource", uri: "a b" }, /address/],
    [{ kind: "event", server: "docs", on: "everything" }, /address/],
    [null, /Pick when/],
  ])("refuses %j", (raw, error) => {
    expect(() => checkSchedule(raw)).toThrow(error);
  });

  it.each([
    ["days", { kind: "daily", time: "09:00", days: [1, 5] }, [at(27, 9), at(30, 9), new Date(2026, 11, 4, 9).getTime()]],
    ["a cron schedule in its own time zone", { kind: "cron", expression: "0 9 1 1 *", timeZone: "UTC" }, [Date.UTC(2027, 0, 1, 9), Date.UTC(2028, 0, 1, 9), Date.UTC(2029, 0, 1, 9)]],
    ["one that can't be read", { kind: "cron", expression: "often", timeZone: "UTC" }, []],
    ["an event, which has no time", { kind: "event", server: "s", on: "tools" }, []],
  ] as const)("previews the next runs of %s", (_name, schedule, want) => {
    expect(nextRuns(schedule as never, at(26, 10), 3)).toEqual(want);
  });

  it("keeps only real weekdays and describes schedules in words", () => {
    expect(checkSchedule({ kind: "daily", time: "07:30", days: [5, 1, 1, 9, "x", 3] })).toEqual({ kind: "daily", time: "07:30", days: [1, 3, 5] });
    expect(describeSchedule({ kind: "daily", time: "09:00", days: [1, 2, 3, 4, 5] })).toBe("Weekdays at 09:00");
    expect(describeSchedule({ kind: "every", minutes: 120 })).toBe("Every 2 hours");
    expect(describeSchedule(checkSchedule({ kind: "cron", expression: " 0  9 * * 1-5 ", timeZone: "Europe/Berlin" }))).toBe("0 9 * * 1-5 (Europe/Berlin)");
    expect(describeSchedule(checkSchedule({ kind: "event", server: "docs", on: "tools", uri: "dropped" }))).toBe("When docs changes its tools");
  });
});
