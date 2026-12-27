import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Contracts of Settings → About's update calls (updates.ts, docs/product/desktop.md#updates): the raw messages the page
 * sends through the real handlers and their sender check. Only Electron is stood in for, and the build's feed address
 * (build-info.json, which a packaged build has beside the code).
 */

const electron = vi.hoisted(() => ({
  handlers: new Map<string, (e: unknown, arg?: unknown) => unknown>(),
  userData: "",
  feed: null as string | null,
  latest: null as unknown,
  notes: null as unknown,
  fetched: [] as string[],
  fetchFails: false,
  dialogs: [] as string[],
  details: [] as string[],
  squirrel: 0,
  sent: [] as { channel: string; data: unknown }[],
  title: "",
}));

vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  const readFileSync = ((file: string, ...rest: unknown[]) =>
    String(file).endsWith("build-info.json") ? JSON.stringify({ updateFeed: electron.feed }) : (fs.readFileSync as (...a: unknown[]) => unknown)(file, ...rest)) as typeof fs.readFileSync;
  return { ...fs, default: { ...fs, readFileSync }, readFileSync };
});

vi.mock("electron", () => ({
  app: {
    isPackaged: true,
    runningUnderARM64Translation: false,
    getVersion: () => "0.3.0",
    getPath: () => electron.userData,
    getPreferredSystemLanguages: () => ["en"],
    relaunch: () => {},
    quit: () => {},
  },
  autoUpdater: { on: () => {}, setFeedURL: () => {}, checkForUpdates: () => void electron.squirrel++, quitAndInstall: () => {} },
  BrowserWindow: {
    getAllWindows: () => [
      { setTitle: (t: string) => (electron.title = t), webContents: { getURL: () => "neuralgtr://app/app", getTitle: () => "Code · NeuralGTR", send: (channel: string, data: unknown) => electron.sent.push({ channel, data }) } },
    ],
  },
  dialog: {
    showMessageBox: async (o: { message: string; detail?: string }) => (electron.dialogs.push(o.message), electron.details.push(o.detail ?? ""), { response: 1 }),
    showErrorBox: (title: string) => electron.dialogs.push(title),
  },
  ipcMain: { handle: (channel: string, fn: (e: unknown, arg?: unknown) => unknown) => electron.handlers.set(channel, fn) },
  net: {
    fetch: async (url: string) => {
      electron.fetched.push(url);
      if (electron.fetchFails) throw new Error("offline");
      return new Response(JSON.stringify(url.includes("/notes.json") ? electron.notes : electron.latest), { status: 200 });
    },
  },
  shell: { openExternal: async () => {} },
}));

const RELEASE = { version: "0.4.0", name: "NeuralGTR 0.4.0", url: "https://github.com/o/r/releases/tag/v0.4.0", date: "2026-12-01" };
const PAGE = "neuralgtr://app/app";
const invoke = (channel: string, from = PAGE) => electron.handlers.get(channel)!({ senderFrame: { url: from } });
const platform = Object.getOwnPropertyDescriptor(process, "platform")!;

async function start(feed: string | null) {
  electron.feed = feed;
  vi.resetModules();
  const updates = await import("./updates");
  updates.installUpdates();
  return updates;
}

beforeEach(() => {
  // The Linux driver: it reads latest.json itself, so a check runs end to end here on any system.
  Object.defineProperty(process, "platform", { value: "linux" });
  vi.stubEnv("APPIMAGE", "");
  vi.stubEnv("SNAP", "");
  vi.stubEnv("FLATPAK_ID", "");
  vi.useFakeTimers();
  electron.userData = mkdtempSync(path.join(os.tmpdir(), "ngtr-updates-"));
  electron.handlers.clear();
  electron.latest = RELEASE;
  electron.fetchFails = false;
  electron.notes = null;
  electron.fetched = [];
  electron.dialogs = [];
  electron.details = [];
  electron.squirrel = 0;
  electron.sent = [];
});
afterEach(() => {
  Object.defineProperty(process, "platform", platform);
  vi.unstubAllEnvs();
  vi.useRealTimers();
  rmSync(electron.userData, { recursive: true, force: true });
});

