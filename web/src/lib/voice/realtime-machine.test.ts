import { describe, expect, it } from "vitest";

import { transition, voiceStatus, type RealtimeEvent, type RealtimeState } from "./realtime-machine";

const run = (events: RealtimeEvent[], from: RealtimeState = { status: "off" }) => events.reduce(transition, from);

describe("realtime voice", () => {
  it("goes through a spoken turn: connecting, listening, hearing, thinking, speaking, listening", () => {
    const seen: string[] = [];
    let s: RealtimeState = { status: "off" };
    for (const e of [
      { type: "start", attempt: 1 },
      { type: "connected", attempt: 1 },
      { type: "speech-started", attempt: 1 },
      { type: "speech-stopped", attempt: 1 },
      { type: "heard", attempt: 1, text: "what's the time in Tokyo" },
      { type: "reply-started", attempt: 1 },
      { type: "reply-done", attempt: 1 },
    ] as RealtimeEvent[]) {
      s = transition(s, e);
      seen.push(voiceStatus(s));
    }
    expect(seen).toEqual(["starting", "listening", "hearing", "thinking", "thinking", "speaking", "listening"]);
    expect(s).toMatchObject({ heard: "what's the time in Tokyo" });
  });

  it("gives the floor back to the user who talks over the reply", () => {
    const s = run([{ type: "start", attempt: 1 }, { type: "connected", attempt: 1 }, { type: "reply-started", attempt: 1 }, { type: "speech-started", attempt: 1 }]);
    expect(voiceStatus(s)).toBe("hearing");
  });

  it("ignores a second start and anything from an earlier call", () => {
    const live = run([{ type: "start", attempt: 1 }, { type: "connected", attempt: 1 }]);
    expect(transition(live, { type: "start", attempt: 2 })).toBe(live);
    const next = run([{ type: "end" }, { type: "start", attempt: 2 }], live);
    expect(transition(next, { type: "connected", attempt: 1 })).toBe(next);
    expect(transition(next, { type: "failed", attempt: 1, error: "old" })).toBe(next);
  });

  it("ends in a state on failure and on end, and starts again after a failure", () => {
    const failed = run([{ type: "start", attempt: 1 }, { type: "failed", attempt: 1, error: "OpenAI: invalid key" }]);
    expect(failed).toEqual({ status: "failed", error: "OpenAI: invalid key" });
    expect(voiceStatus(failed)).toBe("off");
    expect(transition(failed, { type: "start", attempt: 2 })).toEqual({ status: "connecting", attempt: 2 });
    expect(run([{ type: "start", attempt: 1 }, { type: "end" }])).toEqual({ status: "off" });
  });
});
