import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

/** Contracts of keeping the recommended local models current (docs/product/local-models.md#the-recommended-list); only Electron and the server are stood in for. */

const electron = vi.hoisted(() => ({ userData: "", shown: [] as { title: string; body: string; click: () => void }[] }));
vi.mock("./app-host/system", () => ({
  app: { getPath: () => electron.userData, getVersion: () => "0.2.0", getPreferredSystemLanguages: () => ["en-US"] },
  Notification: class {
    static isSupported = () => true;
    private click = () => {};
    constructor(private readonly o: { title: string; body: string }) {}
    on(_event: "click", fn: () => void) {
      this.click = fn;
    }
    show() {
      electron.shown.push({ ...this.o, click: this.click });
    }
  },
}));

import { BUNDLED_CATALOG } from "@/lib/models/local-catalog";

const FEED = "https://neuralgtr.com/updates/desktop";
const NEW = { repo: "someone/Better-GGUF", name: "Better", rank: 9_999, sizes: { Q4_K_M: 3 }, added: "2099-01-01" };
const HOUR = 3_600_000;
let asked: { url: string; init?: RequestInit }[] = [];
let answer: unknown;

/** A start of the app: what it read before is read from the disk again. */
async function start(feed: string | null, opened = vi.fn(), changed = vi.fn()) {
  vi.resetModules();
  const { currentCatalog, watchCatalog } = await import("./local-catalog");
  watchCatalog({ feed, changed, better: async () => NEW, open: opened });
  return { currentCatalog, opened, changed };
}

beforeEach(() => {
  vi.useFakeTimers({ now: Date.now() });
  electron.userData = mkdtempSync(path.join(os.tmpdir(), "ngtr-catalog-"));
  electron.shown = [];
  asked = [];
  answer = { updated: "2099-01-01", models: [...BUNDLED_CATALOG.models, NEW] };
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    asked.push({ url, init });
    return Response.json(answer);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  rmSync(electron.userData, { recursive: true, force: true });
});

it("takes a newer list from beside the feed, says once that a better model is there, and keeps both", async () => {
  const first = await start(FEED);
  await vi.advanceTimersByTimeAsync(31_000);
  // The same address for everyone: nothing about the computer, the app or the user.
  expect(asked.map((a) => a.url)).toEqual([`${FEED}/local-models.json`]);
  expect(asked[0].init?.body ?? asked[0].init?.headers).toBeUndefined();
  expect(first.currentCatalog().models.at(-1)).toEqual(NEW);
  expect(first.changed).toHaveBeenCalledOnce();
  expect(electron.shown.map((n) => n.body)).toEqual([expect.stringContaining("Better")]);
  electron.shown[0].click();
  expect(first.opened).toHaveBeenCalledOnce();

  // Once a day at most, also after a restart, and no second notice.
  const second = await start(FEED);
  await vi.advanceTimersByTimeAsync(12 * HOUR);
  expect(asked).toHaveLength(1);
  expect(second.currentCatalog().models.at(-1)).toEqual(NEW);
  await vi.advanceTimersByTimeAsync(18 * HOUR);
  expect(asked.length).toBeGreaterThan(1);
  expect(electron.shown).toHaveLength(1);
});

it("keeps the list it came with when there is no feed, or the answer isn't a list", async () => {
  const none = await start(null);
  await vi.advanceTimersByTimeAsync(31_000);
  expect(asked).toEqual([]);
  expect(none.currentCatalog()).toEqual(BUNDLED_CATALOG);

  rmSync(path.join(electron.userData, "local-catalog.json"), { force: true });
  answer = { updated: "2099-01-01", models: [{ repo: "../etc", name: "x" }] };
  const bad = await start(FEED);
  await vi.advanceTimersByTimeAsync(31_000);
  expect(asked).toHaveLength(1);
  expect(bad.currentCatalog()).toEqual(BUNDLED_CATALOG);
  expect(electron.shown).toEqual([]);
});