describe("Settings → About's update calls", () => {
  it("say a build without a feed is off, and refuse a check there", async () => {
    await start(null);
    expect(invoke("updates:status")).toEqual({ ok: true, value: { version: "0.3.0", status: "off", error: null, checkedAt: null, newer: null, how: "auto", newApp: null } });
    expect(invoke("updates:check")).toMatchObject({ ok: false });
    expect(invoke("updates:restart")).toMatchObject({ ok: false });
  });

  it("refuse every other page", async () => {
    await start("https://neuralgtr.com/updates/desktop");
    for (const channel of ["updates:status", "updates:check", "updates:restart"]) expect(() => invoke(channel, "https://example.com/")).toThrow();
  });

  it("run a check that shows its outcome in the page, never in a dialog, and tell every window", async () => {
    await start("https://neuralgtr.com/updates/desktop");
    expect(invoke("updates:check")).toMatchObject({ ok: true, value: { status: "checking" } });
    await vi.waitFor(() => expect(invoke("updates:status")).toMatchObject({ value: { status: "idle" } }));
    expect(invoke("updates:status")).toMatchObject({
      value: { status: "idle", how: "package", newer: { version: "0.4.0", url: "https://github.com/o/r/releases/tag/v0.4.0" } },
    });
    expect((invoke("updates:status") as { value: { checkedAt: unknown } }).value.checkedAt).toEqual(expect.any(Number));
    expect(electron.dialogs).toEqual([]);
    expect(electron.sent.map((s) => s.channel)).toContain("updates:changed");
    // Nothing was downloaded, so there is nothing to restart into.
    expect(invoke("updates:restart")).toMatchObject({ ok: false });
  });

  it("keep a failed check's reason for the page", async () => {
    electron.fetchFails = true;
    await start("https://neuralgtr.com/updates/desktop");
    invoke("updates:check");
    await vi.waitFor(() => expect(invoke("updates:status")).toMatchObject({ value: { status: "error", error: "offline" } }));
    expect(electron.dialogs).toEqual([]);
  });

  it("leave the menu's check answering in dialogs", async () => {
    electron.latest = { ...RELEASE, version: "0.3.0" };
    const updates = await start("https://neuralgtr.com/updates/desktop");
    updates.checkForUpdatesNow();
    await vi.waitFor(() => expect(electron.dialogs).toEqual(["NeuralGTR is up to date."]));
    expect(invoke("updates:status")).toMatchObject({ value: { status: "idle", newer: null } });
  });
});

