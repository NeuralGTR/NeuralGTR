import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BOOT_MS, SCALEDOWN_MS } from "@/lib/accounts/hosting-budget";

import { resetDatabaseForTests } from "./accounts/db";
import { gpuMonthMs, recordGpu } from "./accounts/allowance";

// The hosting budget (docs/operations/hosting.md#the-hosting-budget) through the one path every hosted-model request
// takes (models.ts chatCompletions), with a server billed by awake time and the real database.

const SERVER = "https://ws--test-gpu.modal.run";

async function models() {
  vi.resetModules();
  vi.stubEnv("NEURALGTR_API_URLS", `${SERVER}#m`);
  return import("./models");
}

const sent: string[] = [];
beforeEach(async () => {
  await resetDatabaseForTests();
  sent.length = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      sent.push(String(url));
      return new Response("data: {}\n\ndata: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const settle = () => new Promise((r) => setTimeout(r, 20));

describe("the hosting budget", () => {
  it("counts a reply's GPU time from its start to its idle tail, once the stream is read", async () => {
    const { chatCompletions } = await models();
    const res = await chatCompletions({ model: "m", stream: true }, new AbortController().signal);
    expect(res.status).toBe(200);
    await res.text();
    await settle();
    const ms = await gpuMonthMs();
    expect(ms).toBeGreaterThanOrEqual(BOOT_MS + SCALEDOWN_MS);
    expect(ms).toBeLessThan(BOOT_MS + SCALEDOWN_MS + 5_000);
  });

  it("refuses with the site's monthly message, without calling the server, once the month's budget is used", async () => {
    vi.stubEnv("NEURALGTR_HOSTING_BUDGET_USD", "1");
    const { chatCompletions, wakeModel } = await models();
    // $1 at $1.30 an hour is about 46 minutes of GPU time.
    await recordGpu(46 * 60_000);
    const res = await chatCompletions({ model: "m" }, new AbortController().signal);
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ limit: true, allowance: "site" });
    await wakeModel("m");
    expect(sent).toEqual([]);
  });

  it("lets requests through again with the cap off, and never counts servers that aren't billed by time", async () => {
    vi.stubEnv("NEURALGTR_HOSTING_BUDGET_USD", "off");
    await recordGpu(1000 * 60 * 60_000);
    const { chatCompletions } = await models();
    expect((await chatCompletions({ model: "m" }, new AbortController().signal)).status).toBe(200);

    vi.stubEnv("NEURALGTR_HOSTING_BUDGET_USD", "0");
    vi.resetModules();
    vi.stubEnv("NEURALGTR_API_URLS", "http://127.0.0.1:8090#m");
    const own = await import("./models");
    const before = await gpuMonthMs();
    expect((await own.chatCompletions({ model: "m" }, new AbortController().signal)).status).toBe(200);
    await settle();
    expect(await gpuMonthMs()).toBe(before);
  });
});
