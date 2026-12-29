import { describe, expect, it } from "vitest";

import { aboutUpdate, parseUpdateView, type UpdateView } from "./update-status";

/** Contracts of Settings → About's update row (update-status.ts, docs/product/desktop.md#updates). */

const base: UpdateView = { version: "0.3.0", status: "idle", error: null, checkedAt: 1, newer: null, how: "auto", newApp: null };
const newer = { version: "0.4.0", name: null, url: "https://github.com/o/r/releases/tag/v0.4.0" };

const newApp = { version: "0.9.0", url: "https://github.com/o/r/releases/tag/v0.9.0", moved: false };

describe("aboutUpdate", () => {
  it.each<[string, Partial<UpdateView>, ReturnType<typeof aboutUpdate>]>([
    ["a build without updates offers nothing", { status: "off" }, { line: "off", action: null, busy: false }],
    ["before the first answer", { checkedAt: null }, { line: "notChecked", action: "check", busy: false }],
    ["up to date", {}, { line: "upToDate", action: "check", busy: false }],
    ["checking is busy, with no second check", { status: "checking" }, { line: "checking", action: null, busy: true }],
    ["downloading is busy", { status: "downloading" }, { line: "downloading", action: null, busy: true }],
    ["ready offers the restart", { status: "ready", newer }, { line: "ready", action: "restart", busy: false }],
    ["a failure can be tried again", { status: "error", error: "offline" }, { line: "failed", action: "check", busy: false }],
    ["held by the rollout: get it now", { newer }, { line: "rollingOut", action: "check", busy: false }],
    ["an AppImage held by the rollout too", { newer, how: "appimage" }, { line: "rollingOut", action: "check", busy: false }],
    ["a copy that can't update itself offers the download", { newer, how: "package" }, { line: "download", action: "download", busy: false }],
    ["a package with our repository: the system's updates", { newer, how: "repository" }, { line: "systemUpdates", action: "check", busy: false }],
    ["a new app that is there changes nothing before the move", { newApp }, { line: "upToDate", action: "check", busy: false }],
    ["after the move there is nothing to do", { newApp: { ...newApp, moved: true } }, { line: "moved", action: null, busy: false }],
    ["after the move, a newer version can be downloaded", { newApp: { ...newApp, moved: true }, newer }, { line: "movedNewer", action: "download", busy: false }],
    ["after the move, a newer version that was seen before a check failed", { newApp: { ...newApp, moved: true }, newer, status: "error", error: "offline" }, { line: "movedNewer", action: "download", busy: false }],
    ["after the move, what the system still updates", { newApp: { ...newApp, moved: true }, newer, how: "repository" }, { line: "moved", action: null, busy: false }],
    ["after the move, once a check had failed", { newApp: { ...newApp, moved: true }, status: "error", error: "offline" }, { line: "moved", action: null, busy: false }],
    ["a store copy: nothing to press", { newer, how: "store" }, { line: "store", action: null, busy: false }],
  ])("%s", (_name, patch, expected) => expect(aboutUpdate({ ...base, ...patch })).toEqual(expected));
});

describe("parseUpdateView", () => {
  it("keeps what the main process sends", () => expect(parseUpdateView({ ...base, newer, newApp })).toEqual({ ...base, newer, newApp }));

  it("knows of no new app from an older main process, or with a page off github.com", () => {
    expect(parseUpdateView({ ...base, newApp: undefined })?.newApp).toBeNull();
    expect(parseUpdateView({ ...base, newApp: { ...newApp, url: "https://evil.example/x" } })?.newApp).toBeNull();
  });

  it("keeps an error only with the error state, and drops a release page off github.com", () => {
    expect(parseUpdateView({ ...base, error: "x" })?.error).toBeNull();
    expect(parseUpdateView({ ...base, status: "error", error: "offline" })?.error).toBe("offline");
    expect(parseUpdateView({ ...base, newer: { ...newer, url: "https://evil.example/x" } })?.newer).toBeNull();
  });

  it.each([
    ["nothing", null],
    ["an unknown status", { ...base, status: "sleeping" }],
    ["an unknown install kind", { ...base, how: "zip" }],
    ["a version that isn't one", { ...base, version: "latest" }],
  ])("refuses %s", (_name, raw) => expect(parseUpdateView(raw)).toBeNull());
});
