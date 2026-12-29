import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { describeCadence, nextRun, parseScheduleInput, type ScheduleInput } from "@/lib/schedules/schedules";

import { all, resetDatabaseForTests } from "../accounts/db";
import { resetRateLimitsForTests } from "../accounts/http";
import { AccountError, createUser, type UserRow } from "../accounts/store";
import { saveAccountSearch } from "../providers/search-store";
import { resetKeyForTests } from "../sharing/crypto";
import { resetSyncKeysForTests } from "../sync/store";

import { runDue } from "./runner";
import {
  claimDue,
  createSchedule,
  deleteSchedule,
  listSchedules,
  MAX_SCHEDULES,
  RUNS_PER_DAY,
  runSoon,
  runsSince,
  setPaused,
} from "./store";

const client = { ip: "127.0.0.1", userAgent: "vitest" };
const PW = "correct horse battery";
let ana: UserRow;
let bo: UserRow;

const HOUR = 3_600_000;
const input = (over: Partial<ScheduleInput> = {}): ScheduleInput => ({
  chatId: "chat-0001",
  title: "Morning news",
  prompt: "my secret morning briefing on solar stocks",
  model: "gtr-test",
  search: false,
  cadence: { kind: "daily", hour: 8 },
  tz: "UTC",
  ...over,
});

/** Our model server, stubbed at fetch: lists `gtr-test` and answers every chat with `reply`. */
function stubModel(reply = "Here is today's briefing.") {
  const asked: {
    model: string;
    messages: { role: string; content: string }[];
  }[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (String(url).endsWith("/v1/models")) return Response.json({ data: [{ id: "gtr-test" }] });
    asked.push(JSON.parse(String(init?.body)));
    return Response.json({
      choices: [{ message: { content: reply } }],
      usage: { prompt_tokens: 10, completion_tokens: 5 },
    });
  });
  return asked;
}

async function statusOf(fn: () => unknown): Promise<number> {
  try {
    await fn();
  } catch (e) {
    if (e instanceof AccountError) return e.status;
    throw e;
  }
  return 200;
}

