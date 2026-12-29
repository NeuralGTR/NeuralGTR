import { describe, expect, it } from "vitest";

import { LIVE_OFF, type LiveEvent, type LiveView, parseLive, transition } from "./live-view";

const IMG = "data:image/jpeg;base64,AAAA";
const msg = { app: "TextEdit", title: "Notes", image: IMG, width: 720, height: 480 };
const frame = (over: Record<string, unknown> = {}) => parseLive({ ...msg, ...over });
const run = (events: LiveEvent[], from: LiveView = LIVE_OFF) => events.reduce(transition, from);

describe("parseLive: the main process's message, checked where it enters the page", () => {
  it.each<[string, unknown, unknown]>([
    ["a frame", msg, { type: "frame", frame: msg }],
    ["the end", { ended: true }, { type: "ended" }],
    ["a pointer inside the picture", { ...msg, point: { x: 0.25, y: 1 } }, { type: "frame", frame: { ...msg, point: { x: 0.25, y: 1 } } }],
    ["a pointer outside it is dropped", { ...msg, point: { x: 1.5, y: 0.2 } }, { type: "frame", frame: msg }],
    ["no title is an empty one", { ...msg, title: 3 }, { type: "frame", frame: { ...msg, title: "" } }],
    ["not a JPEG data URL", { ...msg, image: "https://example.com/x.jpg" }, null],
    ["an SVG data URL", { ...msg, image: "data:image/svg+xml;base64,AAAA" }, null],
    ["no size", { ...msg, width: 0 }, null],
    ["no app", { ...msg, app: undefined }, null],
    ["nothing", null, null],
  ])("%s", (_name, data, want) => {
    expect(parseLive(data)).toEqual(want);
  });
});

describe("transition", () => {
  const f1 = frame()!;
  const f2 = frame({ title: "Other", point: { x: 0.5, y: 0.5 } })!;

  it("opens on the first frame and follows the next ones, keeping the user's collapse", () => {
    const s = run([f1, { type: "toggle" }, f2]);
    expect(s).toMatchObject({ status: "live", collapsed: true, frame: { title: "Other", point: { x: 0.5, y: 0.5 } } });
  });

  it.each<[string, LiveEvent[]]>([
    ["the model is done with the app", [f1, { type: "ended" }]],
    ["a new reply starts", [f1, { type: "reset" }]],
  ])("closes when %s", (_name, events) => {
    expect(run(events)).toEqual(LIVE_OFF);
  });

  it("shows a failed Show window until the next try, across frames", () => {
    const failed = run([f1, { type: "show-failed" }, f2]);
    expect(failed).toMatchObject({ status: "live", showFailed: true });
    expect(transition(failed, { type: "show" })).toMatchObject({ showFailed: false });
  });

  it.each<LiveEvent>([{ type: "toggle" }, { type: "ended" }, { type: "show" }, { type: "show-failed" }])(
    "ignores $type while off (same object)",
    (e) => {
      expect(transition(LIVE_OFF, e)).toBe(LIVE_OFF);
    },
  );

  it("a Show window with nothing failed changes nothing", () => {
    const s = run([f1]);
    expect(transition(s, { type: "show" })).toBe(s);
  });
});