describe("the new NeuralGTR", () => {
  const FEED = "https://neuralgtr.com/updates/desktop";
  const NATIVE = { version: "0.9.0", url: "https://github.com/NeuralGTR/NeuralGTR/releases/tag/v0.9.0" };
  const newApp = () => (invoke("updates:status") as { value: { newApp: unknown } }).value.newApp;
  const asked = () => electron.fetched.filter((url) => url.includes("/latest.json")).length;
  const check = async () => {
    const n = asked();
    invoke("updates:check");
    await vi.waitFor(() => expect(invoke("updates:status")).toMatchObject({ value: { status: expect.stringMatching(/idle|error/) } }));
    return asked() - n;
  };
  /** What the handover says once all was given (handover/install.ts). */
  const gave = async () => (await import("./new-app")).moving();

  it.each([
    ["there is no release of it", { ...RELEASE, version: "0.3.0" }],
    ["this app has an update to take first", { ...RELEASE, native: NATIVE }],
    ["the address isn't a release's", { ...RELEASE, version: "0.3.0", native: { ...NATIVE, url: "https://example.com/" } }],
    ["the address is another repository's", { ...RELEASE, version: "0.3.0", native: { ...NATIVE, url: "https://github.com/o/r/releases/tag/v0.9.0" } }],
    ["the address is another version's", { ...RELEASE, version: "0.3.0", native: { ...NATIVE, url: NATIVE.url.replace("0.9.0", "0.8.0") } }],
    ["the address is a file's", { ...RELEASE, version: "0.3.0", native: { ...NATIVE, url: "https://github.com/NeuralGTR/NeuralGTR/releases/download/v0.9.0/a.zip" } }],
    ["it has no version", { ...RELEASE, version: "0.3.0", native: { url: NATIVE.url } }],
  ])("isn't named while %s", async (_why, latest) => {
    electron.latest = latest;
    await start(FEED);
    await check();
    expect(newApp()).toBeNull();
    expect(electron.title).toBe("Code · NeuralGTR");
  });

  it("is named to the newest version of this app, also at a start without a network, until the feed takes it back", async () => {
    electron.latest = { ...RELEASE, version: "0.3.0", native: NATIVE };
    await start(FEED);
    await check();
    expect(newApp()).toEqual({ ...NATIVE, moved: false });
    expect(electron.title).toBe("Code · NeuralGTR (earlier version)");

    electron.fetchFails = true;
    await start(FEED);
    expect(newApp()).toEqual({ ...NATIVE, moved: false });

    electron.fetchFails = false;
    electron.latest = { ...RELEASE, version: "0.3.0" };
    await check();
    expect(newApp()).toBeNull();
    expect(electron.title).toBe("Code · NeuralGTR");
  });

  it("keeps its plain name on a Mac, where the new app takes its place", async () => {
    electron.latest = { ...RELEASE, version: "0.3.0", native: NATIVE };
    await start(FEED);
    await check();
    Object.defineProperty(process, "platform", { value: "darwin" });
    expect((await import("./new-app")).windowTitle("NeuralGTR")).toBe("NeuralGTR");
  });

  it("starts no check while the user's data is copied, and the one that was due after it", async () => {
    electron.latest = { ...RELEASE, version: "0.3.0", native: NATIVE };
    const updates = await start(FEED);
    await check();
    for (const moves of [false, true]) {
      const n = asked();
      updates.holdUpdates(true);
      expect(await check()).toBe(0);
      expect(updates.updating()).toBe(false);
      if (moves) await gave();
      updates.holdUpdates(false);
      await vi.waitFor(() => expect(asked() - n).toBe(1));
      await vi.waitFor(() => expect(updates.updating()).toBe(false));
    }
  });

  it("installs nothing once the user moved, and says once when a newer version of this app is out, also after a restart", async () => {
    vi.stubEnv("APPIMAGE", path.join(electron.userData, "NeuralGTR.AppImage"));
    const newest = { ...RELEASE, date: "2020-01-01", native: NATIVE, appimage: "https://github.com/o/r/releases/download/v0.4.0/a.AppImage", sums: "https://github.com/o/r/releases/download/v0.4.0/SHA256SUMS.txt" };
    electron.latest = { ...RELEASE, version: "0.3.0", native: NATIVE };
    let updates = await start(FEED);
    await gave();
    // Nothing is known of a new app yet, so there is nothing to have moved to.
    expect(newApp()).toBeNull();
    await check();
    await gave();
    expect(newApp()).toEqual({ ...NATIVE, moved: true });
    updates.checkForUpdatesNow();
    await vi.waitFor(() => expect(electron.dialogs).toEqual(["You moved to the new NeuralGTR"]));

    electron.latest = newest;
    for (const again of [false, true]) {
      if (again) updates = await start(FEED);
      electron.dialogs = [];
      await vi.advanceTimersByTimeAsync(9 * 60 * 60 * 1000);
      expect(electron.dialogs).toEqual(["Version 0.4.0 of the earlier NeuralGTR is out"]);
      updates.checkForUpdatesNow();
      await vi.waitFor(() => expect(electron.dialogs).toHaveLength(2));
      // Settings shows it itself.
      await check();
      expect(electron.dialogs).toHaveLength(2);
      expect(invoke("updates:status")).toMatchObject({ value: { status: "idle", newer: { version: "0.4.0" }, newApp: { moved: true } } });
    }
    // A feed without the new app doesn't bring the updates back.
    electron.latest = { ...newest, native: undefined };
    await check();
    expect(newApp()).toEqual({ ...NATIVE, moved: true });
    expect(electron.fetched.filter((url) => url.startsWith("https://github.com/"))).toEqual([]);
  });

  it.each(["darwin", "win32"])("never asks Squirrel once the user moved, on %s", async (system) => {
    Object.defineProperty(process, "platform", { value: system });
    electron.latest = { ...RELEASE, version: "0.3.0", native: NATIVE };
    await start(FEED);
    invoke("updates:check");
    await vi.waitFor(() => expect(newApp()).not.toBeNull());
    expect(electron.squirrel).toBe(1);
    await gave();
    await start(FEED);
    electron.latest = { ...RELEASE, date: "2020-01-01", native: NATIVE };
    await vi.advanceTimersByTimeAsync(5 * 60 * 60 * 1000);
    expect([electron.squirrel, electron.dialogs]).toEqual([1, ["Version 0.4.0 of the earlier NeuralGTR is out"]]);
    expect(electron.details[0].includes("Downloads folder")).toBe(system === "darwin");
  });

  it("leaves it to the system's own updates where they still install this app", async () => {
    vi.stubEnv("SNAP", "/snap/neuralgtr/1");
    vi.stubEnv("SNAP_REVISION", "1");
    electron.latest = { ...RELEASE, version: "0.3.0", native: NATIVE };
    await start(FEED);
    await check();
    await gave();
    electron.latest = { ...RELEASE, date: "2020-01-01", native: NATIVE };
    await vi.advanceTimersByTimeAsync(5 * 60 * 60 * 1000);
    expect(electron.dialogs).toEqual([]);
  });
});

