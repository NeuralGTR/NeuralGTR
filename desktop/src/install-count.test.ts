import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Contracts of counting this copy (install-count.ts, docs/product/analytics.md#app-installs); only Electron is stood in for. */

const electron = vi.hoisted(() => ({
  handlers: new Map<string, (e: unknown, arg: unknown) => unknown>(),
  userData: "",
  version: "0.2.0",
  sent: [] as { url: string; init: RequestInit }[],
  status: 204,
}));
vi.mock("./app-host/system", () => ({
  app: { getPath: () => electron.userData, getVersion: () => electron.version },
  ipcMain: { handle: (channel: string, fn: (e: unknown, arg: unknown) => unknown) => electron.handlers.set(channel, fn) },
  net: {
    fetch: async (url: string, init: RequestInit) => {
      electron.sent.push({ url, init });
      return new Response(null, { status: electron.status });
    },
  },
}));

const { installCounting } = await import("./install-count");

const URL_ = "https://neuralgtr.com/updates/desktop/darwin-arm64/count";
const HOUR = 3_600_000;
const invoke = (channel: string, arg?: unknown, from = "neuralgtr://app/app") => electron.handlers.get(channel)!({ senderFrame: { url: from } }, arg);
const bodies = () => electron.sent.map((s) => JSON.parse(String(s.init.body)) as unknown);
const after = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  // The real time now: the data folder is made for real, and its age decides whether the app was here before.
  vi.useFakeTimers({ now: Date.now() });
  electron.userData = mkdtempSync(path.join(os.tmpdir(), "ngtr-count-"));
  electron.version = "0.2.0";
  electron.sent = [];
  electron.status = 204;
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(electron.userData, { recursive: true, force: true });
});

describe("counting this copy", () => {
  it("reports a new install once, then once a day with the days since, and an update from the version before", async () => {
    installCounting(URL_);
    await after(11_000);
    expect(electron.sent[0].url).toBe(URL_);
    expect(bodies()).toEqual([{ version: "0.2.0", gap: -1, from: null }]);
    await after(72 * HOUR);
    expect(bodies().slice(1)).toEqual(Array(3).fill({ version: "0.2.0", gap: 1, from: null }));
    electron.version = "0.3.0";
    await after(4 * HOUR);
    expect(bodies().at(-1)).toMatchObject({ version: "0.3.0", from: "0.2.0" });
  });

  it("keeps trying until the server took it, still as a new install", async () => {
    electron.status = 503;
    installCounting(URL_);
    await after(5 * HOUR);
    expect(bodies()).toHaveLength(2);
    electron.status = 204;
    await after(4 * HOUR);
    expect(bodies()).toHaveLength(3);
    expect(new Set(bodies().map((b) => (b as { gap: number }).gap))).toEqual(new Set([-1]));
  });

  it("sends nothing once turned off in Settings, and starts again when turned back on", async () => {
    installCounting(URL_);
    expect(invoke("counting:get")).toEqual({ ok: true, value: true });
    expect(invoke("counting:set", { on: false })).toEqual({ ok: true, value: false });
    await after(48 * HOUR);
    expect(electron.sent).toEqual([]);
    invoke("counting:set", { on: true });
    await after(4 * HOUR);
    expect(electron.sent).toHaveLength(1);
  });

  it("never sends without an update feed, while the switch still works", async () => {
    installCounting(null);
    await after(48 * HOUR);
    expect(electron.sent).toEqual([]);
    expect(invoke("counting:set", { on: false })).toEqual({ ok: true, value: false });
  });

  it("refuses other pages and unclear answers", () => {
    installCounting(null);
    expect(() => invoke("counting:set", { on: false }, "https://example.com/")).toThrow();
    expect(() => invoke("counting:get", undefined, "https://example.com/")).toThrow();
    expect(invoke("counting:set", { on: "no" })).toMatchObject({ ok: false });
    expect(invoke("counting:get")).toEqual({ ok: true, value: true });
  });

  it("keeps a no from the app it follows, and lets the user say yes again here", async () => {
    const before = path.join(electron.userData, "NeuralGTR");
    mkdirSync(before);
    writeFileSync(path.join(before, "install-count.json"), JSON.stringify({ last: { day: 1, version: "0.1.2" }, off: true, used: false }));
    installCounting(URL_, path.join(electron.userData, "NeuralGTR Desktop"));
    expect(invoke("counting:get")).toEqual({ ok: true, value: false });
    await after(48 * HOUR);
    expect(electron.sent).toEqual([]);
    invoke("counting:set", { on: true });
    installCounting(URL_, path.join(electron.userData, "NeuralGTR Desktop"));
    expect(invoke("counting:get")).toEqual({ ok: true, value: true });
  });

  it("starts over from a damaged file instead of failing", async () => {
    writeFileSync(path.join(electron.userData, "install-count.json"), "{");
    installCounting(URL_);
    await after(11_000);
    expect(bodies()).toHaveLength(1);
    expect(JSON.parse(readFileSync(path.join(electron.userData, "install-count.json"), "utf8"))).toMatchObject({ last: { version: "0.2.0" }, off: false });
  });
});
