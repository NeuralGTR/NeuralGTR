import { describe, expect, it } from "vitest";

import type { Conversation } from "@/types/chat";

import { mergeRuns } from "./merge";
import type { Schedule, ScheduleRun } from "./schedules";
import { initialSchedules, schedulesOf, schedulesOffered, transition, type SchedulesState } from "./schedules-machine";

const run = (id: string, chatId: string, at: number, over: Partial<ScheduleRun> = {}): ScheduleRun => ({
  id,
  scheduleId: "sched-1",
  chatId,
  at,
  prompt: "News on solar",
  reply: `Reply ${id}`,
  error: "",
  model: "gtr-test",
  ...over,
});
const titles = new Map([["sched-1", "Solar news"]]);
const none = new Set<string>();

describe("mergeRuns", () => {
  it("makes the schedule's chat with its first run, named after the schedule", () => {
    const { list } = mergeRuns([], [run("r1", "chat-1", 100)], titles, none);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      id: "chat-1",
      title: "Solar news",
      named: true,
      updatedAt: 100,
    });
    expect(list[0].messages.map((m) => [m.id, m.role, m.content, !!m.scheduled])).toEqual([
      ["r1-q", "user", "News on solar", true],
      ["r1", "assistant", "Reply r1", false],
    ]);
  });

  it("adds the same run once, however often it comes (two tabs, a pull from the start)", () => {
    const first = mergeRuns([], [run("r1", "chat-1", 100)], titles, none).list;
    const again = mergeRuns(first, [run("r1", "chat-1", 100), run("r2", "chat-1", 200)], titles, none).list;
    expect(again[0].messages.map((m) => m.id)).toEqual(["r1-q", "r1", "r2-q", "r2"]);
    expect(again[0].updatedAt).toBe(200);
  });

  it("shows a failed run's reason in the chat", () => {
    const { list } = mergeRuns(
      [],
      [
        run("r1", "chat-1", 100, {
          reply: "",
          error: "The model didn't answer (503).",
        }),
      ],
      titles,
      none,
    );
    expect(list[0].messages[1].content).toBe("⚠️ The model didn't answer (503).");
  });

  it("holds back runs for a chat that is replying, and leaves others alone", () => {
    const other: Conversation = {
      id: "chat-2",
      title: "Other",
      messages: [],
      updatedAt: 5,
    };
    const { list, deferred } = mergeRuns([other], [run("r1", "chat-1", 100), run("r2", "chat-2", 150)], titles, new Set(["chat-1"]));
    expect(deferred.map((r) => r.id)).toEqual(["r1"]);
    expect(list.map((c) => c.id)).toEqual(["chat-2"]);
    expect(list[0].messages.map((m) => m.id)).toEqual(["r2-q", "r2"]);
  });
});

const schedule = { id: "sched-1", title: "Solar news" } as Schedule;
const limits = { schedules: 10, runsPerDay: 12 };

describe("schedules machine", () => {
  const ready = (attempt: number): SchedulesState =>
    transition(transition(initialSchedules, { type: "load", attempt }), {
      type: "loaded",
      attempt,
      schedules: [schedule],
      limits,
    });

  it("is offered only once the server said it runs scheduled chats", () => {
    const loading = transition(initialSchedules, { type: "load", attempt: 1 });
    expect(schedulesOffered(loading)).toBe(false);
    expect(schedulesOffered(ready(1))).toBe(true);
    expect(schedulesOffered(transition(loading, { type: "unavailable", attempt: 1 }))).toBe(false);
  });

  it("ignores a result from an older attempt", () => {
    const s = transition(ready(1), { type: "load", attempt: 2 });
    expect(transition(s, { type: "failed", attempt: 1, error: "late" })).toBe(s);
    expect(transition(s, { type: "loaded", attempt: 2, schedules: [], limits }).status).toBe("ready");
  });

  it("keeps the list when a refresh fails, and stays offered", () => {
    const s = transition(transition(ready(1), { type: "load", attempt: 2 }), {
      type: "failed",
      attempt: 2,
      error: "offline",
    });
    expect(s).toMatchObject({ status: "failed", error: "offline" });
    expect(schedulesOf(s)).toEqual([schedule]);
    expect(schedulesOffered(s)).toBe(true);
  });

  it("a first load that fails isn't offered (the server may not run them)", () => {
    const s = transition(transition(initialSchedules, { type: "load", attempt: 1 }), { type: "failed", attempt: 1, error: "x" });
    expect(schedulesOffered(s)).toBe(false);
  });

  it("signing out turns it off, and a late result is dropped", () => {
    const s = transition(transition(ready(1), { type: "load", attempt: 2 }), {
      type: "signedOut",
    });
    expect(s.status).toBe("off");
    expect(
      transition(s, {
        type: "loaded",
        attempt: 2,
        schedules: [schedule],
        limits,
      }),
    ).toBe(s);
  });
});
