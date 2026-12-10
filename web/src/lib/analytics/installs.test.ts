import { describe, expect, it } from "vitest";

import { MAX_GAP, NEW_COPY, activeCopies, nextPing, parsePing, type InstallRow, type LastPing } from "./installs";

/** Copies of the app living through some days, reporting as the desktop app does, into rows as the server keeps them. */
function simulate(copies: { used?: boolean; days: [day: number, version: string][] }[]): InstallRow[] {
  const rows: InstallRow[] = [];
  for (const c of copies) {
    let last: LastPing | null = null;
    for (const [day, version] of c.days) {
      const ping = parsePing(nextPing(last, day, version, !!c.used));
      if (!ping) continue;
      last = { day, version };
      rows.push({ day, platform: "darwin", arch: "arm64", version: ping.version, from: ping.from ?? "", gap: ping.gap, copies: 1 });
    }
  }
  return rows;
}

describe("what a copy reports", () => {
  it("reports once a day, and again the same day only when its version changed", () => {
    expect(nextPing(null, 100, "0.2.0", false)).toEqual({ version: "0.2.0", gap: NEW_COPY, from: null });
    expect(nextPing({ day: 100, version: "0.2.0" }, 100, "0.2.0", true)).toBeNull();
    expect(nextPing({ day: 100, version: "0.2.0" }, 100, "0.3.0", true)).toEqual({ version: "0.3.0", gap: 0, from: "0.2.0" });
    expect(nextPing({ day: 100, version: "0.2.0" }, 103, "0.2.0", true)).toEqual({ version: "0.2.0", gap: 3, from: null });
  });

  it("is not a new install when the app was here before it counted, and never says more than 30 days", () => {
    expect(nextPing(null, 100, "0.2.0", true)?.gap).toBe(MAX_GAP);
    expect(nextPing({ day: 1, version: "0.2.0" }, 500, "0.2.0", true)?.gap).toBe(MAX_GAP);
  });

  it("stays quiet when the clock was set back", () => {
    expect(nextPing({ day: 100, version: "0.2.0" }, 90, "0.2.0", true)).toBeNull();
  });

  it.each([
    null,
    {},
    { version: "latest", gap: 1 },
    { version: "0.2.0", gap: 31 },
    { version: "0.2.0", gap: -2 },
    { version: "0.2.0", gap: 1.5 },
    { version: "0.2.0", gap: 0 },
    { version: "0.2.0", gap: 0, from: "0.2.0" },
  ])("refuses %j", (raw) => expect(parsePing(raw)).toBeNull());
});

describe("activeCopies", () => {
  it("counts each copy once in any range, under the version it is on now", () => {
    const rows = simulate([
      { days: [[10, "0.2.0"], [11, "0.2.0"], [12, "0.3.0"], [14, "0.3.0"]] }, // updated inside the week
      { days: [[10, "0.2.0"], [14, "0.2.0"]] },
      { used: true, days: [[13, "0.2.0"], [13, "0.3.0"], [14, "0.4.0"]] }, // twice, once on the same day
      { days: [[2, "0.2.0"]] }, // gone quiet
    ]);
    const week = activeCopies(rows, 14, 7);
    expect(week.total).toBe(3);
    expect(Object.fromEntries(week.versions.map((v) => [v.version, v.copies]))).toEqual({ "0.2.0": 1, "0.3.0": 1, "0.4.0": 1 });
    expect(week.installed).toBe(2);
    expect(week.updated).toBe(3);
    expect(activeCopies(rows, 14, 30).total).toBe(4);
    expect(activeCopies(rows, 14, 1)).toMatchObject({ total: 3, systems: [{ platform: "darwin", arch: "arm64", copies: 3 }] });
    expect(activeCopies(rows, 13, 1).total).toBe(1);
  });

  it("agrees with counting the copies one by one, for every range and day", () => {
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const copies = Array.from({ length: 60 }, () => {
      let minor = 1;
      const days: [number, string][] = [];
      for (let d = Math.floor(random() * 40); d < 80; d++) {
        if (random() < 0.35) days.push([d, `0.${minor}.0`]);
        if (random() < 0.06) days.push([d, `0.${++minor}.0`]);
      }
      return { used: random() < 0.5, days };
    });
    const rows = simulate(copies);
    for (const n of [1, 7, 30]) {
      for (let end = 30; end < 80; end += 7) {
        const want = new Map<string, number>();
        for (const c of copies) {
          const seen = c.days.filter(([d]) => d <= end && d > end - n).at(-1);
          if (seen) want.set(seen[1], (want.get(seen[1]) ?? 0) + 1);
        }
        const got = activeCopies(rows, end, n);
        expect(new Map(got.versions.map((v) => [v.version, v.copies]))).toEqual(want);
        expect(got.total).toBe([...want.values()].reduce((a, b) => a + b, 0));
      }
    }
  });
});
