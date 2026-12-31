import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { POST } from "@/app/updates/desktop/[target]/count/route";
import { all, resetDatabaseForTests } from "@/lib/server/accounts/db";
import { resetRateLimitsForTests } from "@/lib/server/accounts/http";
import { createUser, startSession, userForSession } from "@/lib/server/accounts/store";
import RELEASES_REPLY from "@/test/fixtures/github/releases.json";

import { everInstalled, installsReport } from "./installs";

/** Contracts of counting installed copies (docs/product/analytics.md#app-installs), through the route the app calls. */

vi.mock("next/cache", () => ({ cacheLife: () => {}, cacheTag: () => {} }));

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 5, 20, 12);

const send = (body: unknown, opts: { target?: string; ip?: string; type?: string } = {}) =>
  POST(
    new Request("http://localhost:3000/updates/desktop/x/count", {
      method: "POST",
      headers: { "content-type": opts.type ?? "application/json", "x-forwarded-for": opts.ip ?? "203.0.113.7" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    { params: Promise.resolve({ target: opts.target ?? "darwin-arm64" }) },
  );
const rows = () => all<Record<string, unknown>>("SELECT * FROM install_counts ORDER BY day, version, gap");

beforeEach(async () => {
  await resetDatabaseForTests();
  resetRateLimitsForTests();
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  vi.stubGlobal("fetch", async () => Response.json(RELEASES_REPLY));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("POST /updates/desktop/<target>/count", () => {
  it("keeps one total for copies that say the same, and nothing that tells them apart", async () => {
    expect((await send({ version: "0.2.0", gap: -1 }, { ip: "203.0.113.7" })).status).toBe(204);
    expect((await send({ version: "0.2.0", gap: -1 }, { ip: "198.51.100.9" })).status).toBe(204);
    const stored = await rows();
    expect(stored).toEqual([{ day: Math.floor(NOW / DAY), platform: "darwin", arch: "arm64", version: "0.2.0", from_version: "", gap: -1, copies: 2 }]);
    expect(JSON.stringify(stored)).not.toMatch(/203\.0|198\.51/);
  });

  it("refuses versions we never released, unknown systems, other kinds of body and bad reports", async () => {
    expect((await send({ version: "9.9.9", gap: 1 })).status).toBe(404);
    expect((await send({ version: "0.2.0", gap: 1 }, { target: "beos-x64" })).status).toBe(404);
    expect((await send({ version: "0.2.0", gap: 1 }, { type: "text/plain" })).status).toBe(415);
    expect((await send("{")).status).toBe(400);
    expect((await send({ version: "0.2.0", gap: 99 })).status).toBe(400);
    expect((await send({ version: "0.2.0", gap: 1, pad: "x".repeat(600) })).status).toBe(413);
    expect(await rows()).toEqual([]);
  });

  it("stops one network from adding more than 60 an hour", async () => {
    const answers = [];
    for (let i = 0; i < 61; i++) answers.push((await send({ version: "0.2.0", gap: 1 })).status);
    expect(answers.filter((s) => s === 204)).toHaveLength(60);
    expect(answers.at(-1)).toBe(429);
    expect((await send({ version: "0.2.0", gap: 1 }, { ip: "198.51.100.9" })).status).toBe(204);
  });

  it("stores nothing when counting is off, and asks the app to try again when releases can't be read", async () => {
    vi.stubEnv("NEURALGTR_ANALYTICS", "off");
    expect((await send({ version: "0.2.0", gap: 1 })).status).toBe(204);
    vi.unstubAllEnvs();
    // The last list read counts for a day, so GitHub has to be out for longer.
    vi.setSystemTime(NOW + 2 * DAY);
    vi.stubGlobal("fetch", async () => new Response(null, { status: 500 }));
    expect((await send({ version: "0.2.0", gap: 1 })).status).toBe(503);
    expect(await rows()).toEqual([]);
  });
});

describe("everInstalled", () => {
  it("counts each copy once, at its first report, by system, and never its updates or later days", async () => {
    expect(await everInstalled()).toEqual({ mac: 0, windows: 0, linux: 0, total: 0, since: null });
    for (const target of ["darwin-arm64", "win32-x64", "win32-arm64", "linux-x64"]) await send({ version: "0.2.0", gap: -1 }, { target });
    vi.setSystemTime(NOW + 3 * DAY);
    await send({ version: "0.2.0", gap: 3 }, { target: "win32-x64" });
    await send({ version: "0.2.0", gap: 3, from: "0.1.0" }, { target: "linux-x64" });
    expect(await everInstalled()).toEqual({ mac: 1, windows: 2, linux: 1, total: 4, since: "2026-06-20" });
  });
});

describe("installsReport", () => {
  it("drops totals after 13 months", async () => {
    await send({ version: "0.1.0", gap: -1 });
    vi.setSystemTime(NOW + 400 * DAY);
    await send({ version: "0.2.0", gap: 30 });
    expect((await rows()).map((r) => r.version)).toEqual(["0.2.0"]);
  });

  it("says how many copies are in use, the version each is on now, and how many are new", async () => {
    vi.setSystemTime(NOW - 3 * DAY);
    await send({ version: "0.1.0", gap: -1 });
    await send({ version: "0.1.0", gap: 30 }, { target: "win32-x64" });
    vi.setSystemTime(NOW);
    await send({ version: "0.2.0", gap: 3, from: "0.1.0" });
    const r = await installsReport("7d");
    expect(r.now).toEqual({
      total: 2,
      versions: [{ version: "0.2.0", copies: 1 }, { version: "0.1.0", copies: 1 }],
      systems: expect.arrayContaining([{ platform: "darwin", arch: "arm64", copies: 1 }, { platform: "win32", arch: "x64", copies: 1 }]),
      installed: 1,
      updated: 1,
    });
    expect(r).toMatchObject({ before: 0, since: "2026-06-17", installedEver: 1 });
    expect(r.series.slice(-4).map((p) => p.copies)).toEqual([2, 0, 0, 1]);
    expect((await installsReport("today")).now.total).toBe(1);
  });

  it("lists signed-in devices by the version they are on after an update, and leaves browsers out", async () => {
    const client = { ip: "203.0.113.7", userAgent: "vitest" };
    const user = await createUser({ email: "a@example.com", name: "A" }, client);
    const app = await startSession(user, { ip: "203.0.113.7", userAgent: "NeuralGTR-Desktop/0.1.0 (Windows)" }, "password");
    const browser = await startSession(user, { ip: "203.0.113.7", userAgent: "Mozilla/5.0 Firefox/131.0" }, "password");
    vi.setSystemTime(NOW + 10 * 60_000);
    await userForSession(app, { ip: "203.0.113.7", userAgent: "NeuralGTR-Desktop/0.2.0 (Windows)" });
    // A session made in a browser keeps its name whatever presents it.
    await userForSession(browser, { ip: "203.0.113.7", userAgent: "NeuralGTR-Desktop/0.2.0 (Windows)" });
    expect((await installsReport("7d")).devices).toEqual([{ app: "desktop", version: "0.2.0", devices: 1 }]);
  });
});
