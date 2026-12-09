import { describe, expect, it } from "vitest";

import { canCheck, heldByRollout, isManual, linuxInstall, parseLatest, rolloutGroup, sumFor, transition, type UpdateEvent, type UpdateState } from "./update-machine";

/** Contracts of the update check (update-machine.ts, docs/product/desktop.md#updates). */
const run = (events: UpdateEvent[], from: UpdateState = { status: "idle" }) => events.reduce(transition, from);

describe("transition", () => {
  it("a build without a feed stays off", () => expect(run([{ type: "check", manual: true }], { status: "off" })).toEqual({ status: "off" }));

  it.each<[string, UpdateEvent[], UpdateState]>([
    ["up to date", [{ type: "check", manual: false }, { type: "none" }], { status: "idle" }],
    ["found, downloaded, ready", [{ type: "check", manual: false }, { type: "found" }, { type: "downloaded" }], { status: "ready" }],
    ["a failed download can be retried", [{ type: "check", manual: false }, { type: "found" }, { type: "failed" }, { type: "check", manual: true }], { status: "checking", manual: true }],
    ["a second check while one runs is ignored", [{ type: "check", manual: false }, { type: "check", manual: true }], { status: "checking", manual: false }],
    ["nothing restarts a check once an update waits for a restart", [{ type: "check", manual: false }, { type: "downloaded" }, { type: "check", manual: true }], { status: "ready" }],
  ])("%s", (_name, events, expected) => expect(run(events)).toEqual(expected));

  it("a menu check stays manual while it downloads, so its outcome is shown", () => {
    const s = run([{ type: "check", manual: true }, { type: "found" }]);
    expect(isManual(s)).toBe(true);
    expect(canCheck(s)).toBe(false);
    expect(isManual(run([{ type: "check", manual: false }]))).toBe(false);
  });

  it("an event that doesn't apply returns the same state", () => {
    const idle: UpdateState = { status: "idle" };
    expect(transition(idle, { type: "downloaded" })).toBe(idle);
  });
});

describe("staged rollout", () => {
  const published = "2026-12-01";
  const at = (iso: string) => Date.parse(iso);
  it.each([
    [0, "2026-12-01T00:30:00Z", false],
    [1, "2026-12-01T23:00:00Z", true],
    [1, "2026-12-02T00:00:00Z", false],
    [6, "2026-12-06T12:00:00Z", true],
    [6, "2026-12-07T00:00:00Z", false],
  ])("group %i at %s waits: %s", (group, now, waits) => expect(heldByRollout(group, published, at(now))).toBe(waits));

  it("a stored group is kept only when it is one", () => {
    expect(rolloutGroup({ group: 3 })).toBe(3);
    for (const raw of [{ group: 7 }, { group: -1 }, { group: 1.5 }, { group: "2" }, null, "x"]) expect(rolloutGroup(raw)).toBeNull();
  });
});

describe("parseLatest", () => {
  const ok = { version: "0.3.0", name: "Faster", url: "https://github.com/o/r/releases/tag/v0.3.0", date: "2026-12-01" };
  it("keeps a valid answer, and the AppImage only with its checksums", () => {
    expect(parseLatest(ok)).toEqual({ ...ok, appimage: null, sums: null });
    const full = { ...ok, appimage: "https://github.com/o/r/releases/download/v0.3.0/NeuralGTR-0.3.0-x64.AppImage", sums: "https://github.com/o/r/releases/download/v0.3.0/SHA256SUMS.txt" };
    expect(parseLatest(full)).toMatchObject({ appimage: full.appimage, sums: full.sums });
    expect(parseLatest({ ...ok, appimage: full.appimage })).toMatchObject({ appimage: null });
  });
  it.each([
    ["an address off github.com", { ...ok, url: "https://evil.example/r" }],
    ["no date", { ...ok, date: undefined }],
    ["a version that isn't one", { ...ok, version: "latest" }],
  ])("refuses %s", (_name, json) => expect(parseLatest(json)).toBeNull());

  it("drops an AppImage off github.com", () => {
    expect(parseLatest({ ...ok, appimage: "https://evil.example/x.AppImage", sums: "https://evil.example/s" })?.appimage).toBeNull();
  });
});

describe("sumFor", () => {
  const a = "a".repeat(64);
  const b = "b".repeat(64);
  it("finds the file's own line only", () => {
    const text = `${a}  NeuralGTR-0.3.0-x64.AppImage\n${b}  NeuralGTR-0.3.0-arm64.AppImage\n`;
    expect(sumFor(text, "NeuralGTR-0.3.0-arm64.AppImage")).toBe(b);
    expect(sumFor(text, "NeuralGTR-0.3.0-x64")).toBeNull();
    expect(sumFor(`${a} *NeuralGTR-0.3.0-x64.AppImage`, "NeuralGTR-0.3.0-x64.AppImage")).toBe(a);
  });
});

describe("linuxInstall", () => {
  const none = () => false;
  it.each([
    [{ APPIMAGE: "/home/u/NeuralGTR.AppImage" }, none, "appimage"],
    [{ SNAP: "/snap/neuralgtr/1" }, none, "store"],
    [{ FLATPAK_ID: "com.neuralgtr.desktop" }, none, "store"],
    [{}, (p: string) => p === "/etc/apt/sources.list.d/neuralgtr.sources", "repository"],
    [{}, (p: string) => p === "/etc/yum.repos.d/neuralgtr.repo", "repository"],
    [{}, none, "package"],
  ])("%j", (env, exists, kind) => expect(linuxInstall(env, exists)).toBe(kind));
});
