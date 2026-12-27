import { describe, expect, it } from "vitest";

import { answersInDialog, canCheck, type CheckBy, heldByRollout, isManual, linuxInstall, parseLatest, pickWhatsNew, rolloutGroup, sumFor, transition, type UpdateEvent, type UpdateState, whatsNewSince } from "./update-machine";

/** Contracts of the update check (update-machine.ts, docs/product/desktop.md#updates). */
const run = (events: UpdateEvent[], from: UpdateState = { status: "idle" }) => events.reduce(transition, from);

describe("transition", () => {
  it("a build without a feed stays off", () => expect(run([{ type: "check", by: "menu" }], { status: "off" })).toEqual({ status: "off" }));

  it.each<[string, UpdateEvent[], UpdateState]>([
    ["up to date", [{ type: "check", by: "auto" }, { type: "none" }], { status: "idle" }],
    ["found, downloaded, ready", [{ type: "check", by: "auto" }, { type: "found" }, { type: "downloaded" }], { status: "ready" }],
    ["a failure keeps its reason", [{ type: "check", by: "settings" }, { type: "failed", message: "offline" }], { status: "error", message: "offline" }],
    ["a failed download can be retried", [{ type: "check", by: "auto" }, { type: "found" }, { type: "failed", message: "x" }, { type: "check", by: "menu" }], { status: "checking", by: "menu" }],
    ["a second check while one runs is ignored", [{ type: "check", by: "auto" }, { type: "check", by: "settings" }], { status: "checking", by: "auto" }],
    ["nothing restarts a check once an update waits for a restart", [{ type: "check", by: "auto" }, { type: "downloaded" }, { type: "check", by: "menu" }], { status: "ready" }],
  ])("%s", (_name, events, expected) => expect(run(events)).toEqual(expected));

  it.each<[CheckBy, boolean, boolean]>([
    // who started it, skips the rollout and shows its outcome, answers in dialogs
    ["auto", false, false],
    ["menu", true, true],
    ["settings", true, false],
  ])("a check by %s: manual %s, dialogs %s, also while it downloads", (by, manual, dialogs) => {
    for (const s of [run([{ type: "check", by }]), run([{ type: "check", by }, { type: "found" }])]) {
      expect(isManual(s)).toBe(manual);
      expect(answersInDialog(s)).toBe(dialogs);
      expect(canCheck(s)).toBe(false);
    }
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

  // The admin console's length (the feed's rolloutDays): groups spread over it, 0 days lets every copy update at once.
  it.each([
    [6, 0, "2026-12-01T00:00:00Z", false],
    [6, 14, "2026-12-12T00:00:00Z", true],
    [6, 14, "2026-12-13T00:00:00Z", false],
    // group 3 of 7 over 2 days: 6/7 of a day, about 20.6 hours
    [3, 2, "2026-12-01T20:00:00Z", true],
    [3, 2, "2026-12-01T21:00:00Z", false],
  ])("group %i over %i days at %s waits: %s", (group, days, now, waits) => expect(heldByRollout(group, published, at(now), days)).toBe(waits));

  it("a stored group is kept only when it is one", () => {
    expect(rolloutGroup({ group: 3 })).toBe(3);
    for (const raw of [{ group: 7 }, { group: -1 }, { group: 1.5 }, { group: "2" }, null, "x"]) expect(rolloutGroup(raw)).toBeNull();
  });
});

describe("parseLatest", () => {
  it("keeps the feed's rollout length only when it is one", () => {
    const base = { version: "0.3.0", name: "Faster", url: "https://github.com/o/r/releases/tag/v0.3.0", date: "2026-12-01" };
    expect(parseLatest({ ...base, rolloutDays: 3 })?.rolloutDays).toBe(3);
    expect(parseLatest({ ...base, rolloutDays: 0 })?.rolloutDays).toBe(0);
    for (const bad of [-1, 15, 2.5, "3", null]) expect(parseLatest({ ...base, rolloutDays: bad })?.rolloutDays).toBeNull();
  });

  const ok = { version: "0.3.0", name: "Faster", url: "https://github.com/o/r/releases/tag/v0.3.0", date: "2026-12-01" };
  it("keeps a valid answer, and the AppImage only with its checksums", () => {
    expect(parseLatest(ok)).toEqual({ ...ok, rolloutDays: null, native: null, appimage: null, sums: null });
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
    [{ SNAP: "/snap/neuralgtr/12", SNAP_REVISION: "12" }, none, "store"],
    [{ SNAP: "/snap/neuralgtr/x1", SNAP_REVISION: "x1" }, none, "package"],
    [{ FLATPAK_ID: "com.neuralgtr.desktop" }, none, "package"],
    [{}, (p: string) => p === "/etc/apt/sources.list.d/neuralgtr.sources", "repository"],
    [{}, (p: string) => p === "/etc/yum.repos.d/neuralgtr.repo", "repository"],
    [{}, none, "package"],
  ])("%j", (env, exists, kind) => expect(linuxInstall(env, exists)).toBe(kind));
});

describe("whatsNewSince", () => {
  it.each([
    ["after an update: the releases since the version seen", { seen: "0.3.0" }, true, "0.4.0", { since: "0.3.0" }],
    ["a beta seen counts as its version", { seen: "0.3.0-beta.2" }, true, "0.4.0", { since: "0.3.0" }],
    ["already seen", { seen: "0.4.0" }, true, "0.4.0", null],
    ["after going back to an older version", { seen: "0.5.0" }, true, "0.4.0", null],
    ["a fresh install", null, false, "0.4.0", null],
    ["updated from a version without the dialog: this version's notes", null, true, "0.4.0", { since: null }],
    ["a broken record counts as none", { seen: 42 }, true, "0.4.0", { since: null }],
  ])("%s", (_, raw, usedBefore, running, want) => {
    expect(whatsNewSince(raw, usedBefore, running)).toEqual(want);
  });
});

describe("pickWhatsNew", () => {
  const rel = (version: string) => ({ version, name: version, date: "2026-12-01", url: `https://github.com/o/r/releases/tag/v${version}`, notes: "" });
  const all = { version: "0.4.0", releases: [rel("0.4.0"), rel("0.3.1"), rel("0.3.0")] };
  it.each([
    ["the releases after the version seen", "0.3.0", ["0.4.0", "0.3.1"]],
    ["only the running version's without one", null, ["0.4.0"]],
    ["nothing when the seen version is the newest listed", "0.4.0", null],
  ])("%s", (_, since, want) => {
    expect(pickWhatsNew(all, since)?.releases.map((r) => r.version) ?? null).toEqual(want);
  });
});