describe("what's new after an update", () => {
  const FEED = "https://neuralgtr.com/updates/desktop";
  const rel = (version: string) => ({ version, name: `NeuralGTR ${version}`, date: "2026-12-01", url: `https://github.com/o/r/releases/tag/v${version}`, notes: "- New" });
  const FEED_NOTES = { version: "0.3.0", releases: [rel("0.3.0"), rel("0.2.2"), rel("0.2.1"), rel("0.2.0")] };
  const ask = (from = PAGE) => electron.handlers.get("updates:whats-new")!({ senderFrame: { url: from } }) as Promise<unknown>;
  const seen = () => JSON.parse(readFileSync(path.join(electron.userData, "whats-new.json"), "utf8"));

  it("a fresh install records its version and shows nothing", async () => {
    await start(FEED);
    expect(seen()).toEqual({ seen: "0.3.0" });
    expect(await ask()).toEqual({ ok: true, value: null });
    expect(electron.fetched).toEqual([]);
  });

  it("after an update: the notes since the version seen, until the dialog is closed", async () => {
    writeFileSync(path.join(electron.userData, "whats-new.json"), JSON.stringify({ seen: "0.2.1" }));
    electron.notes = FEED_NOTES;
    await start(FEED);
    expect(await ask()).toEqual({ ok: true, value: { version: "0.3.0", releases: [rel("0.3.0"), rel("0.2.2")] } });
    // Only the running version is sent; the one seen before stays on the computer.
    expect(electron.fetched).toEqual([`${FEED}/linux-${process.arch}/notes.json?v=0.3.0`]);
    expect(invoke("updates:whats-new-seen")).toEqual({ ok: true, value: null });
    expect(seen()).toEqual({ seen: "0.3.0" });
    expect(await ask()).toEqual({ ok: true, value: null });
  });

  it("a copy updated from a version without the dialog gets this version's notes", async () => {
    writeFileSync(path.join(electron.userData, "update-group.json"), JSON.stringify({ group: 2 }));
    electron.notes = FEED_NOTES;
    await start(FEED);
    expect(await ask()).toEqual({ ok: true, value: { version: "0.3.0", releases: [rel("0.3.0")] } });
    expect(electron.fetched).toEqual([`${FEED}/linux-${process.arch}/notes.json?v=0.3.0`]);
  });

  it("offline: nothing now, asked again next launch", async () => {
    writeFileSync(path.join(electron.userData, "whats-new.json"), JSON.stringify({ seen: "0.2.1" }));
    electron.fetchFails = true;
    await start(FEED);
    expect(await ask()).toEqual({ ok: true, value: null });
    expect(seen()).toEqual({ seen: "0.2.1" });
  });

  it("refuses every other page", async () => {
    await start(FEED);
    await expect(ask("https://example.com/")).rejects.toThrow();
    expect(() => invoke("updates:whats-new-seen", "https://example.com/")).toThrow();
  });
});
