/** Screen control's side of the native app's answers: it is never used without the user seeing it, and Esc always stops it. */

import { beforeEach, expect, it, vi } from "vitest";

import { answered, askThrough, type AskMessage } from "./native";
import { accessibilityAllowed, displays, overlay, recordingAllowed, refresh, screenAction, sources, stopKey } from "./screen-system";

const rect = { x: 0, y: 0, width: 100, height: 80 };
let asked: AskMessage[] = [];
let replies: Record<string, unknown> = {};
beforeEach(() => {
  overlay.close();
  stopKey(null);
  asked = [];
  replies = {};
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  askThrough((m) => {
    asked.push(structuredClone(m));
    const value = replies[m.what];
    answered({ t: "answer", id: m.id, ...(value === undefined ? { ok: false } : { ok: true, value }) });
  });
});
const display = { id: 1, bounds: rect, workArea: rect, scaleFactor: 1 };

it("has no permission and no screen until the app says so", async () => {
  await expect(refresh()).rejects.toThrow();
  expect([recordingAllowed(), accessibilityAllowed(), displays()]).toEqual([false, false, []]);
  replies = { facts: { screens: [{ id: 1, bounds: rect, work: rect }], recording: true, accessibility: true, bundle: null } };
  await refresh();
  expect([recordingAllowed(), accessibilityAllowed(), displays()]).toEqual([true, true, [display]]);
});

it("fails when the glow can't be shown, and knows its windows when it can", async () => {
  await expect(overlay.show(display, () => undefined)).rejects.toThrow();
  replies = { "screen.overlay": { windows: [7, 8] } };
  await overlay.show(display, () => undefined);
  expect(overlay.ids()).toEqual([7, 8]);
  overlay.pause(true);
  expect(asked.at(-1)).toMatchObject({ what: "screen.overlay", arg: { screen: { id: 1 }, paused: true, hidden: false } });
  overlay.close();
  expect(asked.at(-1)).toMatchObject({ what: "screen.overlay", arg: { screen: null } });
  expect(overlay.ids()).toEqual([]);
});

it("takes the bar's buttons and Esc as they come", async () => {
  replies = { "screen.overlay": { windows: [] }, "screen.stop-key": null };
  const heard: string[] = [];
  await overlay.show(display, (what) => heard.push(what));
  screenAction("pause");
  screenAction("stop");
  stopKey(() => heard.push("esc"));
  screenAction("stop");
  stopKey(null);
  expect(heard).toEqual(["pause", "stop", "esc"]);
  expect(asked.filter((a) => a.what === "screen.stop-key").map((a) => a.arg)).toEqual([{ on: true }, { on: false }]);
});

it("gives windows the ids ngtr-input knows", async () => {
  replies = { "screen.pictures": { pictures: [{ id: 42, name: "Notes", width: 2, height: 1, jpeg: "/9j/" }] } };
  const [source] = await sources("window", { width: 10, height: 10 });
  expect([source.id, source.name, source.thumbnail.toJPEG(80)]).toEqual(["window:42:0", "Notes", Buffer.from("/9j/", "base64")]);
});
