import { describe, expect, it } from "vitest";

import { dockBadge, startLife, trayShows, transition, type Life, type LifeEvent } from "./lifecycle";

const run = (mac: boolean, events: LifeEvent[]) => {
  let s: Life = startLife(mac);
  const effects: string[] = [];
  for (const ev of events) {
    const r = transition(s, ev);
    s = r.state;
    effects.push(...r.effects);
  }
  return { s, effects };
};

const work = (running: number, automations = 0, sharing = false): LifeEvent => ({ type: "work", running, automations, sharing });
const closed: LifeEvent = { type: "windows-closed" };

describe("keeping the app running without a window", () => {
  it.each([
    // [what happens, mac, events, quits, tray]
    ["closing with nothing running quits (Windows, Linux)", false, [closed], true, null],
    ["closing with nothing running stays open on macOS", true, [closed], false, null],
    ["a running turn keeps the app in the tray", false, [work(1), closed], false, { what: "turns", count: 1 }],
    ["it quits when the last turn ends", false, [work(2), closed, work(1), work(0)], true, null],
    ["an automation that is on keeps it running", false, [work(0, 2), closed, work(0, 2)], false, { what: "automations", count: 2 }],
    ["turning the last automation off quits", false, [work(0, 1), closed, work(0, 0)], true, null],
    ["Local Anywhere keeps it running", false, [work(0, 0, true), closed], false, { what: "sharing" }],
    ["turning Local Anywhere off quits", false, [work(0, 0, true), closed, work(0)], true, null],
    ["reopening a window and closing it again keeps the turn", false, [work(1), closed, { type: "window-opened" }, closed], false, { what: "turns", count: 1 }],
    ["a turn ending with a window open doesn't quit", false, [work(1), work(0)], false, null],
    ["quitting from the tray stops everything", true, [work(3), closed, { type: "quit" }], true, null],
  ] as const)("%s", (_name, mac, events, quits, tray) => {
    const { s, effects } = run(mac, [...events]);
    expect(effects.includes("quit")).toBe(quits);
    expect(trayShows(s)).toEqual(tray);
  });

  it("does nothing more once quitting, and badges the Dock with running turns", () => {
    const q = run(true, [{ type: "quit" }]).s;
    expect(transition(q, work(2)).state).toBe(q);
    expect(transition(q, { type: "quit" }).effects).toEqual([]);
    expect(dockBadge(run(true, [work(2)]).s)).toBe("2");
    expect(dockBadge(run(true, [work(0)]).s)).toBe("");
  });
});