beforeEach(async () => {
  vi.stubEnv("NEURALGTR_SCHEDULED_CHATS", "on");
  await resetDatabaseForTests();
  resetRateLimitsForTests();
  resetKeyForTests();
  resetSyncKeysForTests();
  ana = await createUser({ email: "ana@x.io", name: "Ana", password: PW }, client);
  bo = await createUser({ email: "bo@x.io", name: "Bo", password: PW }, client);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("cadence", () => {
  const at = Date.UTC(2026, 10, 26, 9, 30); // Thursday 09:30 UTC

  it("finds the next whole local hour that matches", () => {
    expect(nextRun({ kind: "daily", hour: 8 }, "UTC", at)).toBe(Date.UTC(2026, 10, 27, 8));
    expect(nextRun({ kind: "daily", hour: 10 }, "UTC", at)).toBe(Date.UTC(2026, 10, 26, 10));
    // Friday 08:00, then (after it) Monday 08:00.
    expect(nextRun({ kind: "weekdays", hour: 8 }, "UTC", at)).toBe(Date.UTC(2026, 10, 27, 8));
    expect(nextRun({ kind: "weekdays", hour: 8 }, "UTC", Date.UTC(2026, 10, 27, 8))).toBe(Date.UTC(2026, 10, 30, 8));
    expect(nextRun({ kind: "weekly", hour: 7, weekday: 0 }, "UTC", at)).toBe(Date.UTC(2026, 10, 29, 7));
    expect(nextRun({ kind: "hours", every: 6 }, "UTC", at)).toBe(Date.UTC(2026, 10, 26, 12));
  });

  it("uses the user's zone, half-hour offsets included", () => {
    // 08:00 in Kolkata (UTC+5:30) is 02:30 UTC.
    expect(nextRun({ kind: "daily", hour: 8 }, "Asia/Kolkata", at)).toBe(Date.UTC(2026, 10, 27, 2, 30));
    // 08:00 in New York (UTC-5 in November) is 13:00 UTC, still to come today.
    expect(nextRun({ kind: "daily", hour: 8 }, "America/New_York", at)).toBe(Date.UTC(2026, 10, 26, 13));
  });

  it("refuses what isn't a schedule, the minimum interval included", () => {
    expect(parseScheduleInput({ ...input(), cadence: { kind: "hours", every: 0 } })).toBe("Choose when it runs.");
    expect(parseScheduleInput({ ...input(), cadence: { kind: "daily", hour: 24 } })).toBe("Choose when it runs.");
    expect(parseScheduleInput({ ...input(), tz: "Mars/Olympus" })).toBe("Unknown time zone.");
    expect(parseScheduleInput({ ...input(), prompt: "  " })).toBe("Write what to ask.");
    expect(parseScheduleInput(input())).toEqual(input());
    expect(describeCadence({ kind: "weekly", hour: 7, weekday: 1 })).toBe("Every Monday at 07:00");
  });
});

describe("scheduled chats store", () => {
  it("keeps the prompt encrypted and each schedule to its owner", async () => {
    stubModel();
    const s = await createSchedule(ana.id, input());
    const raw = JSON.stringify(await all("SELECT * FROM schedules"));
    expect(raw).not.toContain("secret morning briefing");
    expect((await listSchedules(ana.id)).map((x) => x.prompt)).toEqual([input().prompt]);
    expect(await listSchedules(bo.id)).toEqual([]);
    expect(await statusOf(() => setPaused(bo.id, s.id, true))).toBe(404);
    expect(await statusOf(() => deleteSchedule(bo.id, s.id))).toBe(404);
  });

  it("refuses a model the server doesn't have, or a browser-only key", async () => {
    stubModel();
    expect(await statusOf(() => createSchedule(ana.id, input({ model: "nope" })))).toBe(400);
    expect(await statusOf(() => createSchedule(ana.id, input({ model: "ext:conn123:gpt-x" })))).toBe(400);
  });

  it("holds the number of schedules per account", async () => {
    stubModel();
    for (let i = 0; i < MAX_SCHEDULES; i++) await createSchedule(ana.id, input());
    expect(await statusOf(() => createSchedule(ana.id, input()))).toBe(400);
    expect(await statusOf(() => createSchedule(bo.id, input()))).toBe(200);
  });

  it("claims a due schedule once, however many ticks race", async () => {
    stubModel();
    const s = await createSchedule(ana.id, input(), Date.UTC(2026, 10, 26, 7));
    const due = Date.UTC(2026, 10, 26, 8);
    const [a, b] = await Promise.all([claimDue(due), claimDue(due)]);
    expect([...a, ...b].map((x) => x.id)).toEqual([s.id]);
    expect(await claimDue(due + 60_000)).toEqual([]);
  });
});

describe("scheduled chats runner", () => {
  it("runs a due schedule, leaves an encrypted reply for the browser, and moves to the next time", async () => {
    const asked = stubModel("Solar stocks rose 2% today.");
    const now = Date.now();
    const s = await createSchedule(ana.id, input({ cadence: { kind: "hours", every: 1 } }), now - 2 * HOUR);
    expect(await runDue()).toBe(1);
    expect(asked).toHaveLength(1);
    expect(asked[0].messages.at(-1)).toEqual({
      role: "user",
      content: input().prompt,
    });
    expect(asked[0].messages[0].role).toBe("system");
    expect(JSON.stringify(await all("SELECT * FROM schedule_runs"))).not.toContain("Solar stocks");
    const runs = await runsSince(ana.id, 0);
    expect(runs).toMatchObject([
      {
        scheduleId: s.id,
        chatId: "chat-0001",
        reply: "Solar stocks rose 2% today.",
        error: "",
      },
    ]);
    expect(await runsSince(bo.id, 0)).toEqual([]);
    const [after] = await listSchedules(ana.id);
    expect(after.nextRunAt).toBeGreaterThan(now);
    // Not due any more.
    expect(await runDue()).toBe(0);
  });

  it("searches with the account's search engine, the key kept in the account", async () => {
    await saveAccountSearch(ana.id, { kind: "exa", key: "exa-account-key-0123456789" });
    const searched: { url: string; key: string | null }[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (String(url).endsWith("/v1/models")) return Response.json({ data: [{ id: "gtr-test" }] });
      if (String(url).startsWith("https://api.exa.ai/")) {
        searched.push({ url: String(url), key: new Headers(init?.headers).get("x-api-key") });
        return Response.json({ results: [] });
      }
      return Response.json({ choices: [{ message: { content: "solar stocks today" } }], usage: { prompt_tokens: 1, completion_tokens: 1 } });
    });
    await createSchedule(ana.id, input({ search: true, cadence: { kind: "hours", every: 1 } }), Date.now() - 2 * HOUR);
    expect(await runDue()).toBe(1);
    expect(searched.length).toBeGreaterThan(0);
    expect(searched.every((r) => r.key === "exa-account-key-0123456789")).toBe(true);
  });

  it("stops at the daily cap of runs, leaving nothing in the chat", async () => {
    const asked = stubModel();
    const s = await createSchedule(ana.id, input());
    for (let i = 0; i < RUNS_PER_DAY + 2; i++) {
      await runSoon(ana.id, s.id);
      await runDue();
    }
    expect(asked).toHaveLength(RUNS_PER_DAY);
    expect(await runsSince(ana.id, 0)).toHaveLength(RUNS_PER_DAY);
    expect((await listSchedules(ana.id))[0].lastError).toContain(`${RUNS_PER_DAY} runs`);
  });

  it("does nothing when scheduled chats are off", async () => {
    stubModel();
    await createSchedule(ana.id, input({ cadence: { kind: "hours", every: 1 } }), Date.now() - 2 * HOUR);
    vi.stubEnv("NEURALGTR_SCHEDULED_CHATS", "");
    expect(await runDue()).toBe(0);
  });
});
