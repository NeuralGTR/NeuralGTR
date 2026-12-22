import { describe, expect, it } from "vitest";

import { MAIN, comingBack, holding, newRecord, parseSaved, parseTabs, placeOn, toSave, transition, type WindowRecord, type Windows, type WindowsEvent } from "./windows-machine";

const rec = (id: string, tabs: string[] = []): WindowRecord => ({ ...newRecord(id, id === MAIN ? "main" : "code"), tabs, active: tabs[0] ?? null });
const opened = (id: string, tabs?: string[]): WindowsEvent => ({ type: "opened", window: rec(id, tabs) });
const closed = (id: string): WindowsEvent => ({ type: "closed", id });
const run = (...events: WindowsEvent[]): Windows => events.reduce(transition, { status: "running", windows: [] });
const back = (s: Windows) => comingBack(parseSaved(JSON.parse(JSON.stringify(toSave(s))))).map((w) => w.id);

describe("which windows come back at the next start", () => {
  it.each<[string, WindowsEvent[], string[]]>([
    ["all that were open when the app quit, the front one last", [opened(MAIN), opened("a"), opened("b"), { type: "focused", id: "a" }, { type: "quit" }, closed(MAIN), closed("a"), closed("b")], [MAIN, "b", "a"]],
    ["not a Code window closed while others were open", [opened(MAIN), opened("a"), closed("a"), { type: "quit" }], [MAIN]],
    ["not the main window either, closed before the Code window", [opened(MAIN), opened("a"), closed(MAIN), { type: "quit" }], ["a"]],
    ["the one closed last, when they were all closed", [opened(MAIN), opened("a"), closed(MAIN), closed("a")], ["a"]],
    ["the main window, closed last", [opened(MAIN), opened("a"), closed("a"), closed(MAIN)], [MAIN]],
    ["not a Code window closed last, once another window opened", [opened("a"), closed("a"), opened(MAIN), closed(MAIN)], [MAIN]],
  ])("%s", (_name, events, want) => {
    expect(back(run(...events))).toEqual(want);
  });

  it("keeps the main window's tabs and place while it is closed", () => {
    const bounds = { x: 5, y: 6, width: 900, height: 700 };
    const s = run(opened(MAIN, ["s1"]), opened("a"), { type: "placed", id: MAIN, bounds, maximized: true }, closed(MAIN));
    expect(s.windows.find((w) => w.id === MAIN)).toMatchObject({ open: false, bounds, maximized: true, tabs: ["s1"] });
  });

  it("ignores windows it doesn't know", () => {
    const s = run(opened(MAIN));
    for (const ev of [closed("x"), { type: "focused", id: "x" }, { type: "tabs", id: "x", tabs: ["s"], active: null }] as const) expect(transition(s, ev)).toBe(s);
  });
});

it("finds the open window that has a session", () => {
  const s = run(opened(MAIN, ["s1"]), opened("a", ["s2"]));
  expect([holding(s, "s2")?.id, holding(s, "s1")?.id, holding(s, "s3")?.id]).toEqual(["a", MAIN, undefined]);
  expect(holding(transition(s, closed(MAIN)), "s1")).toBeUndefined();
});

describe("the saved file", () => {
  it("reads the one from before there were several windows", () => {
    expect(parseSaved({ x: 1, y: 2, width: 800, height: 600, maximized: true }).windows).toEqual([
      { id: MAIN, kind: "main", open: true, bounds: { x: 1, y: 2, width: 800, height: 600 }, maximized: true, tabs: null, active: null },
    ]);
  });

  it("leaves out what can't be a window, and a session's second tab", () => {
    const s = parseSaved({
      windows: [
        { id: MAIN, kind: "main", open: true, tabs: ["s1", "s2"], active: "s2" },
        { id: MAIN, kind: "code", open: true },
        { id: "../x", kind: "code", open: true },
        { id: "a", kind: "code", open: true, tabs: ["s2", "s3"], active: "s2", x: 1, y: 1, width: -5, height: 3 },
        { id: "a", kind: "code", open: true },
        7,
      ],
    });
    expect(s.windows.map((w) => [w.id, w.tabs, w.active, w.bounds])).toEqual([
      [MAIN, ["s1", "s2"], "s2", null],
      ["a", ["s3"], "s3", null],
    ]);
    for (const junk of [null, 3, "x", { windows: "no" }]) expect(parseSaved(junk).windows).toEqual([]);
    expect(parseSaved({ windows: Array.from({ length: 50 }, (_, i) => ({ id: `w${i}`, kind: "code" })) }).windows).toHaveLength(10);
  });
});

it.each([
  ["not a list", "s1"],
  ["a path", ["../../etc"]],
  ["something that isn't text", [{ id: "s" }]],
  ["too many", Array.from({ length: 31 }, (_, i) => `s${i}`)],
])("refuses tabs that are %s", (_name, tabs) => {
  expect(parseTabs(tabs, null)).toBeNull();
});

it("puts a window back only where a screen shows it", () => {
  const screens = [{ x: 0, y: 0, width: 1440, height: 900 }];
  expect(placeOn({ x: 100, y: 100, width: 800, height: 600 }, screens)).toMatchObject({ x: 100 });
  expect(placeOn({ x: 3000, y: 100, width: 800, height: 600 }, screens)).toEqual({ width: 800, height: 600 });
  expect(placeOn(null, screens)).toEqual({});
});
