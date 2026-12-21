import { describe, expect, it } from "vitest";

import type { StreamHandlers } from "@/lib/chat/api-client";

import { compactAtChars, compactionPoint, reserveTokens, sessionTranscript, shouldCompact } from "./compaction";
import { runAgent, toMessages, type AgentItem } from "./loop";

const user = (id: string, text: string): AgentItem => ({ kind: "user", id, text, at: 0 });
const step = (id: string, output: string): AgentItem[] => [
  { kind: "assistant", id: `a${id}`, text: "", calls: [{ id: `c${id}`, name: "read_file", arguments: `{"path":"${id}"}` }], at: 0 },
  { kind: "tool", id: `t${id}`, callId: `c${id}`, name: "read_file", args: { path: id }, status: "done", output },
];

describe("when to compact", () => {
  it("keeps 15% of the window free, at least 16K tokens, at most half", () => {
    expect(reserveTokens(200_000)).toBe(30_000);
    expect(reserveTokens(64_000)).toBe(16_000);
    expect(reserveTokens(16_000)).toBe(8_000);
    expect(compactAtChars(64_000)).toBe(48_000 * 3);
    // However large the window, no more than 340K tokens are filled.
    expect(compactAtChars(1_000_000)).toBe(340_000 * 3);
    expect(compactAtChars(2_000_000)).toBe(340_000 * 3);
  });

  it("waits until the messages near the window and enough happened since the last try", () => {
    const items = [user("u", "go"), ...step("1", "x"), ...step("2", "y")];
    expect(shouldCompact(items, 10, 64_000)).toBe(false);
    expect(shouldCompact(items, compactAtChars(64_000) + 1, 64_000)).toBe(true);
    const failed: AgentItem = { kind: "compaction", id: "k", at: 0, status: "failed", text: "", steps: 4 };
    expect(shouldCompact([...items, failed, ...step("3", "z")], 1e9, 64_000)).toBe(false);
  });

  it("goes before the latest step unless that step is most of the budget", () => {
    const items = [user("u", "go"), ...step("1", "x"), ...step("2", "y")];
    expect(compactionPoint(items, 10_000)).toBe(3);
    expect(compactionPoint([...items.slice(0, 3), ...step("2", "y".repeat(5000))], 10_000)).toBe(5);
  });
});

describe("sessionTranscript", () => {
  const items = [user("u", "Fix the login bug"), ...step("a", "A".repeat(4000)), ...step("b", "B".repeat(4000))];
  it("gives up detail in steps: clipped outputs, then no outputs, then the conversation only", () => {
    const full = sessionTranscript(items, 100_000);
    expect(full).toContain("User: Fix the login bug");
    expect(full).toContain("[read_file done]");
    expect(full.length).toBeLessThan(5000);
    const noOutputs = sessionTranscript(items, 400);
    expect(noOutputs).toContain("[read_file: done]");
    expect(noOutputs).not.toContain("AAAA");
    expect(sessionTranscript(items, 120)).toBe("User: Fix the login bug");
  });
});

/** A model that reads a file each step, and answers a compaction (a call without tools) with a checkpoint. */
function sessionModel(steps: number, checkpoint: (prompt: string) => string | Error) {
  let i = 0;
  const seen: Record<string, unknown>[] = [];
  const prompts: string[] = [];
  const complete = async (body: Record<string, unknown>, h: StreamHandlers) => {
    if (!body.tools) {
      const prompt = String((body.messages as { content: string }[])[0].content);
      prompts.push(prompt);
      const out = checkpoint(prompt);
      if (out instanceof Error) throw out;
      h.onDelta(out);
      return h.onFinish("stop", null, []);
    }
    seen.push(body);
    i += 1;
    if (i > steps) {
      h.onDelta("All fixed.");
      return h.onFinish("stop", null, []);
    }
    h.onFinish("stop", null, [{ id: `call${i}`, name: "read_file", arguments: JSON.stringify({ path: `f${i}.ts` }) }]);
  };
  return { complete, seen, prompts };
}

