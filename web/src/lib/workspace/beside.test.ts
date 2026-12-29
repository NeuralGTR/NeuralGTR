import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import type { ModelInfo } from "@/lib/chat/api-client";
import { startLocale } from "@/lib/i18n/core";
import { deviceConnections } from "@/lib/models/device-providers";
import { normalizeConnection } from "@/lib/models/providers";
import type { Schedule } from "@/lib/schedules/schedules";
import type { SchedulesState } from "@/lib/schedules/schedules-machine";

import { canvasView, quickInstruction, schedulesView } from "./beside";

process.env.TZ = "UTC";
const daily: Schedule = {
  id: "s1",
  chatId: "c1",
  title: "Morning news",
  prompt: "The main news",
  model: "small-model",
  search: true,
  cadence: { kind: "daily", hour: 8 },
  tz: "Europe/Lisbon",
  paused: false,
  nextRunAt: Date.UTC(2026, 0, 2, 8),
  lastError: "",
  createdAt: 1,
};
const paused: Schedule = { ...daily, id: "s2", cadence: { kind: "weekly", hour: 9, weekday: 1 }, paused: true, nextRunAt: null, lastError: "The model isn't there any more." };
const models = [
  { id: "small-model" },
  { id: "deep", research: true },
  { id: "ext:here:m", provider: { id: "here", kind: "custom", label: "Mine" } },
] as ModelInfo[];
const ready: SchedulesState = { status: "ready", attempt: 1, schedules: [daily, paused], limits: { schedules: 10, runsPerDay: 24 } };

describe("scheduled chats for a native client", () => {
  afterEach(async () => {
    await startLocale("en");
    vi.unstubAllGlobals();
  });

  it("says how often and when next in the user's language", async () => {
    const view = schedulesView(ready, models);
    expect(view.schedules.map((s) => [s.often, s.next])).toEqual([["Every day at 08:00", expect.stringContaining("Jan 2")], ["Every Monday at 09:00", null]]);
    await startLocale("de");
    expect(schedulesView(ready, models).schedules[1].often).toContain("Montag");
    await startLocale("en");
    const failed = schedulesView({ ...ready, status: "failed", error: "The service isn't answering." }, models);
    const canvas = canvasView({ title: "Tide table", language: "python", content: "print(1)", versions: ["", "print(0)"], open: true });
    const rows = { off: schedulesView({ status: "off", attempt: 0 }, models), loading: schedulesView({ status: "loading", attempt: 1 }, models), ready: view, failed, canvas };
    await expect(`${JSON.stringify(rows, null, 1)}\n`).toMatchFileSnapshot(path.resolve(import.meta.dirname, "../../../../app/fixtures/beside.json"));
  });

  it("offers only models the account's server can reach", () => {
    const mine = normalizeConnection({ kind: "custom", label: "Mine", baseUrl: "https://models.example/v1", models: [{ id: "m" }] }, { requireKey: false });
    vi.stubGlobal("window", { localStorage: { getItem: (key: string) => (key.includes("providers") ? JSON.stringify([mine]) : null) } });
    expect(deviceConnections().map((c) => c.id)).toEqual([mine.id]);
    const [ours, , theirs] = models;
    const here = { ...theirs, provider: { ...theirs.provider!, id: mine.id } };
    expect(schedulesView(ready, [ours, here]).models).toEqual(["small-model"]);
  });
});

describe("the canvas for a native client", () => {
  it("offers the edits of its kind only", () => {
    expect(quickInstruction({ language: "markdown" }, "shorter")).toContain("half as long");
    expect(quickInstruction({ language: "rust" }, "shorter")).toBeUndefined();
    expect(canvasView({ title: "", language: "rust", content: "", versions: [], open: true })).toMatchObject({ versions: 0, quick: ["bugs", "comments", "logs", "cleanUp"] });
  });
});
