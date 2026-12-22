import { describe, expect, it } from "vitest";

import { nextCron, parseCron, shortestGap, validTimeZone } from "./cron";

const next = (expression: string, zone: string, after: string) => {
  const at = nextCron(parseCron(expression)!, zone, Date.parse(after));
  return at === null ? null : new Date(at).toISOString().replace(":00.000Z", "Z");
};

describe("cron schedules", () => {
  it.each([
    ["weekday mornings in Berlin, in winter", "0 9 * * 1-5", "Europe/Berlin", "2026-12-18T08:00:00Z", "2026-12-21T08:00Z"],
    ["the same in summer, an hour earlier in UTC", "0 9 * * mon-fri", "Europe/Berlin", "2026-07-03T07:00:00Z", "2026-07-06T07:00Z"],
    ["a zone whose day is already tomorrow", "30 0 * * *", "Asia/Tokyo", "2026-12-21T16:00:00Z", "2026-12-22T15:30Z"],
    ["a zone half an hour off", "0 9 * * *", "Asia/Kolkata", "2026-12-22T00:00:00Z", "2026-12-22T03:30Z"],
    ["steps and lists", "*/20 8,17 * * *", "UTC", "2026-12-22T08:41:00Z", "2026-12-22T17:00Z"],
    ["a step from a start", "10/25 * * * *", "UTC", "2026-12-22T08:36:00Z", "2026-12-22T09:10Z"],
    ["either day field when both are given", "0 0 13 * 5", "UTC", "2026-12-12T00:00:00Z", "2026-12-13T00:00Z"],
    ["Sunday as 7", "0 0 * * 7", "UTC", "2026-12-22T00:00:00Z", "2026-12-27T00:00Z"],
    ["a leap day", "0 0 29 2 *", "UTC", "2026-12-22T00:00:00Z", "2028-02-29T00:00Z"],
    ["a macro", "@monthly", "UTC", "2026-12-22T00:00:00Z", "2027-01-01T00:00Z"],
    ["a time the clocks skip, right after the change", "30 2 * * *", "America/New_York", "2027-03-14T05:00:00Z", "2027-03-14T07:30Z"],
    ["the day after a skipped time", "30 2 * * *", "America/New_York", "2027-03-14T07:30:00Z", "2027-03-15T06:30Z"],
    ["a time that comes twice, the first one", "30 1 * * *", "America/New_York", "2026-11-01T04:00:00Z", "2026-11-01T05:30Z"],
    ["and not again an hour later", "30 1 * * *", "America/New_York", "2026-11-01T05:30:00Z", "2026-11-02T06:30Z"],
  ])("runs next %s", (_name, expression, zone, after, want) => expect(next(expression, zone, after)).toBe(want));

  it("never runs on a day that doesn't exist", () => expect(next("0 0 30 2 *", "UTC", "2026-12-22T00:00:00Z")).toBeNull());

  it.each(["", "* * * *", "* * * * * *", "60 * * * *", "* 24 * * *", "* * 0 * *", "* * * 13 *", "* * * * 8", "*/0 * * * *", "5-1 * * * *", "a * * * *", "1,,2 * * * *", "*-5 * * * *", "-1 * * * *", "@reboot", "1e1 * * * *"])("refuses %j", (x) => expect(parseCron(x)).toBeNull());

  it.each([
    ["*/15 * * * *", 15],
    ["0,50 * * * *", 10],
    ["0 9 * * *", 1440],
    ["55 23,0 * * *", 60],
    ["* * * * *", 1],
  ])("%s runs at least %i minutes apart", (x, want) => expect(shortestGap(parseCron(x)!)).toBe(want));

  it("knows real time zones only", () => expect(["Europe/Berlin", "UTC", "Mars/Base", ""].map(validTimeZone)).toEqual([true, true, false, false]));
});
