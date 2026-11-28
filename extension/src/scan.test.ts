// Which ports the extension looks on and when (scan.ts): only ones that can answer, and fewer tries on ones that keep
// refusing, since Chrome logs each refused try on the extension's Errors page.

import { describe, expect, it } from "vitest";

import { type Misses, noteTry, portsToTry, SCAN_EVERY_MS } from "./scan";

const DESKTOP = 47391;
const none = new Set<number>();

describe("looking for the apps", () => {
  it.each([
    ["nothing to link to", [], false, []],
    ["signed in: the desktop app's port only (ngtr has no account)", [], true, [DESKTOP]],
    ["a desktop link", [{ name: "NeuralGTR Desktop" }], false, [DESKTOP]],
    ["an ngtr link: ngtr's ports", [{ name: "ngtr" }], false, [47392, 47393, 47394, 47395, 47396, 47397, 47398, 47399]],
  ])("%s", (_why, links, account, want) => {
    expect(portsToTry({ links, account, open: none, misses: new Map(), now: 0 })).toEqual(want);
  });

  it("skips a port already linked", () => {
    expect(portsToTry({ links: [], account: true, open: new Set([DESKTOP]), misses: new Map(), now: 0 })).toEqual([]);
  });

  it("waits longer each time nothing listens, up to 2 minutes, and starts over once an app answers", () => {
    const misses: Misses = new Map();
    const at = (now: number) => portsToTry({ links: [], account: true, open: none, misses, now });
    let now = 0;
    const waits: number[] = [];
    for (let i = 0; i < 6; i++) {
      noteTry(misses, DESKTOP, false, now);
      const next = misses.get(DESKTOP)!.next;
      expect(at(next - 1)).toEqual([]);
      expect(at(next)).toEqual([DESKTOP]);
      waits.push(next - now);
      now = next;
    }
    expect(waits).toEqual([2, 4, 4, 4, 4, 4].map((x) => x * SCAN_EVERY_MS));
    noteTry(misses, DESKTOP, true, now);
    expect(misses.size).toBe(0);
    expect(at(now)).toEqual([DESKTOP]);
  });
});
