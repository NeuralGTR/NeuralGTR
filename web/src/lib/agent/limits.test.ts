import { describe, expect, it } from "vitest";

import type { StreamHandlers } from "@/lib/chat/api-client";

import { parseCodeSettings } from "./code-settings";
import { limitState, usageOf, type UsageLimits } from "./limits";
import { runAgent, type AgentItem } from "./loop";

const user = (id: string, auto?: "hook"): AgentItem => ({ kind: "user", id, text: id, at: 0, ...(auto ? { auto } : {}) });
const step = (id: string, input: number, output: number, cost?: number): AgentItem => ({ kind: "assistant", id, text: "", calls: [], at: 0, usage: { input, output }, ...(cost !== undefined ? { cost } : {}) });
const none: UsageLimits = { turnTokens: 0, sessionTokens: 0, sessionCost: 0 };

describe("usage limits", () => {
  it("adds up the providers' counts and prices, subagents' steps included", () => {
    const items: AgentItem[] = [
      user("u"),
      step("a", 1000, 200, 0.01),
      { kind: "tool", id: "t", callId: "c", name: "task", args: {}, status: "done", output: "", sub: [user("s"), step("b", 500, 100, 0.005)] },
      { kind: "assistant", id: "x", text: "no count", calls: [], at: 0 },
    ];
    expect(usageOf(items)).toEqual({ tokens: 1800, cost: 0.015 });
  });

  it("says when a cap is near, stops at it, and counts a turn from the last message the user typed", () => {
    const items = [user("u1"), step("a", 6000, 0), user("u2"), user("hook", "hook"), step("b", 700, 100, 4.1)];
    const cases: [UsageLimits, string | null, string | null][] = [
      [none, null, null],
      [{ ...none, turnTokens: 1000 }, "This turn has used 80% of its cap (800 of 1K tokens).", null],
      [{ ...none, turnTokens: 800 }, null, "Stopped: this turn used 800 tokens, past its cap of 800 tokens. Send a message to go on with a new turn, or raise the cap in Settings → Code → Usage limits."],
      [{ ...none, sessionTokens: 6800 }, null, "Stopped: this session used 6.8K tokens, past its cap of 6.8K tokens. Start a new session, or raise the cap in Settings → Code → Usage limits."],
      [{ ...none, sessionCost: 5 }, "This session has used 82% of its cap ($4.10 of $5.00).", null],
      [{ ...none, sessionTokens: 100_000, sessionCost: 5 }, "This session has used 82% of its cap ($4.10 of $5.00).", null],
    ];
    for (const [limits, near, over] of cases) expect(limitState(items, limits)).toEqual({ near, over });
  });

  it("reads caps from settings, and treats anything that isn't a positive number as no cap", () => {
    expect(parseCodeSettings(JSON.stringify({ limits: { turnTokens: "200000", sessionTokens: -5, sessionCost: 2.499 } })).limits).toEqual({ turnTokens: 200_000, sessionTokens: 0, sessionCost: 2.5 });
    expect(parseCodeSettings(null).limits).toEqual(none);
  });

  it("stops the loop between steps once a cap is reached, and prices each step", async () => {
    let calls = 0;
    const complete = async (_b: Record<string, unknown>, h: StreamHandlers) => {
      calls++;
      h.onFinish("stop", { prompt_tokens: 1_000_000, completion_tokens: 0, total_tokens: 1_000_000 }, [{ id: `c${calls}`, name: "read_file", arguments: '{"path":"a"}' }]);
    };
    let items: AgentItem[] = [];
    const r = await runAgent({
      items: [user("u")],
      system: "sys",
      model: "m",
      mode: () => "ask",
      contextTokens: 32_000,
      needsApproval: () => false,
      approve: async () => "once",
      exec: async () => ({ output: "ok" }),
      onTodos: () => undefined,
      update: (next) => (items = next),
      signal: new AbortController().signal,
      complete,
      pricing: { input: 1, output: 4 },
      limit: () => limitState(items, { ...none, sessionCost: 2 }).over,
    });
    expect(r.end).toBe("limit");
    expect(calls).toBe(2);
    expect(r.items.filter((x) => x.kind === "assistant").map((x) => x.kind === "assistant" && x.cost)).toEqual([1, 1]);
    expect(r.items.at(-1)).toMatchObject({ kind: "error", text: expect.stringContaining("past its cap of $2.00") });
  });
});
