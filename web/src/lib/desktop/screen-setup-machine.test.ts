import { describe, expect, it } from "vitest";

import { CLOSED, allSet, canRestart, readPermissions, steps, transition, type ScreenPermissions, type SetupEvent, type SetupState } from "./screen-setup-machine";

const perms = (accessibility: string, screenRecording: string) => readPermissions({ needed: true, accessibility, screenRecording }) as ScreenPermissions;
const run = (events: SetupEvent[], from: SetupState = CLOSED) => events.reduce(transition, from);

describe("screen control setup", () => {
  it("opens with what the main process sent and walks to ready as permissions arrive", () => {
    let s = run([{ type: "show", perms: perms("missing", "missing") }]);
    expect(steps(s).map((x) => x.status)).toEqual(["todo", "todo"]);
    s = run([{ type: "opened", pane: "accessibility" }, { type: "checked", perms: perms("granted", "missing") }], s);
    expect(steps(s).map((x) => x.status)).toEqual(["done", "todo"]);
    expect(allSet(s)).toBe(false);
    s = run([{ type: "checked", perms: perms("granted", "granted") }], s);
    expect(allSet(s)).toBe(true);
    expect(canRestart(s)).toBe(false);
  });

  it.each([
    ["macOS reports a restart is needed", [{ type: "checked", perms: perms("granted", "restart") }], true],
    ["the user went to Screen Recording and it isn't on yet", [{ type: "opened", pane: "screen-recording" }, { type: "checked", perms: perms("granted", "missing") }], true],
    ["only Accessibility was opened", [{ type: "opened", pane: "accessibility" }, { type: "checked", perms: perms("granted", "missing") }], false],
    ["Screen Recording already works", [{ type: "opened", pane: "screen-recording" }, { type: "checked", perms: perms("granted", "granted") }], false],
  ] as [string, SetupEvent[], boolean][])("offers a restart when %s", (_what, events, offered) => {
    expect(canRestart(run([{ type: "show" }, ...events]))).toBe(offered);
  });

  it("restarting ignores late checks and shows; a failed restart opens again with the error", () => {
    let s = run([{ type: "show", perms: perms("granted", "restart") }, { type: "restart" }]);
    expect(s.status).toBe("restarting");
    expect(run([{ type: "checked", perms: perms("granted", "granted") }, { type: "show" }, { type: "close" }], s)).toBe(s);
    s = run([{ type: "failed", error: "No." }], s);
    expect(s).toMatchObject({ status: "open", error: "No." });
  });

  it("results that arrive after closing are ignored, and a second show keeps the open dialog", () => {
    const closed = run([{ type: "show" }, { type: "close" }]);
    expect(run([{ type: "checked", perms: perms("granted", "granted") }, { type: "opened", pane: "accessibility" }], closed)).toBe(closed);
    const open = run([{ type: "show" }, { type: "opened", pane: "accessibility" }]);
    expect(run([{ type: "show" }], open)).toBe(open);
    expect(run([{ type: "show", perms: perms("granted", "missing") }], open)).toMatchObject({ opened: ["accessibility"] });
  });

  it("reads only well-formed answers from the main process", () => {
    expect(readPermissions({ needed: false, accessibility: "granted", screenRecording: "granted" })).toEqual({ needed: false, accessibility: "granted", screenRecording: "granted" });
    for (const bad of [null, "x", { needed: true, accessibility: "yes", screenRecording: "granted" }, { accessibility: "granted", screenRecording: "granted" }]) expect(readPermissions(bad)).toBeNull();
  });
});