describe("compaction in the loop", () => {
  const opts = (complete: ReturnType<typeof sessionModel>["complete"], compact = true) => ({
    items: [user("u", "Fix the login bug in auth.ts")],
    system: "sys",
    model: "m",
    mode: () => "auto-edit" as const,
    // 40K tokens: 16K kept free, so compaction starts past 72K characters (about three 25K outputs).
    contextTokens: 40_000,
    needsApproval: () => false,
    approve: async () => "once" as const,
    exec: async (_n: string, args: Record<string, unknown>) => ({ output: `contents of ${String(args.path)}\n${"x".repeat(25_000)}` }),
    onTodos: () => undefined,
    update: () => undefined,
    signal: new AbortController().signal,
    complete,
    compact,
  });

  it("folds earlier work into a checkpoint, sends that instead, and updates it the next time", async () => {
    const model = sessionModel(8, (p) => (p.includes("Checkpoint so far") ? "## Objective\n- Fix the login bug\n## Done\n- Read f1 to f6" : "**Goal:** Fix the login bug\n**Done:** Read f1 to f3"));
    const r = await runAgent(opts(model.complete));
    expect(r.end).toBe("done");
    const compactions = r.items.filter((it) => it.kind === "compaction");
    expect(compactions.map((c) => c.kind === "compaction" && c.status)).toEqual(["done", "done"]);
    // The second pass is given the first checkpoint to update.
    expect(model.prompts[1]).toContain("Checkpoint so far:\n## Objective\n- Fix the login bug\n\n## Done\n- Read f1 to f3");
    // After it: the checkpoint and the user's words instead of the old outputs; the latest step whole.
    const last = JSON.stringify(model.seen.at(-1)!.messages);
    expect(last).toContain("Checkpoint of this session's earlier work");
    expect(last).toContain("Read f1 to f6");
    expect(last).toContain("Fix the login bug in auth.ts");
    expect(last).not.toContain("contents of f1.ts");
    expect(last).toContain("contents of f8.ts");
    // Every message the model got stayed under the window.
    for (const b of model.seen) expect(JSON.stringify(b.messages).length).toBeLessThan(40_000 * 3);
  });

  it("carries on without it when the model can't write one", async () => {
    const model = sessionModel(5, () => new Error("model down"));
    const r = await runAgent(opts(model.complete));
    expect(r.end).toBe("done");
    const c = r.items.find((it) => it.kind === "compaction");
    expect(c?.kind === "compaction" && c.status).toBe("failed");
    // A failed try doesn't stand in for anything: everything is still sent (shortened by fitMessages).
    expect(toMessages(r.items, "sys").some((m) => typeof m.content === "string" && m.content.includes("Checkpoint of"))).toBe(false);
  });

  it("is off unless asked for (subagents never compact)", async () => {
    const model = sessionModel(5, () => "## Objective\n- x\n## Done\n- y");
    const r = await runAgent(opts(model.complete, false));
    expect(r.items.some((it) => it.kind === "compaction")).toBe(false);
    expect(model.prompts).toEqual([]);
  });
});

describe("background compaction", () => {
  it("is started before the limit and the agent keeps working while it is written", async () => {
    let release!: () => void;
    const released = new Promise<void>((r) => (release = r));
    let started = false;
    let stepsWhileRunning = 0;
    let i = 0;
    const complete = async (body: Record<string, unknown>, h: StreamHandlers) => {
      if (!body.tools) {
        started = true;
        await released;
        h.onDelta("## Objective\n- Fix the login bug\n## Done\n- Read files");
        return h.onFinish("stop", null, []);
      }
      if (started) {
        stepsWhileRunning++;
        release();
      }
      i += 1;
      if (i > 10) {
        h.onDelta("All fixed.");
        return h.onFinish("stop", null, []);
      }
      h.onFinish("stop", null, [{ id: `call${i}`, name: "read_file", arguments: JSON.stringify({ path: `f${i}.ts` }) }]);
    };
    const r = await runAgent({
      items: [user("u", "Fix the login bug in auth.ts")],
      system: "sys",
      model: "m",
      mode: () => "auto-edit",
      // 40K tokens: the hard limit is 72K characters, a background checkpoint starts past 57.6K.
      contextTokens: 40_000,
      needsApproval: () => false,
      approve: async () => "once",
      exec: async (_n, args) => ({ output: `contents of ${String(args.path)}\n${"x".repeat(10_000)}` }),
      onTodos: () => undefined,
      update: () => undefined,
      signal: new AbortController().signal,
      complete,
      compact: true,
    });
    expect(r.end).toBe("done");
    expect(stepsWhileRunning).toBeGreaterThan(0);
    expect(r.items.filter((it) => it.kind === "compaction").every((c) => c.kind === "compaction" && c.status === "done")).toBe(true);
  });

  it("is taken out when the session is stopped while it is written", async () => {
    const ctl = new AbortController();
    let i = 0;
    const complete = async (body: Record<string, unknown>, h: StreamHandlers, signal: AbortSignal) => {
      if (!body.tools) {
        ctl.abort();
        throw signal.reason ?? new Error("stopped");
      }
      i += 1;
      h.onFinish("stop", null, [{ id: `call${i}`, name: "read_file", arguments: JSON.stringify({ path: `f${i}.ts` }) }]);
    };
    const r = await runAgent({
      items: [user("u", "Fix it")],
      system: "sys",
      model: "m",
      mode: () => "auto-edit",
      contextTokens: 40_000,
      needsApproval: () => false,
      approve: async () => "once",
      exec: async () => ({ output: "x".repeat(10_000) }),
      onTodos: () => undefined,
      update: () => undefined,
      signal: ctl.signal,
      complete,
      compact: true,
    });
    expect(r.end).toBe("stopped");
    expect(r.items.some((it) => it.kind === "compaction")).toBe(false);
  });
});
