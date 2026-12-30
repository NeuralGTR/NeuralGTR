import { describe, expect, it } from "vitest";

import { bind, comboOf, keyLabels, keysFor, normalize, parseOwnKeys, refusal, reset, shortcutFor, shortcutsFor, usedBy, type KeyPress } from "./shortcuts";

const mac = { mac: true, desktop: true };
const pc = { mac: false, desktop: true };
const macWeb = { mac: true, desktop: false };
const pcWeb = { mac: false, desktop: false };
const press = (key: string, code: string, mods = ""): KeyPress => ({ key, code, metaKey: mods.includes("m"), ctrlKey: mods.includes("c"), altKey: mods.includes("a"), shiftKey: mods.includes("s") });

describe("what a key press is", () => {
  it.each([
    ["⌘O on a Mac", press("o", "KeyO", "m"), mac, "mod+o"],
    ["Ctrl+O on a PC", press("o", "KeyO", "c"), pc, "mod+o"],
    ["⌃O on a Mac is not ⌘O", press("o", "KeyO", "c"), mac, "ctrl+o"],
    ["a capital with Shift", press("P", "KeyP", "ms"), mac, "mod+shift+p"],
    ["AZERTY's A key types a", press("a", "KeyQ", "m"), mac, "mod+a"],
    ["a Cyrillic layout uses the printed letter", press("щ", "KeyO", "c"), pc, "mod+o"],
    ["⌥ on a Mac types another character", press("å", "KeyA", "ma"), mac, "mod+alt+a"],
    ["/ behind Shift on a German keyboard", press("/", "Digit7", "ms"), mac, "mod+/"],
    ["a dead backtick", press("Dead", "Backquote", "c"), mac, "ctrl+`"],
    ["Ctrl+Tab on a PC", press("Tab", "Tab", "cs"), pc, "mod+shift+tab"],
    ["the plus key", press("+", "Equal", "ms"), mac, "mod++"],
    ["a modifier alone", press("Shift", "ShiftLeft", "s"), mac, null],
    ["the Windows key is the system's", press("k", "KeyK", "m"), pc, null],
  ])("%s", (_n, e, p, out) => expect(comboOf(e, p)).toBe(out));
});

it("does what the defaults say, with the second keys some have", () => {
  expect(shortcutFor(press("o", "KeyO", "m"), {}, mac)).toBe("newChat");
  expect(shortcutFor(press("O", "KeyO", "ms"), {}, mac)).toBe("newChat");
  expect(shortcutFor(press("?", "Slash", "cs"), {}, pc)).toBe("shortcuts");
  expect(shortcutFor(press("`", "Backquote", "c"), {}, pc)).toBe("terminal");
  expect(shortcutFor(press("o", "KeyO"), {}, mac)).toBeNull();
  expect(shortcutFor(press("t", "KeyT", "m"), {}, mac)).toBe("newTab");
  expect(shortcutFor(press("t", "KeyT", "c"), {}, pc)).toBe("newTab");
  // The desktop app's own actions leave a browser's keys alone.
  expect(shortcutFor(press("t", "KeyT", "m"), {}, macWeb)).toBeNull();
  expect(shortcutFor(press("w", "KeyW", "m"), {}, macWeb)).toBeNull();
});

it.each([mac, pc, macWeb, pcWeb])("gives every action keys of its own (%j)", (p) => {
  const keys = shortcutsFor(p).map((s) => keysFor(s.id, {}, p));
  expect(new Set(keys).size).toBe(keys.length);
});

