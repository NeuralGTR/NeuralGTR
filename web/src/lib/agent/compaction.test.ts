import { describe, expect, it } from "vitest";

import type { StreamHandlers } from "@/lib/chat/api-client";

import { appCheckpoint, compactAtChars, compactionPoint, reserveTokens, sessionTranscript, shouldCompact, withoutThinking } from "./compaction";
import { messageBudget, messageChars, type Message } from "@/lib/chat/fit";
import { runAgent, type AgentItem } from "./loop";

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
    const at = { window: 64_000 };
    const size = (chars: number, fresh = chars) => ({ chars, fresh });
    expect(shouldCompact(items, size(10), at)).toBe(false);
    expect(shouldCompact(items, size(compactAtChars(64_000) + 1), at)).toBe(true);
    // Mostly the project's own instructions: folding the little work there is would free nothing, step after step.
    expect(shouldCompact(items, size(compactAtChars(64_000) + 1, 9000), at)).toBe(false);
    // Text that packs more tokens a character fills the window sooner.
    expect(shouldCompact(items, size(100_000), { ...at, perToken: 2 })).toBe(true);
    const failed: AgentItem = { kind: "compaction", id: "k", at: 0, status: "failed", text: "", steps: 4 };
    expect(shouldCompact([...items, failed, ...step("3", "z")], size(1e9), at)).toBe(false);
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
    expect(compactions.map((c) => c.kind === "compaction" && c.status)).toEqual(["done", "done", "done", "done"]);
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

  it.each([
    ["the model's server fails", () => new Error("model down")],
    ["the model writes nothing (all of its reply was thinking)", () => ""],
  ])("writes the checkpoint itself when %s, and doesn't stall or repeat it every few steps", async (_name, reply) => {
    const model = sessionModel(12, reply);
    const r = await runAgent({ ...opts(model.complete), contextTokens: 64_000 });
    expect(r.end).toBe("done");
    const made = r.items.filter((it) => it.kind === "compaction");
    expect(made.every((c) => c.kind === "compaction" && c.status === "done" && c.byApp)).toBe(true);
    expect(made.length).toBeGreaterThan(0);
    expect(made.length).toBeLessThanOrEqual(3);
    const last = JSON.stringify(model.seen.at(-1)!.messages);
    expect(last).toContain("f1.ts: read");
    expect(last).toContain("Fix the login bug in auth.ts");
  });

  it("asks a model on this computer inside the conversation it has read, between steps, with thinking off", async () => {
    const asked: { messages: Message[]; tools?: unknown; chat_template_kwargs?: unknown }[] = [];
    const steps: Message[][] = [];
    let stepsBefore = 0;
    let i = 0;
    const complete = async (body: Record<string, unknown>, h: StreamHandlers) => {
      const messages = body.messages as Message[];
      if (String(messages.at(-1)!.content).includes("replaced by a checkpoint")) {
        stepsBefore ||= steps.length;
        asked.push(body as (typeof asked)[number]);
        h.onDelta("## Objective\n- Fix the login bug\n## Done\n- Read files");
        return h.onFinish("stop", null, []);
      }
      steps.push(messages);
      i += 1;
      if (i > 5) h.onDelta("All fixed.");
      h.onFinish("stop", null, i > 5 ? [] : [{ id: `call${i}`, name: "read_file", arguments: JSON.stringify({ path: `f${i}.ts` }) }]);
    };
    const r = await runAgent({ ...opts(complete), local: true, extra: { chat_template_kwargs: { enable_thinking: true } } });
    expect(r.end).toBe("done");
    expect(asked.length).toBeGreaterThan(0);
    expect(asked[0].chat_template_kwargs).toEqual({ enable_thinking: false });
    expect(asked[0].tools).toBeTruthy();
    // What it was sent before is the start of the question, word for word: only the end has to be read.
    const before = steps[stepsBefore - 1];
    expect(asked[0].messages.slice(0, before.length)).toEqual(before);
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

describe("the app's own checkpoint", () => {
  it("keeps the task, the files, how commands ended and where it was, and carries the last one over", () => {
    const run = (id: string, command: string, exitCode: number): AgentItem => ({ kind: "tool", id, callId: id, name: "run_command", args: { command }, status: "done", output: "", exitCode });
    const text = appCheckpoint("## Objective\n- Fix login\n\n## Files and sources\n- old.ts: read", [
      user("u", "and add a test"),
      ...step("auth.ts", "x"),
      { kind: "tool", id: "e", callId: "e", name: "edit_file", args: { path: "auth.ts" }, status: "done", output: "" },
      run("r1", "npm test", 1),
      run("r2", "npm run lint", 0),
      { kind: "assistant", id: "a", text: "The test still fails on the token check.", calls: [], at: 0 },
    ]);
    expect(text).toContain("- Fix login");
    expect(text).toContain("old.ts: read");
    expect(text).toContain("auth.ts: changed");
    expect(text).not.toContain("auth.ts: read");
    expect(text).toContain("`npm test` failed (exit 1)");
    expect(text).toContain("Ran `npm run lint`");
    expect(text).toContain("Last said: The test still fails");
  });
  it("turns thinking off however the model takes it, and drops a cap meant for replies", () => {
    expect(withoutThinking("local1:qwen", { chat_template_kwargs: { enable_thinking: true }, max_tokens: 50, top_k: 5 })).toEqual({ chat_template_kwargs: { enable_thinking: false }, top_k: 5 });
  });
});

describe("a long turn", () => {
  it("always fits: every request stays in the window, however much one turn reads", async () => {
    let i = 0;
    const sizes: number[] = [];
    const complete = async (body: Record<string, unknown>, h: StreamHandlers) => {
      sizes.push(messageChars(body.messages as Message[]) + JSON.stringify(body.tools ?? []).length);
      i += 1;
      h.onFinish("stop", null, i > 12 ? [] : [1, 2].map((k) => ({ id: `c${i}-${k}`, name: "read_file", arguments: JSON.stringify({ path: `f${i}-${k}` }) })));
    };
    const r = await runAgent({
      items: [user("u", "Read it all")], system: "sys", model: "long-turn", mode: () => "auto-edit", contextTokens: 40_000,
      needsApproval: () => false, approve: async () => "once", exec: async () => ({ output: "y".repeat(28_000) }),
      onTodos: () => undefined, update: () => undefined, signal: new AbortController().signal, complete,
    });
    expect(r.end).toBe("done");
    expect(Math.max(...sizes)).toBeLessThanOrEqual((40_000 - 8192) * 3);
  });

  it("learns from the provider how dense the text is and fits the next try to it", async () => {
    // A model whose tokens are 1.7 characters each, as logs and JSON can be.
    let refused = 0;
    let i = 0;
    const complete = async (body: Record<string, unknown>, h: StreamHandlers) => {
      const tokens = Math.round((messageChars(body.messages as Message[]) + JSON.stringify(body.tools ?? []).length) / 1.7);
      if (tokens > 40_000) {
        refused++;
        throw new Error(`request (${tokens} tokens) exceeds the available context size (40000 tokens), try increasing it`);
      }
      i += 1;
      h.onFinish("stop", { prompt_tokens: tokens, completion_tokens: 5, total_tokens: tokens + 5 }, i > 10 ? [] : [{ id: `c${i}`, name: "read_file", arguments: JSON.stringify({ path: `f${i}` }) }]);
    };
    const r = await runAgent({
      items: [user("u", "Read it all")], system: "sys", model: "dense", mode: () => "auto-edit", contextTokens: 40_000,
      needsApproval: () => false, approve: async () => "once", exec: async () => ({ output: "z".repeat(20_000) }),
      onTodos: () => undefined, update: () => undefined, signal: new AbortController().signal, complete,
    });
    expect(r.end).toBe("done");
    expect(r.items.some((it) => it.kind === "error")).toBe(false);
    expect(refused).toBeLessThanOrEqual(1);
    expect(messageBudget("dense", 40_000, 0)).toBeLessThan(40_000 * 1.7);
  });
});
