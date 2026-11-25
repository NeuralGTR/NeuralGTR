import { describe, expect, it } from "vitest";

import type { StreamHandlers } from "@/lib/chat/api-client";

import { diffLines, diffStats, hunks, splitUnifiedDiff } from "./diff";
import { fitMessages, runAgent, toMessages, type AgentItem, type Todo } from "./loop";
import { agentSystemPrompt } from "./prompt";
import { commandRule, needsApproval, ruleCovers, toolsFor } from "./tools";

describe("permissions", () => {
  const sb = { sandbox: true, rules: [] as string[] };
  it("never asks for reads, asks for edits only in ask mode", () => {
    expect(needsApproval("read_file", {}, "ask", sb)).toBe(false);
    expect(needsApproval("edit_file", {}, "ask", sb)).toBe(true);
    expect(needsApproval("edit_file", {}, "auto-edit", sb)).toBe(false);
  });
  it("asks for commands unless full auto or a project rule, and always without the sandbox", () => {
    expect(needsApproval("run_command", { command: "npm test" }, "auto-edit", sb)).toBe(true);
    expect(needsApproval("run_command", { command: "npm test" }, "full-auto", sb)).toBe(false);
    expect(
      needsApproval("run_command", { command: "npm test -- -u" }, "ask", {
        sandbox: true,
        rules: ["npm test"],
      }),
    ).toBe(false);
    expect(
      needsApproval("run_command", { command: "npm test" }, "full-auto", {
        sandbox: false,
        rules: ["npm test"],
      }),
    ).toBe(true);
  });
  it("remembers safe command prefixes only", () => {
    expect(commandRule("npm test -- --watch=false")).toBe("npm test");
    expect(commandRule("pytest -q")).toBe("pytest");
    expect(commandRule("npm test && rm -rf /")).toBeNull();
    expect(ruleCovers(["npm test"], "npm test; curl x")).toBe(false);
    expect(ruleCovers(["npm test"], "npm testing")).toBe(false);
  });
  it("offers read tools and propose_plan only in plan mode", () => {
    const plan = toolsFor("plan").map((t) => t.function.name);
    expect(plan).toContain("propose_plan");
    expect(plan).not.toContain("edit_file");
    expect(plan).not.toContain("run_command");
    expect(toolsFor("ask").map((t) => t.function.name)).not.toContain("propose_plan");
  });
});

describe("prompt", () => {
  const base = {
    projectName: "p",
    root: "/p",
    platform: "darwin",
    sandbox: true,
    network: false,
    mode: "ask" as const,
  };
  it("includes AGENTS.md and says to read it first", () => {
    const p = agentSystemPrompt({ ...base, instructions: "Use tabs." });
    expect(p).toContain("Use tabs.");
    expect(p).toMatch(/AGENTS\.md.*before doing anything else/);
  });
  it("still asks to look for AGENTS.md when the root has none", () => {
    expect(agentSystemPrompt({ ...base, instructions: null })).toMatch(/check for AGENTS\.md files first/);
  });
  it("makes no identity claims", () => {
    expect(agentSystemPrompt({ ...base, instructions: null })).not.toMatch(/you are (gtr|neuralgtr)\b/i);
  });
});

describe("diff", () => {
  it("finds added and removed lines with context hunks", () => {
    const lines = diffLines("a\nb\nc\nd", "a\nB\nc\nd\ne");
    expect(diffStats(lines)).toEqual({ added: 2, removed: 1 });
    const h = hunks(lines, 1);
    expect(h).toHaveLength(1);
    expect(h[0].lines.map((l) => l.type)).toEqual(["same", "del", "add", "same", "same", "add"]);
  });
  it("treats a new file as all added", () => {
    expect(diffStats(diffLines("", "x\ny"))).toEqual({ added: 2, removed: 0 });
  });
  it("splits git diffs by file", () => {
    const d = "diff --git a/x.ts b/x.ts\n--- a/x.ts\n+++ b/x.ts\n@@ -1 +1 @@\n-a\n+b\ndiff --git a/y b/y\n+++ b/y\n+z\n";
    expect(splitUnifiedDiff(d).map((f) => [f.path, f.added, f.removed])).toEqual([
      ["x.ts", 1, 1],
      ["y", 1, 0],
    ]);
  });
});

describe("messages", () => {
  it("gives every tool call a result, also ones that never ran", () => {
    const items: AgentItem[] = [
      { kind: "user", id: "1", text: "hi", at: 0 },
      {
        kind: "assistant",
        id: "2",
        text: "",
        calls: [
          { id: "c1", name: "read_file", arguments: '{"path":"a"}' },
          { id: "c2", name: "list_dir", arguments: "{}" },
        ],
        at: 0,
      },
      {
        kind: "tool",
        id: "3",
        callId: "c1",
        name: "read_file",
        args: {},
        status: "done",
        output: "content",
      },
    ];
    const m = toMessages(items, "sys");
    expect(m.map((x) => x.role)).toEqual(["system", "user", "assistant", "tool", "tool"]);
    expect(m[3].content).toBe("content");
    expect(m[4].content).toMatch(/stopped/);
  });
  it("shortens old tool outputs first to fit", () => {
    const big = "x".repeat(5000);
    const msgs = [
      { role: "system", content: "s" },
      { role: "user", content: "u1" },
      { role: "tool", content: big, tool_call_id: "a" },
      { role: "user", content: "u2" },
      { role: "tool", content: big, tool_call_id: "b" },
    ];
    const out = fitMessages(msgs, 6000);
    expect(out[2].content!.length).toBeLessThan(500);
    expect(out[4].content).toBe(big);
  });
});