describe("which keys can't be used", () => {
  it.each([
    ["k", mac, "needs-modifier"],
    ["shift+k", mac, "needs-modifier"],
    ["alt+k", pc, "needs-modifier"],
    ["mod+c", mac, "reserved"],
    ["mod+v", pc, "reserved"],
    ["mod+arrowleft", mac, "reserved"],
    ["mod+q", mac, "reserved"],
    ["mod+q", pc, null],
    ["mod+tab", mac, "reserved"],
    ["mod+t", macWeb, "reserved"],
    ["mod+t", mac, null],
    ["mod+3", pcWeb, "reserved"],
    ["mod+n", mac, "reserved"],
    ["mod+w", mac, "reserved"],
    ["mod+alt+e", pc, "reserved"],
    ["mod+alt+e", mac, null],
    ["mod++", mac, "reserved"],
    ["mod+enter", mac, "reserved"],
    ["f5", macWeb, "reserved"],
    ["f8", mac, null],
    ["mod+j", mac, null],
    ["mod+shift+l", pcWeb, null],
  ])("%s (%j): %s", (combo, p, out) => expect(refusal("searchChats", combo, p)).toBe(out));

  it("always takes an action's own default back", () => {
    for (const p of [mac, pc, macWeb, pcWeb]) for (const s of shortcutsFor(p)) expect(refusal(s.id, keysFor(s.id, {}, p)!, p)).toBeNull();
  });
});

describe("changing them", () => {
  it("takes keys from the action that had them", () => {
    const own = bind({}, "searchChats", "mod+b", mac);
    expect(own).toEqual({ searchChats: "mod+b", sidebar: null });
    expect(shortcutFor(press("b", "KeyB", "m"), own, mac)).toBe("searchChats");
    expect(shortcutFor(press("k", "KeyK", "m"), own, mac)).toBeNull();
    expect(usedBy("mod+b", own, mac)).toBe("searchChats");
  });
  it("clears one, and puts it back", () => {
    const own = bind({}, "newChat", null, mac);
    // Its second keys go too.
    expect(shortcutFor(press("O", "KeyO", "ms"), own, mac)).toBeNull();
    expect(reset(own, "newChat", mac)).toEqual({});
  });
  it("says who has the default keys instead of taking them on reset", () => {
    const own = bind({}, "searchChats", "mod+b", mac);
    expect(reset(own, "sidebar", mac)).toEqual({ usedBy: "searchChats" });
  });
  it("lets another action use an action's second keys", () => {
    const own = bind({}, "sidebar", "mod+shift+o", mac);
    expect(shortcutFor(press("O", "KeyO", "ms"), own, mac)).toBe("sidebar");
    expect(shortcutFor(press("o", "KeyO", "m"), own, mac)).toBe("newChat");
  });
});

it.each([
  [null, {}],
  ["{", {}],
  ["[1]", {}],
  ['{"nope":"mod+j","searchChats":"mod+j"}', { searchChats: "mod+j" }],
  ['{"searchChats":"mod+c","sidebar":7}', {}],
  ['{"searchChats":"hyper+j"}', {}],
  // Two actions on the same keys: the first keeps them.
  ['{"searchChats":"mod+j","sidebar":"mod+j"}', { searchChats: "mod+j" }],
  // Keys given away without saying so: the action they came from has none.
  ['{"searchChats":"mod+b"}', { searchChats: "mod+b", sidebar: null }],
  // Given to another action before there was a shortcut for a new tab: that one keeps them.
  ['{"terminal":"mod+t"}', { terminal: "mod+t", newTab: null }],
  ['{"sidebar":null}', { sidebar: null }],
])("reads %s", (raw, own) => expect(parseOwnKeys(raw, mac)).toEqual(own));

it("writes them for the platform", () => {
  const words = { shift: "Umschalt", enter: "Eingabe", esc: "Esc", space: "Leertaste" };
  expect(keyLabels("mod+shift+p", mac, words)).toEqual(["⌘", "⇧", "P"]);
  expect(keyLabels(normalize("ctrl+shift+tab", pc)!, pc, words)).toEqual(["Ctrl", "Umschalt", "Tab"]);
  expect(keyLabels("mod++", pc, words)).toEqual(["Ctrl", "+"]);
});