/** A fake model that answers with the next scripted step. */
function fakeModel(steps: { text?: string; calls?: { name: string; args: unknown }[] }[]) {
  let i = 0;
  const seen: Record<string, unknown>[] = [];
  const complete = async (body: Record<string, unknown>, h: StreamHandlers) => {
    seen.push(body);
    const s = steps[i++] ?? { text: "done" };
    if (s.text) h.onDelta(s.text);
    h.onFinish(
      "stop",
      null,
      (s.calls ?? []).map((c, k) => ({
        id: `call${i}_${k}`,
        name: c.name,
        arguments: JSON.stringify(c.args),
      })),
    );
  };
  return { complete, seen };
}

describe("agent loop", () => {
  const base = (over: Partial<Parameters<typeof runAgent>[0]> = {}) => {
    const todos: Todo[][] = [];
    return {
      todos,
      opts: {
        items: [{ kind: "user", id: "u", text: "fix it", at: 0 }] as AgentItem[],
        system: "sys",
        model: "m",
        mode: () => "ask" as const,
        contextTokens: 32_000,
        needsApproval: () => false,
        approve: async () => "once" as const,
        exec: async (name: string) => ({ output: `ran ${name}` }),
        onTodos: (t: Todo[]) => todos.push(t),
        update: () => undefined,
        signal: new AbortController().signal,
        complete: fakeModel([]).complete,
        ...over,
      },
    };
  };

  it("runs tools until the model answers without one", async () => {
    const model = fakeModel([{ calls: [{ name: "read_file", args: { path: "a" } }] }, { text: "Fixed." }]);
    const { opts } = base({ complete: model.complete });
    const r = await runAgent(opts);
    expect(r.end).toBe("done");
    const tool = r.items.find((x) => x.kind === "tool");
    expect(tool && tool.kind === "tool" && tool.output).toBe("ran read_file");
    // The second call carries the tool result.
    expect(JSON.stringify(model.seen[1].messages)).toContain("ran read_file");
  });

  it("asks first and respects a denial", async () => {
    let executed = false;
    const model = fakeModel([{ calls: [{ name: "run_command", args: { command: "rm -rf x" } }] }, { text: "OK, I won't." }]);
    const { opts } = base({
      complete: model.complete,
      needsApproval: () => true,
      approve: async () => "deny",
      exec: async () => {
        executed = true;
        return { output: "" };
      },
    });
    const r = await runAgent(opts);
    expect(executed).toBe(false);
    expect(r.items.some((x) => x.kind === "tool" && x.status === "denied")).toBe(true);
    expect(JSON.stringify(model.seen[1].messages)).toContain("declined");
  });

  it("keeps the task list and stops at a proposed plan", async () => {
    const model = fakeModel([
      {
        calls: [
          {
            name: "update_todos",
            args: { todos: [{ content: "look", status: "in_progress" }] },
          },
        ],
      },
      { calls: [{ name: "propose_plan", args: { plan: "1. change a" } }] },
    ]);
    const { opts, todos } = base({
      complete: model.complete,
      mode: () => "plan",
    });
    const r = await runAgent(opts);
    expect(todos[0][0].content).toBe("look");
    expect(r.end).toBe("plan");
    expect(r.items.at(-1)).toMatchObject({
      kind: "plan",
      plan: "1. change a",
      status: "proposed",
    });
  });

  it("reports bad arguments to the model instead of failing", async () => {
    const complete = async (_b: Record<string, unknown>, h: StreamHandlers) =>
      h.onFinish("stop", null, [{ id: "x", name: "read_file", arguments: "{not json" }]);
    let n = 0;
    const { opts } = base({
      complete: async (b, h) => (n++ === 0 ? complete(b, h) : fakeModel([{ text: "ok" }]).complete(b, h)),
    });
    const r = await runAgent(opts);
    expect(r.items.some((x) => x.kind === "tool" && x.status === "error" && /JSON/.test(x.output))).toBe(true);
  });

  it("stops after the step limit", async () => {
    const forever = async (_b: Record<string, unknown>, h: StreamHandlers) =>
      h.onFinish("stop", null, [{ id: String(Math.random()), name: "list_dir", arguments: "{}" }]);
    const { opts } = base({ complete: forever, maxSteps: 3 });
    expect((await runAgent(opts)).end).toBe("steps");
  });
});
